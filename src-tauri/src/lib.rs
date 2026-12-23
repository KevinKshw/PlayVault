pub mod db;
pub mod disk;
pub mod ffmpeg;
pub mod ffmpeg_installer;
pub mod image_export;
pub mod media_source;
pub mod models;
pub mod psn_cloud;
pub mod scanner;

use crate::db::CacheDb;
use crate::media_source::{LocalFolderMediaSource, MediaSource, UsbDriveMediaSource};
use crate::models::{
    AppError, CacheStats, DiskSpaceCheck, ExportRequest, FfmpegStatus, FfmpegVerifyResult,
    HardwareEncoder, ImageExportPreset, MediaSourceInfo, MediaType, PreviewAssets, PsnCloudStatus,
    ScanResult, SourceKind, TranscodeProgressEvent,
};
use chrono::Utc;
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;
use tokio::sync::Semaphore;

pub struct AppState {
    pub db: Arc<Mutex<CacheDb>>,
    pub app_data_dir: PathBuf,
    pub cache_dir: PathBuf,
    pub custom_ffmpeg_path: Mutex<Option<String>>,
    pub ffmpeg_downloading: Arc<AtomicBool>,
    pub psn_session: Arc<tokio::sync::Mutex<psn_cloud::PsnSession>>,
}

struct DownloadFlagGuard(Arc<AtomicBool>);

impl Drop for DownloadFlagGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

#[tauri::command]
fn detect_usb_sources() -> Vec<MediaSourceInfo> {
    scanner::detect_usb_sources()
}

#[tauri::command]
async fn scan_media_source(
    app: AppHandle,
    state: State<'_, AppState>,
    root_path: String,
    source_id: Option<String>,
    source_name: Option<String>,
    kind: Option<SourceKind>,
) -> Result<ScanResult, AppError> {
    let resolved_kind = kind.unwrap_or(SourceKind::LocalFolder);
    let target = Path::new(&root_path);
    if !target.exists() {
        return Err(AppError::NotFound(format!("找不到目录: {}", root_path)));
    }

    // Grant Tauri asset protocol scope so thumbnails/videos load cleanly in WebView
    let _ = app.asset_protocol_scope().allow_directory(&root_path, true);
    let _ = app
        .asset_protocol_scope()
        .allow_directory(&state.cache_dir, true);

    let custom_ffmpeg = state
        .custom_ffmpeg_path
        .lock()
        .ok()
        .and_then(|g| g.clone());
    let managed_bin = state.app_data_dir.join("bin");
    let ffprobe_path = ffmpeg::check_ffmpeg_status(custom_ffmpeg, Some(&managed_bin)).ffprobe_path;

    let id = source_id.unwrap_or_else(|| {
        format!(
            "local-{}",
            uuid::Uuid::new_v4().to_string().chars().take(8).collect::<String>()
        )
    });
    let name = source_name.unwrap_or_else(|| {
        target
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| root_path.clone())
    });

    let (_, has_ps5_structure) = scanner::resolve_scan_root(&root_path);
    let db_arc = Arc::clone(&state.db);

    let items = tauri::async_runtime::spawn_blocking(move || {
        let guard = db_arc
            .lock()
            .map_err(|_| AppError::Message("数据库锁异常".to_string()))?;
        match resolved_kind {
            SourceKind::UsbDrive => {
                let src = UsbDriveMediaSource {
                    id: id.clone(),
                    display_name: name.clone(),
                    root_path: root_path.clone(),
                };
                src.scan(&guard, ffprobe_path.as_deref())
            }
            SourceKind::LocalFolder => {
                let src = LocalFolderMediaSource {
                    id: id.clone(),
                    display_name: name.clone(),
                    root_path: root_path.clone(),
                };
                src.scan(&guard, ffprobe_path.as_deref())
            }
            SourceKind::PsnCloud => {
                let src = media_source::PsnCloudMediaSource {
                    id: id.clone(),
                    display_name: name.clone(),
                };
                src.scan(&guard, ffprobe_path.as_deref())
            }
        }
        .map(|list| (list, id, name, root_path))
    })
    .await
    .map_err(|e| AppError::Message(format!("扫描任务异常终止: {}", e)))??;

    let (media_items, final_id, final_name, final_root) = items;
    let duplicate_count = media_items.iter().filter(|i| i.is_duplicate).count() as u32;
    let games: Vec<String> = media_items
        .iter()
        .map(|i| i.game_name.clone())
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();
    let item_count = media_items.len() as u32;

    let source = MediaSourceInfo {
        id: final_id,
        name: final_name,
        kind: resolved_kind,
        root_path: final_root,
        has_ps5_structure,
        total_bytes: 0,
        available_bytes: 0,
        is_removable: resolved_kind == SourceKind::UsbDrive,
        item_count: Some(item_count),
    };

    Ok(ScanResult {
        source,
        items: media_items,
        games,
        duplicate_count,
        scanned_at: Utc::now().to_rfc3339(),
    })
}

