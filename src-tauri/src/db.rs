use crate::models::{AppError, CacheStats};
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone)]
pub struct CachedMediaRow {
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub duration_sec: Option<f64>,
    pub fps: Option<f32>,
    pub is_hdr: bool,
    pub codec: Option<String>,
    pub thumbnail_path: Option<String>,
    pub sprite_sheet_path: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ExportRecordRow {
    pub output_path: String,
    #[allow(dead_code)]
    pub preset: String,
    #[allow(dead_code)]
    pub verified: bool,
}

pub struct CacheDb {
    conn: Connection,
    db_path: PathBuf,
}

impl CacheDb {
    pub fn open<P: AsRef<Path>>(path: P) -> Result<Self, AppError> {
        let db_path = path.as_ref().to_path_buf();
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(&db_path)?;
        let db = Self { conn, db_path };
        db.init_schema()?;
        Ok(db)
    }

    fn init_schema(&self) -> Result<(), AppError> {
        self.conn.execute_batch(
            r#"
            CREATE TABLE IF NOT EXISTS media_cache (
                fingerprint TEXT PRIMARY KEY,
                file_path TEXT NOT NULL,
                file_size INTEGER NOT NULL,
                width INTEGER,
                height INTEGER,
                duration_sec REAL,
                fps REAL,
                is_hdr INTEGER NOT NULL DEFAULT 0,
                codec TEXT,
                thumbnail_path TEXT,
                sprite_sheet_path TEXT,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS export_history (
                fingerprint TEXT PRIMARY KEY,
                output_path TEXT NOT NULL,
                preset TEXT NOT NULL,
                verified INTEGER NOT NULL DEFAULT 0,
                exported_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS app_kv (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS trim_drafts (
                fingerprint TEXT PRIMARY KEY,
                trim_start REAL NOT NULL,
                trim_end REAL NOT NULL,
                updated_at TEXT NOT NULL
            );
            "#,
        )?;
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    pub fn upsert_media_cache(
        &self,
        fingerprint: &str,
        file_path: &str,
        file_size: u64,
        width: Option<u32>,
        height: Option<u32>,
        duration_sec: Option<f64>,
        fps: Option<f32>,
        is_hdr: bool,
        codec: Option<&str>,
        thumbnail_path: Option<&str>,
        sprite_sheet_path: Option<&str>,
    ) -> Result<(), AppError> {
        let now = Utc::now().to_rfc3339();
        self.conn.execute(
            r#"
            INSERT INTO media_cache (
                fingerprint, file_path, file_size, width, height, duration_sec,
                fps, is_hdr, codec, thumbnail_path, sprite_sheet_path, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
            ON CONFLICT(fingerprint) DO UPDATE SET
                file_path = excluded.file_path,
                file_size = excluded.file_size,
                width = COALESCE(excluded.width, media_cache.width),
                height = COALESCE(excluded.height, media_cache.height),
                duration_sec = COALESCE(excluded.duration_sec, media_cache.duration_sec),
                fps = COALESCE(excluded.fps, media_cache.fps),
                is_hdr = MAX(excluded.is_hdr, media_cache.is_hdr),
                codec = COALESCE(excluded.codec, media_cache.codec),
                thumbnail_path = COALESCE(excluded.thumbnail_path, media_cache.thumbnail_path),
                sprite_sheet_path = COALESCE(excluded.sprite_sheet_path, media_cache.sprite_sheet_path),
                updated_at = excluded.updated_at
            "#,
            params![
                fingerprint,
                file_path,
                file_size as i64,
                width.map(|v| v as i64),
                height.map(|v| v as i64),
                duration_sec,
                fps.map(|v| v as f64),
                if is_hdr { 1i64 } else { 0i64 },
                codec,
                thumbnail_path,
                sprite_sheet_path,
                now,
            ],
        )?;
        Ok(())
    }

    pub fn update_preview_paths(
        &self,
        fingerprint: &str,
        thumbnail_path: Option<&str>,
        sprite_sheet_path: Option<&str>,
    ) -> Result<(), AppError> {
        let now = Utc::now().to_rfc3339();
        self.conn.execute(
            r#"
            UPDATE media_cache
            SET thumbnail_path = COALESCE(?2, thumbnail_path),
                sprite_sheet_path = COALESCE(?3, sprite_sheet_path),
                updated_at = ?4
            WHERE fingerprint = ?1
            "#,
            params![fingerprint, thumbnail_path, sprite_sheet_path, now],
        )?;
        Ok(())
    }

    pub fn get_cached_media(&self, fingerprint: &str) -> Result<Option<CachedMediaRow>, AppError> {
        let row = self
            .conn
            .query_row(
                r#"
                SELECT width, height, duration_sec, fps, is_hdr, codec, thumbnail_path, sprite_sheet_path
                FROM media_cache
                WHERE fingerprint = ?1
                "#,
                params![fingerprint],
                |r| {
                    Ok(CachedMediaRow {
                        width: r.get::<_, Option<i64>>(0)?.map(|v| v as u32),
                        height: r.get::<_, Option<i64>>(1)?.map(|v| v as u32),
                        duration_sec: r.get(2)?,
                        fps: r.get::<_, Option<f64>>(3)?.map(|v| v as f32),
                        is_hdr: r.get::<_, i64>(4)? != 0,
                        codec: r.get(5)?,
                        thumbnail_path: r.get(6)?,
                        sprite_sheet_path: r.get(7)?,
                    })
                },
            )
            .optional()?;
        Ok(row)
    }

    pub fn record_export(
        &self,
        fingerprint: &str,
        output_path: &str,
        preset: &str,
        verified: bool,
    ) -> Result<(), AppError> {
        let now = Utc::now().to_rfc3339();
        self.conn.execute(
            r#"
            INSERT INTO export_history (fingerprint, output_path, preset, verified, exported_at)
            VALUES (?1, ?2, ?3, ?4, ?5)
            ON CONFLICT(fingerprint) DO UPDATE SET
                output_path = excluded.output_path,
                preset = excluded.preset,
                verified = excluded.verified,
                exported_at = excluded.exported_at
            "#,
            params![
                fingerprint,
                output_path,
                preset,
                if verified { 1i64 } else { 0i64 },
                now,
            ],
        )?;
        Ok(())
    }

    pub fn get_export_record(&self, fingerprint: &str) -> Result<Option<ExportRecordRow>, AppError> {
        let row = self
            .conn
            .query_row(
                r#"
                SELECT output_path, preset, verified
                FROM export_history
                WHERE fingerprint = ?1
                "#,
                params![fingerprint],
                |r| {
                    Ok(ExportRecordRow {
                        output_path: r.get(0)?,
                        preset: r.get(1)?,
                        verified: r.get::<_, i64>(2)? != 0,
                    })
                },
            )
            .optional()?;
        Ok(row)
    }

    pub fn get_stats(&self) -> Result<CacheStats, AppError> {
        let cached_media_count: i64 =
            self.conn
                .query_row("SELECT COUNT(*) FROM media_cache", [], |r| r.get(0))?;
        let exported_count: i64 =
            self.conn
                .query_row("SELECT COUNT(*) FROM export_history", [], |r| r.get(0))?;
        let thumbnail_count: i64 = self.conn.query_row(
            "SELECT COUNT(*) FROM media_cache WHERE thumbnail_path IS NOT NULL",
            [],
            |r| r.get(0),
        )?;
        Ok(CacheStats {
            cached_media_count: cached_media_count as u64,
            exported_count: exported_count as u64,
            thumbnail_count: thumbnail_count as u64,
            db_path: self.db_path.to_string_lossy().to_string(),
        })
    }

    pub fn clear_cache(&self) -> Result<(), AppError> {
        self.conn.execute_batch(
            r#"
            DELETE FROM media_cache;
            DELETE FROM export_history;
            "#,
        )?;
        Ok(())
    }

    pub fn get_kv(&self, key: &str) -> Result<Option<String>, AppError> {
        let value = self
            .conn
            .query_row(
                "SELECT value FROM app_kv WHERE key = ?1",
                params![key],
                |r| r.get(0),
            )
            .optional()?;
        Ok(value)
    }

    pub fn set_kv(&self, key: &str, value: &str) -> Result<(), AppError> {
        let now = Utc::now().to_rfc3339();
        self.conn.execute(
            r#"
            INSERT INTO app_kv (key, value, updated_at)
            VALUES (?1, ?2, ?3)
            ON CONFLICT(key) DO UPDATE SET
                value = excluded.value,
                updated_at = excluded.updated_at
            "#,
            params![key, value, now],
        )?;
        Ok(())
    }

    pub fn delete_kv(&self, key: &str) -> Result<(), AppError> {
        self.conn
            .execute("DELETE FROM app_kv WHERE key = ?1", params![key])?;
        Ok(())
    }

    pub fn get_trim_draft(&self, fingerprint: &str) -> Result<Option<(f64, f64)>, AppError> {
        let row = self
            .conn
            .query_row(
                "SELECT trim_start, trim_end FROM trim_drafts WHERE fingerprint = ?1",
                params![fingerprint],
                |r| Ok((r.get::<_, f64>(0)?, r.get::<_, f64>(1)?)),
            )
            .optional()?;
        Ok(row)
    }

    pub fn set_trim_draft(
        &self,
        fingerprint: &str,
        trim_start: f64,
        trim_end: f64,
    ) -> Result<(), AppError> {
        let now = Utc::now().to_rfc3339();
        self.conn.execute(
            r#"
            INSERT INTO trim_drafts (fingerprint, trim_start, trim_end, updated_at)
            VALUES (?1, ?2, ?3, ?4)
            ON CONFLICT(fingerprint) DO UPDATE SET
                trim_start = excluded.trim_start,
                trim_end = excluded.trim_end,
                updated_at = excluded.updated_at
            "#,
            params![fingerprint, trim_start, trim_end, now],
        )?;
        Ok(())
    }

    pub fn delete_trim_draft(&self, fingerprint: &str) -> Result<(), AppError> {
        self.conn
            .execute("DELETE FROM trim_drafts WHERE fingerprint = ?1", params![fingerprint])?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_db_dedup_and_export_history() {
        let temp_dir = std::env::temp_dir().join(format!("ps5_media_test_{}", uuid::Uuid::new_v4()));
        let db_path = temp_dir.join("cache.sqlite");
        let db = CacheDb::open(&db_path).expect("open db");

        db.upsert_media_cache(
            "fp-abc-123",
            "/PS5/CREATE/Video Clips/Test/clip.webm",
            1024 * 1024,
            Some(3840),
            Some(2160),
            Some(12.5),
            Some(60.0),
            true,
            Some("vp9"),
            Some("/cache/thumb.jpg"),
            Some("/cache/sprite.jpg"),
        )
        .expect("upsert media cache");

        let cached = db
            .get_cached_media("fp-abc-123")
            .expect("query cache")
            .expect("row exists");
        assert_eq!(cached.width, Some(3840));
        assert_eq!(cached.height, Some(2160));
        assert!(cached.is_hdr);
        assert_eq!(cached.codec.as_deref(), Some("vp9"));
        assert_eq!(cached.thumbnail_path.as_deref(), Some("/cache/thumb.jpg"));

        db.record_export("fp-abc-123", "/Exports/clip.mp4", "sdrCompatible", true)
            .expect("record export");
        let exported = db
            .get_export_record("fp-abc-123")
            .expect("query export")
            .expect("export exists");
        assert_eq!(exported.output_path, "/Exports/clip.mp4");
        assert!(exported.verified);

        let stats = db.get_stats().expect("stats");
        assert_eq!(stats.cached_media_count, 1);
        assert_eq!(stats.exported_count, 1);
        assert_eq!(stats.thumbnail_count, 1);

        db.clear_cache().expect("clear cache");
        let after = db.get_stats().expect("stats after clear");
        assert_eq!(after.cached_media_count, 0);
        assert_eq!(after.exported_count, 0);

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_db_kv_helpers() {
        let temp_dir = std::env::temp_dir().join(format!("playvault_kv_test_{}", uuid::Uuid::new_v4()));
        let db_path = temp_dir.join("cache.sqlite");
        let db = CacheDb::open(&db_path).expect("open db");

        assert_eq!(db.get_kv("pending_ffmpeg_verify").expect("get missing"), None);

        db.set_kv("pending_ffmpeg_verify", "true").expect("set kv");
        assert_eq!(
            db.get_kv("pending_ffmpeg_verify").expect("get kv").as_deref(),
            Some("true")
        );

        db.set_kv("pending_ffmpeg_verify", "false").expect("overwrite kv");
        assert_eq!(
            db.get_kv("pending_ffmpeg_verify").expect("get overwritten").as_deref(),
            Some("false")
        );

        db.delete_kv("pending_ffmpeg_verify").expect("delete kv");
        assert_eq!(db.get_kv("pending_ffmpeg_verify").expect("get deleted"), None);

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_db_trim_drafts() {
        let temp_dir =
            std::env::temp_dir().join(format!("playvault_trim_test_{}", uuid::Uuid::new_v4()));
        let db_path = temp_dir.join("cache.sqlite");
        let db = CacheDb::open(&db_path).expect("open db");

        assert_eq!(db.get_trim_draft("fp-1").expect("get empty"), None);

        db.set_trim_draft("fp-1", 4.5, 19.25).expect("set draft");
        assert_eq!(
            db.get_trim_draft("fp-1").expect("get draft"),
            Some((4.5, 19.25))
        );

        db.set_trim_draft("fp-1", 8.0, 24.5).expect("update draft");
        assert_eq!(
            db.get_trim_draft("fp-1").expect("get updated"),
            Some((8.0, 24.5))
        );

        db.delete_trim_draft("fp-1").expect("delete draft");
        assert_eq!(db.get_trim_draft("fp-1").expect("get deleted"), None);

        let _ = std::fs::remove_dir_all(&temp_dir);
    }
}
