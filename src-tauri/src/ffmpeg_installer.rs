use crate::db::CacheDb;
use crate::models::{AppError, FfmpegDownloadProgressEvent};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{Emitter, WebviewWindow};
use tokio::io::AsyncWriteExt;

pub const KV_MANAGED_FFMPEG_PATH: &str = "managed_ffmpeg_path";
pub const KV_PENDING_FFMPEG_VERIFY: &str = "pending_ffmpeg_verify";
const EVENT_DOWNLOAD_PROGRESS: &str = "ffmpeg-download-progress";

fn emit_progress(window: &WebviewWindow, event: FfmpegDownloadProgressEvent) {
    let _ = window.emit(EVENT_DOWNLOAD_PROGRESS, event);
}

fn emit_error(window: &WebviewWindow, message: &str) {
    emit_progress(
        window,
        FfmpegDownloadProgressEvent {
            stage: "error".to_string(),
            progress: 0.0,
            downloaded_bytes: 0,
            total_bytes: None,
            message: message.to_string(),
            installed_path: None,
            error: Some(message.to_string()),
        },
    );
}

#[cfg(any(target_os = "windows", target_os = "macos"))]
fn build_http_client() -> Result<reqwest::Client, AppError> {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(600))
        .user_agent("PlayVault/0.1.0")
        .build()
        .map_err(|e| AppError::Ffmpeg(format!("初始化下载客户端失败: {}", e)))
}

#[cfg(any(target_os = "windows", target_os = "macos"))]
async fn download_file_with_progress(
    client: &reqwest::Client,
    window: &WebviewWindow,
    url: &str,
    dest_path: &Path,
    label: &str,
    progress_start: f32,
    progress_end: f32,
) -> Result<(), AppError> {
    let mut response = client
        .get(url)
        .send()
        .await
        .map_err(|e| AppError::Ffmpeg(format!("{}连接失败: {}", label, e)))?;

    if !response.status().is_success() {
        return Err(AppError::Ffmpeg(format!(
            "{}下载失败（HTTP {}）",
            label,
            response.status().as_u16()
        )));
    }

    let total_bytes = response.content_length();
    let part_path = dest_path.with_extension("part");
    if let Some(parent) = part_path.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }

    let mut file = tokio::fs::File::create(&part_path).await?;
    let mut downloaded: u64 = 0;
    let mut last_emit = Instant::now() - Duration::from_secs(1);
    let mut last_percent: f32 = -1.0;

    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|e| {
            let _ = std::fs::remove_file(&part_path);
            AppError::Ffmpeg(format!("{}下载中断: {}", label, e))
        })?
    {
        if let Err(e) = file.write_all(&chunk).await {
            let _ = std::fs::remove_file(&part_path);
            return Err(e.into());
        }
        downloaded += chunk.len() as u64;

        let raw_ratio = match total_bytes {
            Some(total) if total > 0 => (downloaded as f32 / total as f32).clamp(0.0, 1.0),
            _ => (1.0 - (-(downloaded as f64) / (80.0 * 1024.0 * 1024.0)).exp()) as f32,
        };
        let scaled = progress_start + (progress_end - progress_start) * raw_ratio;
        let percent = scaled.clamp(0.0, 99.0);

        if (percent - last_percent).abs() >= 1.0 || last_emit.elapsed() >= Duration::from_millis(150)
        {
            last_percent = percent;
            last_emit = Instant::now();
            emit_progress(
                window,
                FfmpegDownloadProgressEvent {
                    stage: "downloading".to_string(),
                    progress: percent,
                    downloaded_bytes: downloaded,
                    total_bytes,
                    message: format!("正在下载 {}... ({:.0}%)", label, percent),
                    installed_path: None,
                    error: None,
                },
            );
        }
    }

    file.flush().await?;
    drop(file);

    if dest_path.exists() {
        let _ = tokio::fs::remove_file(dest_path).await;
    }
    tokio::fs::rename(&part_path, dest_path).await?;
    Ok(())
}