#[tauri::command]
fn check_ffmpeg_status(
    state: State<'_, AppState>,
    custom_path: Option<String>,
) -> FfmpegStatus {
    if let Some(ref p) = custom_path {
        if let Ok(mut g) = state.custom_ffmpeg_path.lock() {
            let trimmed = p.trim();
            *g = if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            };
        }
    }
    let effective = custom_path
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            state
                .custom_ffmpeg_path
                .lock()
                .ok()
                .and_then(|g| g.clone())
        });
    let managed_bin = state.app_data_dir.join("bin");
    ffmpeg::check_ffmpeg_status(effective, Some(&managed_bin))
}

#[tauri::command]
fn probe_hardware_encoders(state: State<'_, AppState>) -> Vec<HardwareEncoder> {
    let custom = state
        .custom_ffmpeg_path
        .lock()
        .ok()
        .and_then(|g| g.clone());
    let managed_bin = state.app_data_dir.join("bin");
    let status = ffmpeg::check_ffmpeg_status(custom, Some(&managed_bin));
    ffmpeg::probe_hardware_encoders(status.ffmpeg_path.as_deref())
}

#[tauri::command]
async fn download_and_setup_ffmpeg(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<String, AppError> {
    if state
        .ffmpeg_downloading
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err(AppError::Ffmpeg("正在下载并配置 FFmpeg，请稍候。".to_string()));
    }
    let _guard = DownloadFlagGuard(Arc::clone(&state.ffmpeg_downloading));

    let installed = ffmpeg_installer::download_and_setup_ffmpeg(
        window,
        state.app_data_dir.clone(),
        Arc::clone(&state.db),
    )
    .await?;

    if let Ok(mut g) = state.custom_ffmpeg_path.lock() {
        *g = Some(installed.clone());
    }
    Ok(installed)
}

#[tauri::command]
async fn consume_pending_ffmpeg_verify(
    state: State<'_, AppState>,
) -> Result<Option<FfmpegVerifyResult>, AppError> {
    let (should_verify, managed_path) = {
        let guard = state
            .db
            .lock()
            .map_err(|_| AppError::Message("数据库锁异常".to_string()))?;
        let pending = guard
            .get_kv(ffmpeg_installer::KV_PENDING_FFMPEG_VERIFY)?
            .unwrap_or_default();
        if pending != "true" {
            return Ok(None);
        }
        // Clear immediately before running binary checks to prevent repeat popups.
        guard.set_kv(ffmpeg_installer::KV_PENDING_FFMPEG_VERIFY, "false")?;
        let managed = guard.get_kv(ffmpeg_installer::KV_MANAGED_FFMPEG_PATH)?;
        (true, managed)
    };

    if !should_verify {
        return Ok(None);
    }

    let effective_path = state
        .custom_ffmpeg_path
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .or(managed_path);
    let managed_bin = state.app_data_dir.join("bin");

    let result = tauri::async_runtime::spawn_blocking(move || {
        ffmpeg::verify_ffmpeg_installation(effective_path, Some(&managed_bin))
    })
    .await
    .map_err(|e| AppError::Ffmpeg(format!("FFmpeg 校验任务异常: {}", e)))?;

    Ok(Some(result))
}

