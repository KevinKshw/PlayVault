use crate::db::CacheDb;
use crate::ffmpeg;
use crate::models::{AppError, MediaItem, MediaSourceInfo, MediaType, SourceKind};
use chrono::{DateTime, NaiveDateTime, Utc};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use sysinfo::Disks;
use walkdir::WalkDir;

const CHUNK_SIZE: usize = 64 * 1024; // 64KB head + 64KB tail for fast partial hash

pub fn detect_usb_sources() -> Vec<MediaSourceInfo> {
    let disks = Disks::new_with_refreshed_list();
    let mut sources = Vec::new();

    for disk in disks.list() {
        let mount = disk.mount_point().to_path_buf();
        let ps5_create = mount.join("PS5").join("CREATE");
        let has_ps5_structure = ps5_create.is_dir();
        let is_removable = disk.is_removable();

        if !has_ps5_structure && !is_removable {
            continue;
        }

        let mount_str = mount.to_string_lossy().to_string();
        let raw_name = disk.name().to_string_lossy().trim().to_string();
        let display_name = if !raw_name.is_empty() {
            raw_name
        } else if has_ps5_structure {
            format!("PS5 媒体盘 ({})", mount_str.trim_end_matches('\\'))
        } else {
            format!("可移动磁盘 ({})", mount_str.trim_end_matches('\\'))
        };

        let id = format!(
            "usb-{}",
            mount_str
                .to_ascii_lowercase()
                .chars()
                .filter(|c| c.is_ascii_alphanumeric())
                .collect::<String>()
        );

        sources.push(MediaSourceInfo {
            id,
            name: display_name,
            kind: SourceKind::UsbDrive,
            root_path: mount_str,
            has_ps5_structure,
            total_bytes: disk.total_space(),
            available_bytes: disk.available_space(),
            is_removable,
            item_count: None,
        });
    }

    // Sort drives with PS5/CREATE structure first
    sources.sort_by(|a, b| b.has_ps5_structure.cmp(&a.has_ps5_structure));
    sources
}

pub fn resolve_scan_root(root_path: &str) -> (PathBuf, bool) {
    let root = PathBuf::from(root_path);
    let ps5_create = root.join("PS5").join("CREATE");
    if ps5_create.is_dir() {
        return (ps5_create, true);
    }
    let direct_create = root.join("CREATE");
    if direct_create.is_dir()
        && root
            .file_name()
            .map(|n| n.to_string_lossy().eq_ignore_ascii_case("PS5"))
            .unwrap_or(false)
    {
        return (direct_create, true);
    }
    let lower_str = root.to_string_lossy().replace('\\', "/").to_ascii_lowercase();
    let has_ps5 = lower_str.contains("/ps5/create")
        || root.join("Screenshots").is_dir()
        || root.join("Video Clips").is_dir();
    (root, has_ps5)
}

pub fn compute_fast_fingerprint(path: &Path) -> Result<(String, u64), AppError> {
    let mut file = File::open(path)?;
    let size = file.metadata()?.len();
    let mut hasher = Sha256::new();
    hasher.update(size.to_le_bytes());

    let mut head = vec![0u8; CHUNK_SIZE.min(size as usize)];
    let n_head = file.read(&mut head)?;
    hasher.update(&head[..n_head]);

    if size > (CHUNK_SIZE as u64) * 2 {
        file.seek(SeekFrom::End(-(CHUNK_SIZE as i64)))?;
        let mut tail = vec![0u8; CHUNK_SIZE];
        let n_tail = file.read(&mut tail)?;
        hasher.update(&tail[..n_tail]);
    } else if size > n_head as u64 {
        let mut rest = Vec::new();
        file.read_to_end(&mut rest)?;
        hasher.update(&rest);
    }

    let digest = hasher.finalize();
    let hex: String = digest.iter().map(|b| format!("{:02x}", b)).collect();
    Ok((hex, size))
}

