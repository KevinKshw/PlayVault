use crate::db::CacheDb;
use crate::ffmpeg;
use crate::models::{ExportItemInput, ImageExportPreset, TranscodeProgressEvent};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter};

pub fn resolve_image_extension(preset: ImageExportPreset, item: &ExportItemInput) -> String {
    match preset {
        ImageExportPreset::OriginalCopy => item
            .extension
            .as_deref()
            .map(|e| e.trim().trim_start_matches('.').to_ascii_lowercase())
            .filter(|e| !e.is_empty())
            .or_else(|| {
                Path::new(&item.file_path)
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(|e| e.to_ascii_lowercase())
            })
            .unwrap_or_else(|| "png".to_string()),
        ImageExportPreset::ImageLosslessPng => "png".to_string(),
        ImageExportPreset::ImageSocialJpg => "jpg".to_string(),
        ImageExportPreset::ImageWebp => "webp".to_string(),
    }
}

pub fn build_image_export_args(
    input_path: &str,
    output_path: &str,
    preset: ImageExportPreset,
) -> Vec<String> {
    let mut args: Vec<String> = vec![
        "-y".into(),
        "-i".into(),
        input_path.into(),
        "-frames:v".into(),
        "1".into(),
    ];

    match preset {
        ImageExportPreset::OriginalCopy => {}
        ImageExportPreset::ImageLosslessPng => {
            args.extend(["-c:v", "png", "-compression_level", "6"].map(Into::into));
        }
        ImageExportPreset::ImageSocialJpg => {
            // High-quality JPEG (~88% visual quality) preserving native resolution
            args.extend(["-c:v", "mjpeg", "-q:v", "3", "-pix_fmt", "yuvj420p"].map(Into::into));
        }
        ImageExportPreset::ImageWebp => {
            args.extend(["-c:v", "libwebp", "-quality", "85", "-compression_level", "4"].map(Into::into));
        }
    }

    args.push(output_path.into());
    args
}