#[tauri::command]
fn check_disk_space(target_dir: String, estimated_bytes: u64) -> DiskSpaceCheck {
    disk::check_disk_space(&target_dir, estimated_bytes)
}

#[tauri::command]
async fn start_transcode_batch(
    app: AppHandle,
    state: State<'_, AppState>,
    request: ExportRequest,
) -> Result<Vec<String>, AppError> {
    if request.items.is_empty() {
        return Err(AppError::Message("未选择需要导出的媒体项。".to_string()));
    }

    let estimated_total: u64 = request.items.iter().map(|i| i.file_size).sum();
    let space = disk::check_disk_space(&request.output_dir, estimated_total);
    if !space.sufficient {
        return Err(AppError::DiskSpace(
            space
                .warning_message
                .unwrap_or_else(|| "目标磁盘剩余空间不足。".to_string()),
        ));
    }

    let needs_video_ffmpeg = request
        .items
        .iter()
        .any(|i| i.media_type == MediaType::Video);
    let needs_image_ffmpeg = request.items.iter().any(|i| {
        i.media_type == MediaType::Screenshot
            && request.image_preset != ImageExportPreset::OriginalCopy
    });

    let custom = state
        .custom_ffmpeg_path
        .lock()
        .ok()
        .and_then(|g| g.clone());
    let managed_bin = state.app_data_dir.join("bin");
    let status = ffmpeg::check_ffmpeg_status(custom, Some(&managed_bin));
    let ffmpeg_path = status.ffmpeg_path;
    let ffprobe_path = status.ffprobe_path;

    if (needs_video_ffmpeg || needs_image_ffmpeg) && ffmpeg_path.is_none() {
        return Err(AppError::Ffmpeg(
            "未检测到可用的 FFmpeg，请先在设置中安装或指定路径。".to_string(),
        ));
    }
    if needs_video_ffmpeg && ffprobe_path.is_none() {
        return Err(AppError::Ffmpeg(
            "未检测到可用的 FFprobe，请先在设置中安装或指定路径。".to_string(),
        ));
    }

    let concurrency = request.max_concurrency.clamp(1, 4);
    let semaphore = Arc::new(Semaphore::new(concurrency));
    let db_arc = Arc::clone(&state.db);
    let psn_arc = Arc::clone(&state.psn_session);
    let cache_dir = state.cache_dir.clone();
    let mut task_ids = Vec::with_capacity(request.items.len());

    for (idx, mut item) in request.items.into_iter().enumerate() {
        let task_id = item
            .task_id
            .clone()
            .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
        task_ids.push(task_id.clone());

        let app_clone = app.clone();
        let db_clone = Arc::clone(&db_arc);
        let sem_clone = Arc::clone(&semaphore);
        let psn_clone = Arc::clone(&psn_arc);
        let cache_clone = cache_dir.clone();

        if item.media_type == MediaType::Screenshot {
            let ext = image_export::resolve_image_extension(request.image_preset, &item);
            let out_path = ffmpeg::format_output_path_with_ext(
                &request.output_dir,
                &request.naming_template,
                &item,
                idx,
                &ext,
            );
            let ffmpeg_bin = ffmpeg_path.clone();
            let img_preset = request.image_preset;

            tauri::async_runtime::spawn(async move {
                let Ok(_permit) = sem_clone.acquire_owned().await else {
                    return;
                };
                if item.file_path.starts_with("psn://") {
                    let _ = app_clone.emit(
                        "transcode-progress",
                        TranscodeProgressEvent {
                            task_id: task_id.clone(),
                            media_id: item.media_id.clone(),
                            file_name: item.file_name.clone(),
                            status: "running".into(),
                            progress: 5.0,
                            speed: None,
                            eta_sec: None,
                            output_path: Some(out_path.to_string_lossy().to_string()),
                            verified: None,
                            error: None,
                        },
                    );
                    match psn_cloud::download_capture_to_cache(&psn_clone, &cache_clone, &item.media_id).await {
                        Ok(local_path) => {
                            item.file_path = local_path.to_string_lossy().to_string();
                        }
                        Err(e) => {
                            let _ = app_clone.emit(
                                "transcode-progress",
                                TranscodeProgressEvent {
                                    task_id,
                                    media_id: item.media_id,
                                    file_name: item.file_name,
                                    status: "failed".into(),
                                    progress: 0.0,
                                    speed: None,
                                    eta_sec: None,
                                    output_path: Some(out_path.to_string_lossy().to_string()),
                                    verified: Some(false),
                                    error: Some(e.to_string()),
                                },
                            );
                            return;
                        }
                    }
                }
                image_export::run_image_export_task(
                    app_clone,
                    &db_clone,
                    ffmpeg_bin,
                    item,
                    task_id,
                    out_path,
                    img_preset,
                )
                .await;
            });
        } else {
            let out_path =
                ffmpeg::format_output_path(&request.output_dir, &request.naming_template, &item, idx);
            let ffmpeg_bin = ffmpeg_path.clone().unwrap_or_default();
            let ffprobe_bin = ffprobe_path.clone().unwrap_or_default();
            let encoder = request.encoder_id.clone();
            let preset = request.preset;
            let clear_trim_on_success = request.clear_trim_on_success;

            tauri::async_runtime::spawn(async move {
                let Ok(_permit) = sem_clone.acquire_owned().await else {
                    return;
                };
                if item.file_path.starts_with("psn://") {
                    let _ = app_clone.emit(
                        "transcode-progress",
                        TranscodeProgressEvent {
                            task_id: task_id.clone(),
                            media_id: item.media_id.clone(),
                            file_name: item.file_name.clone(),
                            status: "running".into(),
                            progress: 5.0,
                            speed: None,
                            eta_sec: None,
                            output_path: Some(out_path.to_string_lossy().to_string()),
                            verified: None,
                            error: None,
                        },
                    );
                    match psn_cloud::download_capture_to_cache(&psn_clone, &cache_clone, &item.media_id).await {
                        Ok(local_path) => {
                            item.file_path = local_path.to_string_lossy().to_string();
                        }
                        Err(e) => {
                            let _ = app_clone.emit(
                                "transcode-progress",
                                TranscodeProgressEvent {
                                    task_id,
                                    media_id: item.media_id,
                                    file_name: item.file_name,
                                    status: "failed".into(),
                                    progress: 0.0,
                                    speed: None,
                                    eta_sec: None,
                                    output_path: Some(out_path.to_string_lossy().to_string()),
                                    verified: Some(false),
                                    error: Some(e.to_string()),
                                },
                            );
                            return;
                        }
                    }
                }
                ffmpeg::run_transcode_task(
                    app_clone,
                    &db_clone,
                    ffmpeg_bin,
                    ffprobe_bin,
                    item,
                    task_id,
                    out_path,
                    preset,
                    encoder,
                    clear_trim_on_success,
                )
                .await;
            });
        }
    }

    Ok(task_ids)
}