/// Extract the requested executable names from a zip archive into `dest_bin_dir`.
/// Matches entry filenames case-insensitively on the last path segment.
pub fn extract_binaries_from_zip(
    zip_path: &Path,
    dest_bin_dir: &Path,
    target_names: &[&str],
) -> Result<Vec<PathBuf>, AppError> {
    std::fs::create_dir_all(dest_bin_dir)?;
    let file = std::fs::File::open(zip_path)
        .map_err(|e| AppError::Ffmpeg(format!("无法打开压缩包: {}", e)))?;
    let mut archive = zip::ZipArchive::new(file)
        .map_err(|e| AppError::Ffmpeg(format!("压缩包解析失败: {}", e)))?;

    let mut extracted = Vec::new();
    let mut found_lower = Vec::new();

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| AppError::Ffmpeg(format!("读取压缩包条目失败: {}", e)))?;
        if entry.is_dir() {
            continue;
        }
        let entry_name = entry.name().to_string();
        let file_name = entry_name.rsplit(['/', '\\']).next().unwrap_or(&entry_name);
        let Some(matched_target) = target_names
            .iter()
            .find(|t| file_name.eq_ignore_ascii_case(t))
        else {
            continue;
        };

        let target_lower = matched_target.to_ascii_lowercase();
        if found_lower.contains(&target_lower) {
            continue;
        }

        let final_path = dest_bin_dir.join(matched_target);
        let tmp_path = dest_bin_dir.join(format!("{}.tmp", matched_target));
        {
            let mut out = std::fs::File::create(&tmp_path)?;
            io::copy(&mut entry, &mut out)?;
            out.sync_all().ok();
        }
        if final_path.exists() {
            let _ = std::fs::remove_file(&final_path);
        }
        std::fs::rename(&tmp_path, &final_path)?;

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mut perms = std::fs::metadata(&final_path)?.permissions();
            perms.set_mode(0o755);
            std::fs::set_permissions(&final_path, perms)?;
        }

        found_lower.push(target_lower);
        extracted.push(final_path);
    }

    let missing: Vec<&str> = target_names
        .iter()
        .copied()
        .filter(|t| !found_lower.contains(&t.to_ascii_lowercase()))
        .collect();

    if !missing.is_empty() {
        return Err(AppError::Ffmpeg(format!(
            "压缩包中缺少必要文件: {}",
            missing.join(", ")
        )));
    }

    Ok(extracted)
}

#[cfg(target_os = "windows")]
async fn install_platform_ffmpeg(window: &WebviewWindow, bin_dir: &Path) -> Result<PathBuf, AppError> {
    let client = build_http_client()?;
    let zip_path = bin_dir.join("ffmpeg-download.zip");
    let part_path = zip_path.with_extension("part");

    let urls = [
        "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip",
        "https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip",
    ];

    let mut download_err = None;
    let mut downloaded_ok = false;
    for url in urls {
        match download_file_with_progress(&client, window, url, &zip_path, "FFmpeg", 0.0, 90.0).await
        {
            Ok(()) => {
                downloaded_ok = true;
                break;
            }
            Err(e) => {
                let _ = std::fs::remove_file(&part_path);
                let _ = std::fs::remove_file(&zip_path);
                download_err = Some(e);
            }
        }
    }

    if !downloaded_ok {
        return Err(download_err.unwrap_or_else(|| {
            AppError::Ffmpeg("FFmpeg 下载失败，请检查网络连接或手动下载。".to_string())
        }));
    }

    emit_progress(
        window,
        FfmpegDownloadProgressEvent {
            stage: "extracting".to_string(),
            progress: 92.0,
            downloaded_bytes: 0,
            total_bytes: None,
            message: "正在解压并安装...".to_string(),
            installed_path: None,
            error: None,
        },
    );

    let zip_clone = zip_path.clone();
    let bin_clone = bin_dir.to_path_buf();
    let extract_res = tauri::async_runtime::spawn_blocking(move || {
        extract_binaries_from_zip(&zip_clone, &bin_clone, &["ffmpeg.exe", "ffprobe.exe"])
    })
    .await
    .map_err(|e| AppError::Ffmpeg(format!("解压任务异常: {}", e)));

    let _ = std::fs::remove_file(&zip_path);
    let _ = std::fs::remove_file(&part_path);

    extract_res??;
    Ok(bin_dir.join("ffmpeg.exe"))
}