pub async fn run_image_export_task(
    app: AppHandle,
    db: &Mutex<CacheDb>,
    ffmpeg_path: Option<String>,
    item: ExportItemInput,
    task_id: String,
    output_path: PathBuf,
    preset: ImageExportPreset,
) {
    let output_str = output_path.to_string_lossy().to_string();
    let emit = |evt: TranscodeProgressEvent| {
        let _ = app.emit("transcode-progress", evt);
    };

    emit(TranscodeProgressEvent {
        task_id: task_id.clone(),
        media_id: item.media_id.clone(),
        file_name: item.file_name.clone(),
        status: "running".into(),
        progress: 20.0,
        speed: None,
        eta_sec: Some(1),
        output_path: Some(output_str.clone()),
        verified: None,
        error: None,
    });

    if let Some(parent) = output_path.parent() {
        if let Err(e) = tokio::fs::create_dir_all(parent).await {
            emit(TranscodeProgressEvent {
                task_id,
                media_id: item.media_id,
                file_name: item.file_name,
                status: "failed".into(),
                progress: 0.0,
                speed: None,
                eta_sec: None,
                output_path: Some(output_str),
                verified: Some(false),
                error: Some(format!("无法创建输出目录: {}", e)),
            });
            return;
        }
    }

    if preset == ImageExportPreset::OriginalCopy {
        match tokio::fs::copy(&item.file_path, &output_path).await {
            Ok(bytes) if bytes > 0 => {
                if let Ok(guard) = db.lock() {
                    let _ = guard.record_export(&item.fingerprint, &output_str, preset.as_str(), true);
                }
                emit(TranscodeProgressEvent {
                    task_id,
                    media_id: item.media_id,
                    file_name: item.file_name,
                    status: "completed".into(),
                    progress: 100.0,
                    speed: None,
                    eta_sec: Some(0),
                    output_path: Some(output_str),
                    verified: Some(true),
                    error: None,
                });
            }
            Ok(_) => {
                emit(TranscodeProgressEvent {
                    task_id,
                    media_id: item.media_id,
                    file_name: item.file_name,
                    status: "failed".into(),
                    progress: 0.0,
                    speed: None,
                    eta_sec: None,
                    output_path: Some(output_str),
                    verified: Some(false),
                    error: Some("复制完成但输出文件为空（0 字节）".to_string()),
                });
            }
            Err(e) => {
                emit(TranscodeProgressEvent {
                    task_id,
                    media_id: item.media_id,
                    file_name: item.file_name,
                    status: "failed".into(),
                    progress: 0.0,
                    speed: None,
                    eta_sec: None,
                    output_path: Some(output_str),
                    verified: Some(false),
                    error: Some(format!("复制原图失败: {}", e)),
                });
            }
        }
        return;
    }

    let Some(bin) = ffmpeg_path else {
        emit(TranscodeProgressEvent {
            task_id,
            media_id: item.media_id,
            file_name: item.file_name,
            status: "failed".into(),
            progress: 0.0,
            speed: None,
            eta_sec: None,
            output_path: Some(output_str),
            verified: Some(false),
            error: Some("未检测到可用的 FFmpeg，无法转换图片格式（可改用「原图无损归档」直接复制）。".to_string()),
        });
        return;
    };

    let args = build_image_export_args(&item.file_path, &output_str, preset);
    let output = match ffmpeg::new_tokio_command(&bin).args(&args).output().await {
        Ok(o) => o,
        Err(e) => {
            emit(TranscodeProgressEvent {
                task_id,
                media_id: item.media_id,
                file_name: item.file_name,
                status: "failed".into(),
                progress: 0.0,
                speed: None,
                eta_sec: None,
                output_path: Some(output_str),
                verified: Some(false),
                error: Some(format!("启动 FFmpeg 失败: {}", e)),
            });
            return;
        }
    };

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let err_line = ffmpeg::extract_ffmpeg_error_line(&stderr)
            .unwrap_or_else(|| "图片格式转换失败".to_string());
        emit(TranscodeProgressEvent {
            task_id,
            media_id: item.media_id,
            file_name: item.file_name,
            status: "failed".into(),
            progress: 0.0,
            speed: None,
            eta_sec: None,
            output_path: Some(output_str),
            verified: Some(false),
            error: Some(err_line),
        });
        return;
    }

    let file_ok = tokio::fs::metadata(&output_path)
        .await
        .map(|m| m.len() > 0)
        .unwrap_or(false);
    if !file_ok {
        emit(TranscodeProgressEvent {
            task_id,
            media_id: item.media_id,
            file_name: item.file_name,
            status: "failed".into(),
            progress: 0.0,
            speed: None,
            eta_sec: None,
            output_path: Some(output_str),
            verified: Some(false),
            error: Some("图片导出后文件缺失或大小为 0".to_string()),
        });
        return;
    }

    if let Ok(guard) = db.lock() {
        let _ = guard.record_export(&item.fingerprint, &output_str, preset.as_str(), true);
    }

    emit(TranscodeProgressEvent {
        task_id,
        media_id: item.media_id,
        file_name: item.file_name,
        status: "completed".into(),
        progress: 100.0,
        speed: None,
        eta_sec: Some(0),
        output_path: Some(output_str),
        verified: Some(true),
        error: None,
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::MediaType;

    fn sample_shot() -> ExportItemInput {
        ExportItemInput {
            task_id: None,
            media_id: "img1".into(),
            fingerprint: "fp-img1".into(),
            file_path: "E:/PS5/CREATE/Screenshots/Astro/shot.jpg".into(),
            file_name: "shot.jpg".into(),
            game_name: "Astro Bot".into(),
            captured_at: "2026-12-22T10:00:00Z".into(),
            file_size: 4096,
            width: Some(3840),
            height: Some(2160),
            duration_sec: None,
            is_hdr: false,
            media_type: MediaType::Screenshot,
            extension: Some("jpg".into()),
            trim_start: None,
            trim_end: None,
        }
    }

    #[test]
    fn test_resolve_image_extension_and_path() {
        let shot = sample_shot();
        assert_eq!(resolve_image_extension(ImageExportPreset::OriginalCopy, &shot), "jpg");
        assert_eq!(resolve_image_extension(ImageExportPreset::ImageLosslessPng, &shot), "png");
        assert_eq!(resolve_image_extension(ImageExportPreset::ImageSocialJpg, &shot), "jpg");
        assert_eq!(resolve_image_extension(ImageExportPreset::ImageWebp, &shot), "webp");

        let p = ffmpeg::format_output_path_with_ext("E:/Out", "{game}_{date}_{index}", &shot, 0, "webp");
        assert_eq!(p, PathBuf::from("E:/Out/Astro Bot_20261222_001.webp"));
    }

    #[test]
    fn test_build_image_export_args() {
        let png = build_image_export_args("in.jpg", "out.png", ImageExportPreset::ImageLosslessPng);
        assert!(png.windows(2).any(|w| w[0] == "-c:v" && w[1] == "png"));
        assert!(!png.iter().any(|a| a == "-s"));

        let jpg = build_image_export_args("in.png", "out.jpg", ImageExportPreset::ImageSocialJpg);
        assert!(jpg.windows(2).any(|w| w[0] == "-c:v" && w[1] == "mjpeg"));
        assert!(jpg.windows(2).any(|w| w[0] == "-q:v" && w[1] == "3"));
        assert!(!jpg.iter().any(|a| a == "-s"));

        let webp = build_image_export_args("in.png", "out.webp", ImageExportPreset::ImageWebp);
        assert!(webp.windows(2).any(|w| w[0] == "-c:v" && w[1] == "libwebp"));
        assert!(webp.windows(2).any(|w| w[0] == "-quality" && w[1] == "85"));
        assert!(!webp.iter().any(|a| a == "-s"));
    }
}