#[tauri::command]
async fn generate_media_preview_assets(
    app: AppHandle,
    state: State<'_, AppState>,
    file_path: String,
    fingerprint: String,
    duration_sec: f64,
) -> Result<PreviewAssets, AppError> {
    let custom = state
        .custom_ffmpeg_path
        .lock()
        .ok()
        .and_then(|g| g.clone());
    let managed_bin = state.app_data_dir.join("bin");
    let Some(ffmpeg_path) = ffmpeg::check_ffmpeg_status(custom, Some(&managed_bin)).ffmpeg_path else {
        return Ok(PreviewAssets {
            thumbnail_path: None,
            sprite_sheet_path: None,
        });
    };

    let cache_dir = state.cache_dir.clone();
    let _ = app.asset_protocol_scope().allow_directory(&cache_dir, true);
    let db_arc = Arc::clone(&state.db);
    let fp = fingerprint.clone();

    let assets = tauri::async_runtime::spawn_blocking(move || {
        ffmpeg::generate_thumbnail_and_sprite(&ffmpeg_path, &file_path, duration_sec, &cache_dir, &fp)
    })
    .await
    .map_err(|e| AppError::Message(format!("生成缩略图失败: {}", e)))??;

    if let Ok(guard) = db_arc.lock() {
        let _ = guard.update_preview_paths(
            &fingerprint,
            assets.thumbnail_path.as_deref(),
            assets.sprite_sheet_path.as_deref(),
        );
    }

    Ok(assets)
}

