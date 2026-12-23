use crate::db::CacheDb;
use crate::models::{AppError, MediaItem, SourceKind};
use crate::scanner;

/// Unified media source abstraction so future `PsnCloudMediaSource`
/// plugs seamlessly into the same scan pipeline as USB drives & local folders.
pub trait MediaSource: Send + Sync {
    #[allow(dead_code)]
    fn kind(&self) -> SourceKind;
    fn id(&self) -> &str;
    #[allow(dead_code)]
    fn display_name(&self) -> &str;
    fn root_path(&self) -> &str;
    fn scan(&self, db: &CacheDb, ffprobe_path: Option<&str>) -> Result<Vec<MediaItem>, AppError>;
}

pub struct UsbDriveMediaSource {
    pub id: String,
    pub display_name: String,
    pub root_path: String,
}

impl MediaSource for UsbDriveMediaSource {
    fn kind(&self) -> SourceKind {
        SourceKind::UsbDrive
    }

    fn id(&self) -> &str {
        &self.id
    }

    fn display_name(&self) -> &str {
        &self.display_name
    }

    fn root_path(&self) -> &str {
        &self.root_path
    }

    fn scan(&self, db: &CacheDb, ffprobe_path: Option<&str>) -> Result<Vec<MediaItem>, AppError> {
        scanner::scan_directory(&self.root_path, &self.id, db, ffprobe_path)
    }
}

pub struct LocalFolderMediaSource {
    pub id: String,
    pub display_name: String,
    pub root_path: String,
}

impl MediaSource for LocalFolderMediaSource {
    fn kind(&self) -> SourceKind {
        SourceKind::LocalFolder
    }

    fn id(&self) -> &str {
        &self.id
    }

    fn display_name(&self) -> &str {
        &self.display_name
    }

    fn root_path(&self) -> &str {
        &self.root_path
    }

    fn scan(&self, db: &CacheDb, ffprobe_path: Option<&str>) -> Result<Vec<MediaItem>, AppError> {
        scanner::scan_directory(&self.root_path, &self.id, db, ffprobe_path)
    }
}

/// Reserved adapter for PlayStation Network Cloud Captures.
pub struct PsnCloudMediaSource {
    pub id: String,
    pub display_name: String,
}

impl MediaSource for PsnCloudMediaSource {
    fn kind(&self) -> SourceKind {
        SourceKind::PsnCloud
    }

    fn id(&self) -> &str {
        &self.id
    }

    fn display_name(&self) -> &str {
        &self.display_name
    }

    fn root_path(&self) -> &str {
        "psn://cloud/captures"
    }

    fn scan(&self, _db: &CacheDb, _ffprobe_path: Option<&str>) -> Result<Vec<MediaItem>, AppError> {
        Err(AppError::NotImplemented(
            "PSN 云端 Captures 数据源已预留接口（PsnCloudMediaSource），请先在设置中配置 NPSSO 凭证并等待下一版本 OAuth2 同步功能。".to_string(),
        ))
    }
}