#[cfg(target_os = "macos")]
async fn install_platform_ffmpeg(window: &WebviewWindow, bin_dir: &Path) -> Result<PathBuf, AppError> {
    // Prefer existing Homebrew installation when both binaries are present.
    for prefix in ["/opt/homebrew/bin", "/usr/local/bin"] {
        let ffmpeg_bin = PathBuf::from(prefix).join("ffmpeg");
        let ffprobe_bin = PathBuf::from(prefix).join("ffprobe");
        if ffmpeg_bin.is_file() && ffprobe_bin.is_file() {
            return Ok(ffmpeg_bin);
        }
    }

    let client = build_http_client()?;
    let ffmpeg_zip = bin_dir.join("ffmpeg-macos.zip");
    let ffprobe_zip = bin_dir.join("ffprobe-macos.zip");

    let sources: Vec<(&str, &str)> = if cfg!(target_arch = "aarch64") {
        vec![
            (
                "https://ffmpeg.martin-riedl.de/redirect/latest/macos/arm64/release/ffmpeg.zip",
                "https://ffmpeg.martin-riedl.de/redirect/latest/macos/arm64/release/ffprobe.zip",
            ),
            (
                "https://evermeet.cx/ffmpeg/getrelease/zip",
                "https://evermeet.cx/ffmpeg/getrelease/ffprobe/zip",
            ),
        ]
    } else {
        vec![(
            "https://evermeet.cx/ffmpeg/getrelease/zip",
            "https://evermeet.cx/ffmpeg/getrelease/ffprobe/zip",
        )]
    };

    let mut last_err = None;
    let mut ok = false;
    for (ffmpeg_url, ffprobe_url) in sources {
        match download_file_with_progress(
            &client,
            window,
            ffmpeg_url,
            &ffmpeg_zip,
            "FFmpeg",
            0.0,
            45.0,
        )
        .await
        {
            Ok(()) => {
                match download_file_with_progress(
                    &client,
                    window,
                    ffprobe_url,
                    &ffprobe_zip,
                    "FFprobe",
                    45.0,
                    90.0,
                )
                .await
                {
                    Ok(()) => {
                        ok = true;
                        break;
                    }
                    Err(e) => {
                        let _ = std::fs::remove_file(&ffmpeg_zip);
                        let _ = std::fs::remove_file(&ffprobe_zip);
                        last_err = Some(e);
                    }
                }
            }
            Err(e) => {
                let _ = std::fs::remove_file(&ffmpeg_zip);
                last_err = Some(e);
            }
        }
    }

    if !ok {
        let base = last_err
            .map(|e| e.to_string())
            .unwrap_or_else(|| "下载失败".to_string());
        return Err(AppError::Ffmpeg(format!(
            "{}（也可在终端运行 `brew install ffmpeg` 后点击重新探测）",
            base
        )));
    }

    emit_progress(
        window,
        FfmpegDownloadProgressEvent {
            stage: "extracting".to_string(),
            progress: 92.0,
            downloaded_bytes: 0,
            total_bytes: None,
            message: "正在解压并安装...".to_string(),
            installed_path: None,
            error: None,
        },
    );

    let f_zip = ffmpeg_zip.clone();
    let p_zip = ffprobe_zip.clone();
    let bin_clone = bin_dir.to_path_buf();
    let res = tauri::async_runtime::spawn_blocking(move || {
        extract_binaries_from_zip(&f_zip, &bin_clone, &["ffmpeg"])?;
        extract_binaries_from_zip(&p_zip, &bin_clone, &["ffprobe"])?;
        Ok::<(), AppError>(())
    })
    .await
    .map_err(|e| AppError::Ffmpeg(format!("解压任务异常: {}", e)));

    let _ = std::fs::remove_file(&ffmpeg_zip);
    let _ = std::fs::remove_file(&ffprobe_zip);
    let _ = std::fs::remove_file(ffmpeg_zip.with_extension("part"));
    let _ = std::fs::remove_file(ffprobe_zip.with_extension("part"));

    res??;
    Ok(bin_dir.join("ffmpeg"))
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
async fn install_platform_ffmpeg(
    _window: &WebviewWindow,
    _bin_dir: &Path,
) -> Result<PathBuf, AppError> {
    Err(AppError::Ffmpeg(
        "当前系统请使用包管理器安装 FFmpeg（例如 `sudo apt install ffmpeg`）。".to_string(),
    ))
}

pub async fn download_and_setup_ffmpeg(
    window: WebviewWindow,
    app_data_dir: PathBuf,
    db: Arc<Mutex<CacheDb>>,
) -> Result<String, AppError> {
    let bin_dir = app_data_dir.join("bin");
    if let Err(e) = tokio::fs::create_dir_all(&bin_dir).await {
        let msg = format!("无法创建安装目录: {}", e);
        emit_error(&window, &msg);
        return Err(AppError::Ffmpeg(msg));
    }

    emit_progress(
        &window,
        FfmpegDownloadProgressEvent {
            stage: "downloading".to_string(),
            progress: 0.0,
            downloaded_bytes: 0,
            total_bytes: None,
            message: "正在连接下载服务器...".to_string(),
            installed_path: None,
            error: None,
        },
    );

    let installed = match install_platform_ffmpeg(&window, &bin_dir).await {
        Ok(path) => path,
        Err(e) => {
            emit_error(&window, &e.to_string());
            return Err(e);
        }
    };

    let installed_str = installed.to_string_lossy().to_string();

    emit_progress(
        &window,
        FfmpegDownloadProgressEvent {
            stage: "configuring".to_string(),
            progress: 98.0,
            downloaded_bytes: 0,
            total_bytes: None,
            message: "正在写入配置...".to_string(),
            installed_path: Some(installed_str.clone()),
            error: None,
        },
    );

    {
        let guard = db
            .lock()
            .map_err(|_| AppError::Message("数据库锁异常".to_string()))?;
        guard.set_kv(KV_MANAGED_FFMPEG_PATH, &installed_str)?;
        guard.set_kv(KV_PENDING_FFMPEG_VERIFY, "true")?;
    }

    emit_progress(
        &window,
        FfmpegDownloadProgressEvent {
            stage: "completed".to_string(),
            progress: 100.0,
            downloaded_bytes: 0,
            total_bytes: None,
            message: "FFmpeg 已安装，正在重启以完成环境校验...".to_string(),
            installed_path: Some(installed_str.clone()),
            error: None,
        },
    );

    Ok(installed_str)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::SimpleFileOptions;
    use zip::ZipWriter;

    #[test]
    fn test_extract_binaries_from_zip() {
        let temp_dir =
            std::env::temp_dir().join(format!("playvault_zip_test_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&temp_dir).expect("create temp dir");

        let zip_path = temp_dir.join("bundle.zip");
        {
            let file = std::fs::File::create(&zip_path).expect("create zip");
            let mut writer = ZipWriter::new(file);
            let opts = SimpleFileOptions::default();

            writer
                .start_file("ffmpeg-7.0/bin/ffmpeg.exe", opts)
                .expect("start ffmpeg entry");
            writer.write_all(b"fake-ffmpeg").expect("write ffmpeg");

            writer
                .start_file("ffmpeg-7.0/bin/ffprobe.exe", opts)
                .expect("start ffprobe entry");
            writer.write_all(b"fake-ffprobe").expect("write ffprobe");

            writer
                .start_file("ffmpeg-7.0/README.txt", opts)
                .expect("start readme entry");
            writer.write_all(b"ignored").expect("write readme");

            writer.finish().expect("finish zip");
        }

        let bin_dir = temp_dir.join("bin");
        let extracted = extract_binaries_from_zip(&zip_path, &bin_dir, &["ffmpeg.exe", "ffprobe.exe"])
            .expect("extract ok");
        assert_eq!(extracted.len(), 2);
        assert_eq!(
            std::fs::read(bin_dir.join("ffmpeg.exe")).expect("read ffmpeg"),
            b"fake-ffmpeg"
        );
        assert_eq!(
            std::fs::read(bin_dir.join("ffprobe.exe")).expect("read ffprobe"),
            b"fake-ffprobe"
        );
        assert!(!bin_dir.join("README.txt").exists());

        let missing = extract_binaries_from_zip(&zip_path, &bin_dir, &["nonexistent.exe"]);
        assert!(missing.is_err());

        let _ = std::fs::remove_dir_all(&temp_dir);
    }
}