#[cfg_attr(not(test), allow(dead_code))]
fn normalize_reveal_path(raw: &str) -> String {
    let trimmed = raw.trim();
    let stripped = if cfg!(target_os = "windows") {
        trimmed.strip_prefix(r"\\?\").unwrap_or(trimmed)
    } else {
        trimmed
    };
    if cfg!(target_os = "windows") {
        stripped.replace('/', "\\")
    } else {
        stripped.to_string()
    }
}

#[tauri::command]
fn reveal_in_folder(app: AppHandle, path: String) -> Result<(), AppError> {
    let trimmed = path.trim();
    let target = Path::new(trimmed);
    if !target.exists() {
        return Err(AppError::NotFound(format!("文件或目录不存在: {}", trimmed)));
    }

    let resolved = std::fs::canonicalize(target)
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|_| trimmed.to_string());
    let normalized = normalize_reveal_path(&resolved);

    // Prefer Tauri opener native reveal (uses SHOpenFolderAndSelectItems on Windows / Finder on macOS).
    if app.opener().reveal_item_in_dir(&normalized).is_ok() {
        return Ok(());
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        if target.is_file() {
            std::process::Command::new("explorer")
                .raw_arg(format!("/select,\"{}\"", normalized))
                .spawn()?;
        } else {
            std::process::Command::new("explorer")
                .arg(&normalized)
                .spawn()?;
        }
    }
    #[cfg(target_os = "macos")]
    {
        if target.is_file() {
            std::process::Command::new("open")
                .args(["-R", &normalized])
                .spawn()?;
        } else {
            std::process::Command::new("open").arg(&normalized).spawn()?;
        }
    }
    #[cfg(target_os = "linux")]
    {
        let norm_path = Path::new(&normalized);
        let dir = if norm_path.is_file() {
            norm_path
                .parent()
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_else(|| normalized.clone())
        } else {
            normalized
        };
        std::process::Command::new("xdg-open").arg(&dir).spawn()?;
    }

    Ok(())
}

#[tauri::command]
fn get_cache_stats(state: State<'_, AppState>) -> Result<CacheStats, AppError> {
    let guard = state
        .db
        .lock()
        .map_err(|_| AppError::Message("数据库锁异常".to_string()))?;
    guard.get_stats()
}

#[tauri::command]
fn save_video_trim(
    state: State<'_, AppState>,
    fingerprint: String,
    trim_start: f64,
    trim_end: f64,
) -> Result<(), AppError> {
    if !trim_start.is_finite()
        || !trim_end.is_finite()
        || trim_start < 0.0
        || trim_end <= trim_start + 0.05
    {
        return Err(AppError::Message(
            "裁剪区间无效：出点必须大于入点至少 0.05 秒。".to_string(),
        ));
    }
    let guard = state
        .db
        .lock()
        .map_err(|_| AppError::Message("数据库锁异常".to_string()))?;
    guard.set_trim_draft(&fingerprint, trim_start, trim_end)
}

#[tauri::command]
fn clear_video_trim(state: State<'_, AppState>, fingerprint: String) -> Result<(), AppError> {
    let guard = state
        .db
        .lock()
        .map_err(|_| AppError::Message("数据库锁异常".to_string()))?;
    guard.delete_trim_draft(&fingerprint)
}

#[tauri::command]
fn clear_media_cache(state: State<'_, AppState>) -> Result<CacheStats, AppError> {
    let guard = state
        .db
        .lock()
        .map_err(|_| AppError::Message("数据库锁异常".to_string()))?;
    guard.clear_cache()?;
    let thumbs = state.cache_dir.join("thumbnails");
    let sprites = state.cache_dir.join("sprites");
    let _ = std::fs::remove_dir_all(&thumbs);
    let _ = std::fs::remove_dir_all(&sprites);
    guard.get_stats()
}

