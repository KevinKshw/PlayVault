use serde::{Deserialize, Serialize};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum AppError {
    #[error("IO 错误: {0}")]
    Io(#[from] std::io::Error),
    #[error("数据库错误: {0}")]
    Db(#[from] rusqlite::Error),
    #[error("JSON 解析错误: {0}")]
    Json(#[from] serde_json::Error),
    #[error("找不到路径或资源: {0}")]
    NotFound(String),
    #[error("FFmpeg 错误: {0}")]
    Ffmpeg(String),
    #[error("磁盘空间不足: {0}")]
    DiskSpace(String),
    #[error("钥匙串错误: {0}")]
    Keyring(String),
    #[error("功能预留尚未启用: {0}")]
    NotImplemented(String),
    #[error("{0}")]
    Message(String),
}

impl serde::Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::ser::Serializer,
    {
        serializer.serialize_str(&self.to_string())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MediaType {
    Screenshot,
    Video,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SourceKind {
    UsbDrive,
    LocalFolder,
    PsnCloud,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaSourceInfo {
    pub id: String,
    pub name: String,
    pub kind: SourceKind,
    pub root_path: String,
    pub has_ps5_structure: bool,
    pub total_bytes: u64,
    pub available_bytes: u64,
    pub is_removable: bool,
    pub item_count: Option<u32>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoMetadata {
    pub width: u32,
    pub height: u32,
    pub fps: f32,
    pub duration_sec: f64,
    pub is_hdr: bool,
    pub codec: String,
    pub codec_tag_string: Option<String>,
    pub profile: Option<String>,
    pub pix_fmt: Option<String>,
    pub color_transfer: Option<String>,
    pub color_primaries: Option<String>,
    pub bitrate: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaItem {
    pub id: String,
    pub fingerprint: String,
    pub source_id: String,
    pub file_path: String,
    pub file_name: String,
    pub extension: String,
    pub media_type: MediaType,
    pub game_name: String,
    pub captured_at: String,
    pub file_size: u64,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub duration_sec: Option<f64>,
    pub fps: Option<f32>,
    pub is_hdr: bool,
    pub codec: Option<String>,
    pub is_trophy_clip: bool,
    pub is_duplicate: bool,
    pub duplicate_of_id: Option<String>,
    pub is_exported: bool,
    pub exported_mp4_path: Option<String>,
    pub thumbnail_path: Option<String>,
    pub sprite_sheet_path: Option<String>,
    pub trim_start: Option<f64>,
    pub trim_end: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub source: MediaSourceInfo,
    pub items: Vec<MediaItem>,
    pub games: Vec<String>,
    pub duplicate_count: u32,
    pub scanned_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegStatus {
    pub available: bool,
    pub ffmpeg_path: Option<String>,
    pub ffprobe_path: Option<String>,
    pub version: Option<String>,
    pub download_url: String,
    pub install_hint: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HardwareEncoder {
    pub id: String,
    pub name: String,
    pub codec: String,
    pub vendor: String,
    pub supports_hdr: bool,
    pub recommended: bool,
    pub available: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ExportPreset {
    SdrCompatible,
    HdrMaster,
    FastShare1080p,
}

impl ExportPreset {
    pub fn as_str(&self) -> &'static str {
        match self {
            ExportPreset::SdrCompatible => "sdrCompatible",
            ExportPreset::HdrMaster => "hdrMaster",
            ExportPreset::FastShare1080p => "fastShare1080p",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
pub enum ImageExportPreset {
    #[default]
    #[serde(rename = "original_copy")]
    OriginalCopy,
    #[serde(rename = "image_lossless_png")]
    ImageLosslessPng,
    #[serde(rename = "image_social_jpg")]
    ImageSocialJpg,
    #[serde(rename = "image_webp")]
    ImageWebp,
}

impl ImageExportPreset {
    pub fn as_str(&self) -> &'static str {
        match self {
            ImageExportPreset::OriginalCopy => "original_copy",
            ImageExportPreset::ImageLosslessPng => "image_lossless_png",
            ImageExportPreset::ImageSocialJpg => "image_social_jpg",
            ImageExportPreset::ImageWebp => "image_webp",
        }
    }
}

fn default_video_media_type() -> MediaType {
    MediaType::Video
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportItemInput {
    pub task_id: Option<String>,
    pub media_id: String,
    pub fingerprint: String,
    pub file_path: String,
    pub file_name: String,
    pub game_name: String,
    pub captured_at: String,
    pub file_size: u64,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub duration_sec: Option<f64>,
    pub is_hdr: bool,
    #[serde(default = "default_video_media_type")]
    pub media_type: MediaType,
    #[serde(default)]
    pub extension: Option<String>,
    #[serde(default)]
    pub trim_start: Option<f64>,
    #[serde(default)]
    pub trim_end: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportRequest {
    pub items: Vec<ExportItemInput>,
    pub output_dir: String,
    pub naming_template: String,
    pub preset: ExportPreset,
    #[serde(default)]
    pub image_preset: ImageExportPreset,
    pub encoder_id: String,
    pub max_concurrency: usize,
    #[serde(default)]
    pub clear_trim_on_success: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscodeProgressEvent {
    pub task_id: String,
    pub media_id: String,
    pub file_name: String,
    pub status: String, // queued | running | verifying | completed | failed | cancelled
    pub progress: f32,  // 0.0..=100.0
    pub speed: Option<String>,
    pub eta_sec: Option<u64>,
    pub output_path: Option<String>,
    pub verified: Option<bool>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskSpaceCheck {
    pub target_path: String,
    pub available_bytes: u64,
    pub estimated_required_bytes: u64,
    pub sufficient: bool,
    pub warning_message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheStats {
    pub cached_media_count: u64,
    pub exported_count: u64,
    pub thumbnail_count: u64,
    pub db_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PsnCloudStatus {
    pub connected: bool,
    pub online_id: Option<String>,
    pub account_id: Option<String>,
    pub token_stored_in_keychain: bool,
    pub last_synced_at: Option<String>,
    pub status_message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewAssets {
    pub thumbnail_path: Option<String>,
    pub sprite_sheet_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegDownloadProgressEvent {
    pub stage: String, // downloading | extracting | configuring | completed | error
    pub progress: f32, // 0.0..=100.0
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub message: String,
    pub installed_path: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegVerifyResult {
    pub success: bool,
    pub ffmpeg_version: Option<String>,
    pub ffprobe_version: Option<String>,
    pub ffmpeg_path: Option<String>,
    pub ffprobe_path: Option<String>,
    pub encoders: Vec<HardwareEncoder>,
    pub error_summary: Option<String>,
}