fn classify_extension(ext: &str) -> Option<MediaType> {
    match ext {
        "jpg" | "jpeg" | "png" | "webp" => Some(MediaType::Screenshot),
        "webm" | "mp4" | "mkv" | "mov" => Some(MediaType::Video),
        _ => None,
    }
}

/// Extract (game_name, captured_at_iso) from PS5 path layout and filename.
/// Typical PS5 format:
///   PS5/CREATE/Screenshots/God of War Ragnarök/God of War Ragnarök_20250412214530.jpg
///   PS5/CREATE/Video Clips/Astro Bot/Astro Bot_20250410183012.webm
pub fn parse_ps5_metadata_from_path(
    file_path: &Path,
    scan_root: &Path,
    fallback_mtime: Option<std::time::SystemTime>,
) -> (String, String) {
    let stem = file_path
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "Unknown".to_string());

    // Try extracting game name from PS5 folder layout relative to scan root
    let mut game_from_dir: Option<String> = None;
    if let Ok(rel) = file_path.strip_prefix(scan_root) {
        let parts: Vec<String> = rel
            .components()
            .map(|c| c.as_os_str().to_string_lossy().to_string())
            .collect();
        if parts.len() >= 3
            && (parts[0].eq_ignore_ascii_case("Screenshots")
                || parts[0].eq_ignore_ascii_case("Video Clips"))
        {
            game_from_dir = Some(parts[1].clone());
        } else if parts.len() >= 2
            && !parts[0].eq_ignore_ascii_case("Screenshots")
            && !parts[0].eq_ignore_ascii_case("Video Clips")
        {
            game_from_dir = Some(parts[0].clone());
        }
    }

    // Parse `_YYYYMMDDHHMMSS` suffix from PS5 filename
    let mut captured_at: Option<String> = None;
    let mut game_from_name: Option<String> = None;
    if let Some((prefix, suffix)) = stem.rsplit_once('_') {
        let digits: String = suffix.chars().take_while(|c| c.is_ascii_digit()).collect();
        if digits.len() >= 14 {
            if let Ok(dt) = NaiveDateTime::parse_from_str(&digits[..14], "%Y%m%d%H%M%S") {
                captured_at = Some(format!("{}Z", dt.format("%Y-%m-%dT%H:%M:%S")));
                if !prefix.trim().is_empty() {
                    game_from_name = Some(prefix.trim().to_string());
                }
            }
        }
    }

    let game_name = game_from_dir
        .or(game_from_name)
        .or_else(|| {
            file_path
                .parent()
                .and_then(|p| p.file_name())
                .map(|n| n.to_string_lossy().to_string())
                .filter(|n| {
                    !n.eq_ignore_ascii_case("CREATE")
                        && !n.eq_ignore_ascii_case("Screenshots")
                        && !n.eq_ignore_ascii_case("Video Clips")
                })
        })
        .unwrap_or_else(|| "未分类游戏".to_string());

    let captured_iso = captured_at
        .or_else(|| {
            fallback_mtime.map(|st| {
                let dt: DateTime<Utc> = st.into();
                dt.to_rfc3339()
            })
        })
        .unwrap_or_else(|| Utc::now().to_rfc3339());

    (game_name, captured_iso)
}

/// Fast pure-Rust image dimension reader (PNG & JPEG SOF markers) — zero subprocesses.
fn parse_image_dimensions(path: &Path, ext: &str) -> (Option<u32>, Option<u32>) {
    let Ok(mut f) = File::open(path) else {
        return (None, None);
    };
    if ext == "png" {
        let mut buf = [0u8; 24];
        if f.read_exact(&mut buf).is_ok() && &buf[0..8] == b"\x89PNG\r\n\x1a\n" {
            let w = u32::from_be_bytes([buf[16], buf[17], buf[18], buf[19]]);
            let h = u32::from_be_bytes([buf[20], buf[21], buf[22], buf[23]]);
            return (Some(w), Some(h));
        }
    } else if ext == "jpg" || ext == "jpeg" {
        let mut header = vec![0u8; 128 * 1024];
        let Ok(n) = f.read(&mut header) else {
            return (None, None);
        };
        let data = &header[..n];
        if data.len() < 4 || data[0] != 0xFF || data[1] != 0xD8 {
            return (None, None);
        }
        let mut i = 2usize;
        while i + 9 < data.len() {
            if data[i] != 0xFF {
                i += 1;
                continue;
            }
            let marker = data[i + 1];
            if marker == 0xD9 || marker == 0xDA {
                break;
            }
            if marker == 0xC0 || marker == 0xC1 || marker == 0xC2 {
                let h = u16::from_be_bytes([data[i + 5], data[i + 6]]) as u32;
                let w = u16::from_be_bytes([data[i + 7], data[i + 8]]) as u32;
                return (Some(w), Some(h));
            }
            let seg_len = u16::from_be_bytes([data[i + 2], data[i + 3]]) as usize;
            if seg_len < 2 {
                break;
            }
            i += 2 + seg_len;
        }
    }
    (None, None)
}