#[tauri::command]
async fn get_psn_status(state: State<'_, AppState>) -> Result<PsnCloudStatus, AppError> {
    let session = state.psn_session.lock().await;
    Ok(psn_cloud::get_psn_status_async(&session).await)
}

#[tauri::command]
async fn connect_psn_npsso(
    state: State<'_, AppState>,
    npsso: String,
) -> Result<PsnCloudStatus, AppError> {
    let session = state.psn_session.lock().await;
    psn_cloud::connect_psn_npsso_async(&session, npsso).await
}

#[tauri::command]
async fn disconnect_psn(state: State<'_, AppState>) -> Result<PsnCloudStatus, AppError> {
    let mut session = state.psn_session.lock().await;
    psn_cloud::disconnect_psn_async(&mut session).await
}

#[tauri::command]
async fn scan_psn_cloud(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<ScanResult, AppError> {
    let _ = app
        .asset_protocol_scope()
        .allow_directory(&state.cache_dir, true);
    let psn_arc = Arc::clone(&state.psn_session);
    let db_arc = Arc::clone(&state.db);
    let cache_dir = state.cache_dir.clone();
    psn_cloud::sync_cloud_captures(&psn_arc, &db_arc, &cache_dir).await
}

#[tauri::command]
async fn download_psn_capture(
    app: AppHandle,
    state: State<'_, AppState>,
    media_id: String,
) -> Result<String, AppError> {
    let _ = app
        .asset_protocol_scope()
        .allow_directory(&state.cache_dir, true);
    let psn_arc = Arc::clone(&state.psn_session);
    let cache_dir = state.cache_dir.clone();
    let local_path = psn_cloud::download_capture_to_cache(&psn_arc, &cache_dir, &media_id).await?;
    Ok(local_path.to_string_lossy().to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("playvault"));
            std::fs::create_dir_all(&app_data_dir)?;
            let cache_dir = app_data_dir.join("cache");
            std::fs::create_dir_all(&cache_dir)?;

            let db_path = app_data_dir.join("library_cache.sqlite");
            let db = CacheDb::open(&db_path).expect("failed to open SQLite cache db");
            let persisted_ffmpeg = db
                .get_kv(ffmpeg_installer::KV_MANAGED_FFMPEG_PATH)
                .ok()
                .flatten();

            let _ = app.asset_protocol_scope().allow_directory(&cache_dir, true);

            app.manage(AppState {
                db: Arc::new(Mutex::new(db)),
                app_data_dir: app_data_dir.clone(),
                cache_dir,
                custom_ffmpeg_path: Mutex::new(persisted_ffmpeg),
                ffmpeg_downloading: Arc::new(AtomicBool::new(false)),
                psn_session: Arc::new(tokio::sync::Mutex::new(psn_cloud::PsnSession::new(
                    app_data_dir,
                ))),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            detect_usb_sources,
            scan_media_source,
            check_ffmpeg_status,
            probe_hardware_encoders,
            download_and_setup_ffmpeg,
            consume_pending_ffmpeg_verify,
            check_disk_space,
            start_transcode_batch,
            generate_media_preview_assets,
            reveal_in_folder,
            get_cache_stats,
            clear_media_cache,
            save_video_trim,
            clear_video_trim,
            get_psn_status,
            connect_psn_npsso,
            disconnect_psn,
            scan_psn_cloud,
            download_psn_capture,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::normalize_reveal_path;

    #[test]
    fn test_normalize_reveal_path() {
        #[cfg(target_os = "windows")]
        {
            assert_eq!(
                normalize_reveal_path(r"E:/PS5_Exports\影之刃零_trim.mp4"),
                r"E:\PS5_Exports\影之刃零_trim.mp4"
            );
            assert_eq!(
                normalize_reveal_path(r"\\?\E:\PS5_Exports\God of War_trim.mp4"),
                r"E:\PS5_Exports\God of War_trim.mp4"
            );
        }
        #[cfg(not(target_os = "windows"))]
        {
            assert_eq!(
                normalize_reveal_path(" /Users/demo/Exports/clip_trim.mp4 "),
                "/Users/demo/Exports/clip_trim.mp4"
            );
        }
    }
}