pub fn scan_directory(
    root_path: &str,
    source_id: &str,
    db: &CacheDb,
    ffprobe_path: Option<&str>,
) -> Result<Vec<MediaItem>, AppError> {
    let input = Path::new(root_path);
    if !input.exists() {
        return Err(AppError::NotFound(format!("目录不存在: {}", root_path)));
    }

    let (scan_root, _has_ps5) = resolve_scan_root(root_path);
    let mut items = Vec::new();
    let mut seen_fingerprints: HashMap<String, String> = HashMap::new();

    for entry in WalkDir::new(&scan_root).into_iter().filter_map(|e| e.ok()) {
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        let Some(ext) = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
        else {
            continue;
        };
        let Some(media_type) = classify_extension(&ext) else {
            continue;
        };
        let file_name = entry.file_name().to_string_lossy().to_string();
        if file_name.starts_with('.') {
            continue;
        }

        let (fingerprint, file_size) = match compute_fast_fingerprint(path) {
            Ok(v) => v,
            Err(_) => continue,
        };
        let mtime = entry.metadata().ok().and_then(|m| m.modified().ok());
        let (game_name, captured_at) = parse_ps5_metadata_from_path(path, &scan_root, mtime);
        let id = uuid::Uuid::new_v4().to_string();

        let (is_duplicate, duplicate_of_id) = if let Some(first_id) = seen_fingerprints.get(&fingerprint)
        {
            (true, Some(first_id.clone()))
        } else {
            seen_fingerprints.insert(fingerprint.clone(), id.clone());
            (false, None)
        };

        let cached = db.get_cached_media(&fingerprint).ok().flatten();
        let export_rec = db.get_export_record(&fingerprint).ok().flatten();
        let trim_draft = db.get_trim_draft(&fingerprint).ok().flatten();
        let file_path_str = path.to_string_lossy().to_string();

        let mut width = cached.as_ref().and_then(|c| c.width);
        let mut height = cached.as_ref().and_then(|c| c.height);
        let mut duration_sec = cached.as_ref().and_then(|c| c.duration_sec);
        let mut fps = cached.as_ref().and_then(|c| c.fps);
        let mut is_hdr = cached.as_ref().map(|c| c.is_hdr).unwrap_or(false);
        let mut codec = cached.as_ref().and_then(|c| c.codec.clone());
        let thumbnail_path = cached
            .as_ref()
            .and_then(|c| c.thumbnail_path.clone())
            .filter(|p| Path::new(p).exists());
        let sprite_sheet_path = cached
            .as_ref()
            .and_then(|c| c.sprite_sheet_path.clone())
            .filter(|p| Path::new(p).exists());

        if width.is_none() || height.is_none() || (media_type == MediaType::Video && duration_sec.is_none())
        {
            match media_type {
                MediaType::Screenshot => {
                    let (w, h) = parse_image_dimensions(path, &ext);
                    width = w.or(width);
                    height = h.or(height);
                    // PS5 HDR screenshots often carry `.jxr` or `HDR` hint in name; keep false by default
                    let _ = db.upsert_media_cache(
                        &fingerprint,
                        &file_path_str,
                        file_size,
                        width,
                        height,
                        None,
                        None,
                        is_hdr,
                        None,
                        thumbnail_path.as_deref(),
                        sprite_sheet_path.as_deref(),
                    );
                }
                MediaType::Video => {
                    if let Some(probe_bin) = ffprobe_path {
                        if let Ok(meta) = ffmpeg::probe_video_sync(probe_bin, &file_path_str) {
                            width = Some(meta.width).filter(|&v| v > 0);
                            height = Some(meta.height).filter(|&v| v > 0);
                            duration_sec = Some(meta.duration_sec).filter(|&v| v > 0.0);
                            fps = Some(meta.fps).filter(|&v| v > 0.0);
                            is_hdr = meta.is_hdr;
                            codec = Some(meta.codec).filter(|v| !v.is_empty());

                            let _ = db.upsert_media_cache(
                                &fingerprint,
                                &file_path_str,
                                file_size,
                                width,
                                height,
                                duration_sec,
                                fps,
                                is_hdr,
                                codec.as_deref(),
                                thumbnail_path.as_deref(),
                                sprite_sheet_path.as_deref(),
                            );
                        }
                    }
                }
            }
        }

        let is_trophy_clip =
            media_type == MediaType::Video && duration_sec.map(|d| d > 0.0 && d <= 15.0).unwrap_or(false);

        let exported_mp4_path = export_rec.as_ref().map(|r| r.output_path.clone());
        let is_exported = exported_mp4_path.is_some();

        items.push(MediaItem {
            id,
            fingerprint,
            source_id: source_id.to_string(),
            file_path: file_path_str,
            file_name,
            extension: ext,
            media_type,
            game_name,
            captured_at,
            file_size,
            width,
            height,
            duration_sec,
            fps,
            is_hdr,
            codec,
            is_trophy_clip,
            is_duplicate,
            duplicate_of_id,
            is_exported,
            exported_mp4_path,
            thumbnail_path,
            sprite_sheet_path,
            trim_start: trim_draft.map(|(s, _)| s),
            trim_end: trim_draft.map(|(_, e)| e),
        });
    }

    // Newest captures first
    items.sort_by(|a, b| b.captured_at.cmp(&a.captured_at));
    Ok(items)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_ps5_filename_and_game() {
        let root = Path::new("/Volumes/USB/PS5/CREATE");
        let file = Path::new(
            "/Volumes/USB/PS5/CREATE/Video Clips/God of War Ragnarök/God of War Ragnarök_20250412214530.webm",
        );
        let (game, captured) = parse_ps5_metadata_from_path(file, root, None);
        assert_eq!(game, "God of War Ragnarök");
        assert_eq!(captured, "2025-04-12T21:45:30Z");

        let flat_file = Path::new("/tmp/media/Astro Bot_20260103102030.jpg");
        let (game2, captured2) = parse_ps5_metadata_from_path(flat_file, Path::new("/tmp/media"), None);
        assert_eq!(game2, "Astro Bot");
        assert_eq!(captured2, "2026-01-03T10:20:30Z");
    }

    #[test]
    fn test_fast_fingerprint() {
        let dir = std::env::temp_dir().join(format!("ps5_fp_test_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("mkdir");
        let f1 = dir.join("a.bin");
        let f2 = dir.join("b.bin");
        let f3 = dir.join("c.bin");

        let payload = vec![42u8; 200_000];
        let mut altered = payload.clone();
        altered[199_990] = 99;

        std::fs::write(&f1, &payload).expect("write f1");
        std::fs::write(&f2, &payload).expect("write f2");
        std::fs::write(&f3, &altered).expect("write f3");

        let (h1, s1) = compute_fast_fingerprint(&f1).expect("fp1");
        let (h2, s2) = compute_fast_fingerprint(&f2).expect("fp2");
        let (h3, _) = compute_fast_fingerprint(&f3).expect("fp3");

        assert_eq!(s1, 200_000);
        assert_eq!(s1, s2);
        assert_eq!(h1, h2);
        assert_ne!(h1, h3);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
