use crate::db::CacheDb;
use crate::models::{
    AppError, ExportItemInput, ExportPreset, FfmpegStatus, FfmpegVerifyResult, HardwareEncoder,
    PreviewAssets, TranscodeProgressEvent, VideoMetadata,
};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, BufReader};

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

fn new_std_command(program: &str) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

pub(crate) fn new_tokio_command(program: &str) -> tokio::process::Command {
    let mut cmd = tokio::process::Command::new(program);
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

fn binary_file_name(name: &str) -> String {
    if cfg!(target_os = "windows") {
        format!("{}.exe", name)
    } else {
        name.to_string()
    }
}

fn resolve_binary(
    name: &str,
    custom_ffmpeg_path: Option<&str>,
    managed_bin_dir: Option<&Path>,
) -> Option<String> {
    let exe_name = binary_file_name(name);

    // 1. Explicit non-empty custom FFmpeg path
    if let Some(custom) = custom_ffmpeg_path {
        let trimmed = custom.trim();
        if !trimmed.is_empty() {
            let p = Path::new(trimmed);
            if p.exists() && p.is_file() {
                if name == "ffmpeg" {
                    return Some(p.to_string_lossy().to_string());
                }
                if name == "ffprobe" {
                    if let Some(parent) = p.parent() {
                        let candidate = parent.join(&exe_name);
                        if candidate.exists() && candidate.is_file() {
                            return Some(candidate.to_string_lossy().to_string());
                        }
                    }
                }
            }
        }
    }

    // 2. Managed app_data_dir/bin/ directory (prioritized over system PATH)
    if let Some(bin_dir) = managed_bin_dir {
        let candidate = bin_dir.join(&exe_name);
        if candidate.exists() && candidate.is_file() {
            return Some(candidate.to_string_lossy().to_string());
        }
    }

    // 3. System PATH
    if let Ok(output) = new_std_command(name).arg("-version").output() {
        if output.status.success() {
            return Some(name.to_string());
        }
    }

    // 4. macOS Homebrew fallback paths
    #[cfg(target_os = "macos")]
    {
        for prefix in ["/opt/homebrew/bin", "/usr/local/bin"] {
            let candidate = Path::new(prefix).join(name);
            if candidate.exists() && candidate.is_file() {
                return Some(candidate.to_string_lossy().to_string());
            }
        }
    }

    None
}

fn probe_version_line(bin: &str) -> Result<String, String> {
    let output = new_std_command(bin)
        .arg("-version")
        .output()
        .map_err(|e| {
            if e.kind() == std::io::ErrorKind::PermissionDenied {
                format!("权限不足，无法执行 {}", bin)
            } else if e.kind() == std::io::ErrorKind::NotFound {
                format!("路径失效或找不到文件: {}", bin)
            } else {
                format!("执行失败 ({}): {}", bin, e)
            }
        })?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let snippet = stderr.lines().find(|l| !l.trim().is_empty()).unwrap_or("");
        return Err(if snippet.is_empty() {
            format!("进程异常退出 (code {:?})", output.status.code())
        } else {
            format!("进程异常退出: {}", snippet.trim())
        });
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    stdout
        .lines()
        .next()
        .map(|l| l.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "未返回有效的版本信息".to_string())
}

pub fn check_ffmpeg_status(
    custom_path: Option<String>,
    managed_bin_dir: Option<&Path>,
) -> FfmpegStatus {
    let ffmpeg_path = resolve_binary("ffmpeg", custom_path.as_deref(), managed_bin_dir);
    let ffprobe_path = resolve_binary("ffprobe", custom_path.as_deref(), managed_bin_dir);

    let version = ffmpeg_path.as_ref().and_then(|bin| probe_version_line(bin).ok());

    let available = ffmpeg_path.is_some() && ffprobe_path.is_some();

    let (download_url, install_hint) = if cfg!(target_os = "windows") {
        (
            "https://www.gyan.dev/ffmpeg/builds/".to_string(),
            "推荐点击「一键下载并配置」或执行 `winget install Gyan.FFmpeg`".to_string(),
        )
    } else if cfg!(target_os = "macos") {
        (
            "https://evermeet.cx/ffmpeg/".to_string(),
            "推荐点击「一键下载并配置」或执行 `brew install ffmpeg`".to_string(),
        )
    } else {
        (
            "https://ffmpeg.org/download.html".to_string(),
            "请使用系统包管理器安装 ffmpeg（例如 `sudo apt install ffmpeg`）".to_string(),
        )
    };

    FfmpegStatus {
        available,
        ffmpeg_path,
        ffprobe_path,
        version,
        download_url,
        install_hint,
    }
}

pub fn verify_ffmpeg_installation(
    custom_path: Option<String>,
    managed_bin_dir: Option<&Path>,
) -> FfmpegVerifyResult {
    let ffmpeg_path = resolve_binary("ffmpeg", custom_path.as_deref(), managed_bin_dir);
    let ffprobe_path = resolve_binary("ffprobe", custom_path.as_deref(), managed_bin_dir);

    let mut errors: Vec<String> = Vec::new();
    let ffmpeg_version = match ffmpeg_path.as_deref() {
        Some(bin) => match probe_version_line(bin) {
            Ok(v) => Some(v),
            Err(e) => {
                errors.push(format!("FFmpeg 校验失败：{}", e));
                None
            }
        },
        None => {
            errors.push("未找到有效的 ffmpeg 可执行文件（路径可能已失效）".to_string());
            None
        }
    };

    let ffprobe_version = match ffprobe_path.as_deref() {
        Some(bin) => match probe_version_line(bin) {
            Ok(v) => Some(v),
            Err(e) => {
                errors.push(format!("FFprobe 校验失败：{}", e));
                None
            }
        },
        None => {
            errors.push("缺少 ffprobe 可执行文件，无法执行导出后自动校验".to_string());
            None
        }
    };

    let success = ffmpeg_version.is_some() && ffprobe_version.is_some();
    let encoders = if success {
        probe_hardware_encoders(ffmpeg_path.as_deref())
    } else {
        Vec::new()
    };

    FfmpegVerifyResult {
        success,
        ffmpeg_version,
        ffprobe_version,
        ffmpeg_path,
        ffprobe_path,
        encoders,
        error_summary: if errors.is_empty() {
            None
        } else {
            Some(errors.join("；"))
        },
    }
}

pub fn probe_hardware_encoders(ffmpeg_path: Option<&str>) -> Vec<HardwareEncoder> {
    let stdout = ffmpeg_path
        .and_then(|bin| {
            new_std_command(bin)
                .args(["-hide_banner", "-encoders"])
                .output()
                .ok()
        })
        .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
        .unwrap_or_default();

    let has = |name: &str| stdout.contains(name);

    let candidates = vec![
        ("hevc_nvenc", "NVIDIA NVENC (HEVC)", "hevc", "NVIDIA", true),
        ("h264_nvenc", "NVIDIA NVENC (H.264)", "h264", "NVIDIA", false),
        ("hevc_videotoolbox", "Apple VideoToolbox (HEVC)", "hevc", "Apple", true),
        ("h264_videotoolbox", "Apple VideoToolbox (H.264)", "h264", "Apple", false),
        ("hevc_qsv", "Intel Quick Sync (HEVC)", "hevc", "Intel", true),
        ("h264_qsv", "Intel Quick Sync (H.264)", "h264", "Intel", false),
        ("hevc_amf", "AMD AMF (HEVC)", "hevc", "AMD", true),
        ("h264_amf", "AMD AMF (H.264)", "h264", "AMD", false),
        ("hevc_vaapi", "VAAPI (HEVC)", "hevc", "Linux", true),
        ("libx265", "x265 软件编码 (HEVC)", "hevc", "CPU", true),
        ("libx264", "x264 软件编码 (H.264)", "h264", "CPU", false),
    ];

    let mut result = Vec::new();
    let mut picked_recommended = false;

    for (id, name, codec, vendor, supports_hdr) in candidates {
        let available = if stdout.is_empty() {
            id == "libx264" || id == "libx265"
        } else {
            has(id)
        };
        if !available {
            continue;
        }
        let recommended = if !picked_recommended && vendor != "CPU" && supports_hdr {
            picked_recommended = true;
            true
        } else {
            false
        };
        result.push(HardwareEncoder {
            id: id.to_string(),
            name: name.to_string(),
            codec: codec.to_string(),
            vendor: vendor.to_string(),
            supports_hdr,
            recommended,
            available,
        });
    }

    if !picked_recommended {
        if let Some(first_cpu) = result.iter_mut().find(|e| e.id == "libx264") {
            first_cpu.recommended = true;
        }
    }

    result
}

fn parse_fps(rate: &str) -> f32 {
    if let Some((n, d)) = rate.split_once('/') {
        let num: f32 = n.parse().unwrap_or(0.0);
        let den: f32 = d.parse().unwrap_or(1.0);
        if den > 0.0 {
            return (num / den * 100.0).round() / 100.0;
        }
    }
    rate.parse().unwrap_or(0.0)
}

pub fn probe_video_sync(ffprobe_path: &str, file_path: &str) -> Result<VideoMetadata, AppError> {
    let output = new_std_command(ffprobe_path)
        .args([
            "-v",
            "quiet",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            file_path,
        ])
        .output()
        .map_err(|e| AppError::Ffmpeg(format!("执行 ffprobe 失败: {}", e)))?;

    if !output.status.success() {
        return Err(AppError::Ffmpeg("ffprobe 返回非零状态".to_string()));
    }

    let json: Value = serde_json::from_slice(&output.stdout)?;
    let mut meta = VideoMetadata::default();

    if let Some(format) = json.get("format") {
        meta.duration_sec = format
            .get("duration")
            .and_then(|v| v.as_str())
            .and_then(|s| s.parse::<f64>().ok())
            .unwrap_or(0.0);
        meta.bitrate = format
            .get("bit_rate")
            .and_then(|v| v.as_str())
            .and_then(|s| s.parse::<u64>().ok());
    }

    if let Some(streams) = json.get("streams").and_then(|s| s.as_array()) {
        if let Some(vs) = streams
            .iter()
            .find(|s| s.get("codec_type").and_then(|v| v.as_str()) == Some("video"))
        {
            meta.width = vs.get("width").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
            meta.height = vs.get("height").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
            meta.codec = vs
                .get("codec_name")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            meta.codec_tag_string = vs
                .get("codec_tag_string")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            meta.profile = vs
                .get("profile")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            meta.pix_fmt = vs
                .get("pix_fmt")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            let fps_str = vs
                .get("avg_frame_rate")
                .and_then(|v| v.as_str())
                .filter(|s| *s != "0/0")
                .or_else(|| vs.get("r_frame_rate").and_then(|v| v.as_str()))
                .unwrap_or("0/1");
            meta.fps = parse_fps(fps_str);
            meta.color_transfer = vs
                .get("color_transfer")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            meta.color_primaries = vs
                .get("color_primaries")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            let primaries = meta.color_primaries.as_deref().unwrap_or("");
            meta.is_hdr = matches!(
                meta.color_transfer.as_deref(),
                Some("smpte2084") | Some("arib-std-b67")
            ) || primaries.eq_ignore_ascii_case("bt2020");
        }
    }

    Ok(meta)
}

pub fn generate_thumbnail_and_sprite(
    ffmpeg_path: &str,
    video_path: &str,
    duration_sec: f64,
    cache_dir: &Path,
    fingerprint: &str,
) -> Result<PreviewAssets, AppError> {
    let thumbs_dir = cache_dir.join("thumbnails");
    let sprites_dir = cache_dir.join("sprites");
    std::fs::create_dir_all(&thumbs_dir)?;
    std::fs::create_dir_all(&sprites_dir)?;

    let short_fp = &fingerprint[..fingerprint.len().min(20)];
    let thumb_path = thumbs_dir.join(format!("{}.jpg", short_fp));
    let sprite_path = sprites_dir.join(format!("{}.jpg", short_fp));

    let seek_sec = (duration_sec * 0.15).clamp(0.0, 5.0);
    if !thumb_path.exists() {
        let _ = new_std_command(ffmpeg_path)
            .args([
                "-y",
                "-ss",
                &format!("{:.2}", seek_sec),
                "-i",
                video_path,
                "-frames:v",
                "1",
                "-vf",
                "scale=640:-1",
                "-q:v",
                "4",
                &thumb_path.to_string_lossy(),
            ])
            .output();
    }

    if !sprite_path.exists() && duration_sec > 0.5 {
        let fps_val = 10.0 / duration_sec.max(1.0);
        let _ = new_std_command(ffmpeg_path)
            .args([
                "-y",
                "-i",
                video_path,
                "-vf",
                &format!("fps={:.4},scale=320:180:force_original_aspect_ratio=increase,crop=320:180,tile=10x1", fps_val),
                "-frames:v",
                "1",
                "-q:v",
                "5",
                &sprite_path.to_string_lossy(),
            ])
            .output();
    }

    Ok(PreviewAssets {
        thumbnail_path: thumb_path.exists().then(|| thumb_path.to_string_lossy().to_string()),
        sprite_sheet_path: sprite_path.exists().then(|| sprite_path.to_string_lossy().to_string()),
    })
}

fn sanitize_filename(name: &str) -> String {
    name.chars()
        .map(|c| match c {
            '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            _ => c,
        })
        .collect::<String>()
        .trim()
        .to_string()
}

pub(crate) fn format_output_path_with_ext(
    output_dir: &str,
    template: &str,
    item: &ExportItemInput,
    index: usize,
    ext: &str,
) -> PathBuf {
    let orig_stem = Path::new(&item.file_name)
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "clip".to_string());

    let date_part = item
        .captured_at
        .get(0..10)
        .unwrap_or("2025-01-01")
        .replace('-', "");
    let time_part = item
        .captured_at
        .get(11..19)
        .unwrap_or("00:00:00")
        .replace(':', "");
    let res_part = match (item.width, item.height) {
        (Some(w), Some(h)) if w >= 3840 || h >= 2160 => "4K",
        (Some(w), Some(h)) if w >= 1920 || h >= 1080 => "1080p",
        _ => "HD",
    };

    let resolved = template
        .replace("{game}", &sanitize_filename(&item.game_name))
        .replace("{date}", &date_part)
        .replace("{time}", &time_part)
        .replace("{index}", &format!("{:03}", index + 1))
        .replace("{orig}", &sanitize_filename(&orig_stem))
        .replace("{res}", res_part);

    let safe = sanitize_filename(&resolved);
    let final_stem = if safe.is_empty() {
        format!("ps5_export_{:03}", index + 1)
    } else {
        safe
    };
    let clean_ext = ext.trim().trim_start_matches('.');
    let final_ext = if clean_ext.is_empty() { "mp4" } else { clean_ext };

    Path::new(output_dir).join(format!("{}.{}", final_stem, final_ext))
}

pub fn normalize_trim_range(
    trim_start: Option<f64>,
    trim_end: Option<f64>,
    total_duration: Option<f64>,
) -> Option<(f64, f64)> {
    if trim_start.is_none() && trim_end.is_none() {
        return None;
    }
    let start = trim_start.unwrap_or(0.0).max(0.0);
    let end = trim_end.or(total_duration)?;
    if !start.is_finite() || !end.is_finite() || end <= start + 0.05 {
        return None;
    }
    if start <= 0.05
        && total_duration
            .map(|d| (d - end).abs() <= 0.05)
            .unwrap_or(false)
    {
        return None;
    }
    Some((start, end))
}

pub fn format_output_path(
    output_dir: &str,
    template: &str,
    item: &ExportItemInput,
    index: usize,
) -> PathBuf {
    let base = format_output_path_with_ext(output_dir, template, item, index, "mp4");
    if normalize_trim_range(item.trim_start, item.trim_end, item.duration_sec).is_some() {
        let stem = base
            .file_stem()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_else(|| format!("ps5_export_{:03}", index + 1));
        if !stem.ends_with("_trim") {
            return Path::new(output_dir).join(format!("{}_trim.mp4", stem));
        }
    }
    base
}

fn is_hevc_encoder(encoder_id: &str) -> bool {
    let lower = encoder_id.to_ascii_lowercase();
    lower.contains("hevc") || lower.contains("265")
}

pub fn resolve_effective_encoder(preset: ExportPreset, encoder_id: &str) -> String {
    if matches!(preset, ExportPreset::HdrMaster) && !is_hevc_encoder(encoder_id) {
        return match encoder_id {
            "h264_nvenc" => "hevc_nvenc".to_string(),
            "h264_videotoolbox" => "hevc_videotoolbox".to_string(),
            "h264_qsv" => "hevc_qsv".to_string(),
            "h264_amf" => "hevc_amf".to_string(),
            "h264_vaapi" => "hevc_vaapi".to_string(),
            "libx264" => "libx265".to_string(),
            _ => "libx265".to_string(),
        };
    }
    encoder_id.to_string()
}

pub fn build_transcode_args(
    input_path: &str,
    output_path: &str,
    preset: ExportPreset,
    encoder_id: &str,
    is_hdr: bool,
    trim_start: Option<f64>,
    trim_end: Option<f64>,
) -> Vec<String> {
    let effective_encoder = resolve_effective_encoder(preset, encoder_id);
    let mut args: Vec<String> = vec!["-y".into()];

    let start_sec = trim_start.filter(|s| s.is_finite() && *s > 0.0);
    if let Some(s) = start_sec {
        args.push("-ss".into());
        args.push(format!("{:.3}", s));
    }

    args.push("-i".into());
    args.push(input_path.into());

    if let Some(e) = trim_end.filter(|e| e.is_finite()) {
        let s = start_sec.unwrap_or(0.0);
        if e > s + 0.05 {
            args.push("-t".into());
            args.push(format!("{:.3}", e - s));
        }
    }

    args.extend(
        [
            "-map",
            "0:v:0",
            "-map",
            "0:a:0?",
            "-progress",
            "pipe:1",
            "-nostats",
        ]
        .map(Into::into),
    );

    let mut vf_parts: Vec<String> = Vec::new();
    if is_hdr && !matches!(preset, ExportPreset::HdrMaster) {
        // Explicit HDR10 input & BT.709 output colorspace metadata avoids zimg code 3074 errors
        // (especially after -ss keyframe seeking on VP9 10-bit WebM clips).
        vf_parts.push(
            "zscale=pin=bt2020:min=bt2020nc:tin=smpte2084:rin=tv:p=bt709:t=linear:npl=100,format=gbrpf32le,tonemap=tonemap=hable:desat=0,zscale=p=bt709:t=bt709:m=bt709:r=tv,format=yuv420p"
                .into(),
        );
    }
    if matches!(preset, ExportPreset::FastShare1080p) {
        vf_parts.push("scale=-2:1080".into());
    }
    if !vf_parts.is_empty() {
        args.push("-vf".into());
        args.push(vf_parts.join(","));
    }

    args.push("-c:v".into());
    args.push(effective_encoder.clone());

    match preset {
        ExportPreset::HdrMaster => {
            if effective_encoder == "hevc_nvenc" {
                args.extend(
                    ["-profile:v", "main10", "-pix_fmt", "p010le", "-preset", "p5", "-cq", "19"]
                        .map(Into::into),
                );
            } else if effective_encoder == "hevc_videotoolbox" {
                args.extend(
                    ["-profile:v", "main10", "-pix_fmt", "p010le", "-b:v", "45M"]
                        .map(Into::into),
                );
            } else if effective_encoder == "hevc_qsv" {
                args.extend(
                    ["-profile:v", "main10", "-pix_fmt", "p010le", "-global_quality", "19"]
                        .map(Into::into),
                );
            } else if effective_encoder == "hevc_amf" {
                args.extend(
                    [
                        "-profile:v", "main10",
                        "-pix_fmt", "p010le",
                        "-rc", "cqp",
                        "-qp_i", "19",
                        "-qp_p", "19",
                    ]
                    .map(Into::into),
                );
            } else if effective_encoder == "libx265" {
                args.extend(
                    [
                        "-profile:v", "main10",
                        "-pix_fmt", "yuv420p10le",
                        "-crf", "18",
                        "-preset", "medium",
                    ]
                    .map(Into::into),
                );
                if is_hdr {
                    args.extend(
                        [
                            "-x265-params",
                            "hdr-opt=1:repeat-headers=1:colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc:range=limited",
                        ]
                        .map(Into::into),
                    );
                }
            } else {
                args.extend(
                    ["-profile:v", "main10", "-pix_fmt", "p010le", "-b:v", "45M"]
                        .map(Into::into),
                );
            }
            if is_hdr {
                args.extend(
                    [
                        "-color_primaries", "bt2020",
                        "-color_trc", "smpte2084",
                        "-colorspace", "bt2020nc",
                        "-color_range", "tv",
                    ]
                    .map(Into::into),
                );
            }
        }
        ExportPreset::SdrCompatible => {
            if effective_encoder.contains("nvenc") {
                args.extend(["-preset", "p4", "-cq", "21"].map(Into::into));
            } else if effective_encoder.contains("x264") || effective_encoder.contains("x265") {
                args.extend(["-crf", "20", "-preset", "fast"].map(Into::into));
            } else {
                args.extend(["-b:v", "28M"].map(Into::into));
            }
            args.extend(["-pix_fmt", "yuv420p"].map(Into::into));
            if is_hdr {
                args.extend(
                    [
                        "-color_primaries", "bt709",
                        "-color_trc", "bt709",
                        "-colorspace", "bt709",
                        "-color_range", "tv",
                    ]
                    .map(Into::into),
                );
            }
        }
        ExportPreset::FastShare1080p => {
            if effective_encoder.contains("nvenc") {
                args.extend(["-preset", "p3", "-cq", "25"].map(Into::into));
            } else if effective_encoder.contains("x264") || effective_encoder.contains("x265") {
                args.extend(["-crf", "24", "-preset", "veryfast"].map(Into::into));
            } else {
                args.extend(["-b:v", "10M"].map(Into::into));
            }
            args.extend(["-pix_fmt", "yuv420p"].map(Into::into));
            if is_hdr {
                args.extend(
                    [
                        "-color_primaries", "bt709",
                        "-color_trc", "bt709",
                        "-colorspace", "bt709",
                        "-color_range", "tv",
                    ]
                    .map(Into::into),
                );
            }
        }
    }

    if is_hevc_encoder(&effective_encoder) {
        args.extend(["-tag:v", "hvc1"].map(Into::into));
    }

    args.extend(
        [
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            "-movflags",
            "+faststart",
            output_path,
        ]
        .map(Into::into),
    );
    args
}

pub fn verify_transcoded_metadata(
    meta: &VideoMetadata,
    source: &ExportItemInput,
    preset: ExportPreset,
    effective_encoder: &str,
) -> Result<(), String> {
    if meta.width == 0 || meta.height == 0 || meta.duration_sec <= 0.0 {
        return Err(format!(
            "输出文件视频流缺失或无效（分辨率 {}x{}，时长 {:.2}s）",
            meta.width, meta.height, meta.duration_sec
        ));
    }
    if meta.fps <= 0.0 {
        return Err("输出文件视频帧率异常（0 fps）".to_string());
    }

    if is_hevc_encoder(effective_encoder) || matches!(preset, ExportPreset::HdrMaster) {
        if !meta.codec.eq_ignore_ascii_case("hevc") {
            return Err(format!(
                "编码格式不符：期望 hevc，实际为 {}",
                if meta.codec.is_empty() { "unknown" } else { &meta.codec }
            ));
        }
        let tag = meta.codec_tag_string.as_deref().unwrap_or("");
        if !tag.eq_ignore_ascii_case("hvc1") {
            return Err(format!(
                "MP4 HEVC 标签不兼容：期望 hvc1，实际为 {}（可能导致播放器黑屏）",
                if tag.is_empty() { "missing" } else { tag }
            ));
        }
    }

    if matches!(preset, ExportPreset::HdrMaster | ExportPreset::SdrCompatible) {
        if let (Some(src_w), Some(src_h)) = (source.width, source.height) {
            if src_w > 0
                && src_h > 0
                && (meta.width.abs_diff(src_w) > 16 || meta.height.abs_diff(src_h) > 16)
            {
                return Err(format!(
                    "输出分辨率与源文件不一致：期望 {}x{}（允许 ±16px 对齐差异），实际为 {}x{}",
                    src_w, src_h, meta.width, meta.height
                ));
            }
        }
    }

    if let Some((start, end)) =
        normalize_trim_range(source.trim_start, source.trim_end, source.duration_sec)
    {
        let expected = end - start;
        if (meta.duration_sec - expected).abs() > 1.5 {
            return Err(format!(
                "裁剪输出时长与预期不符：期望 {:.1}s（允许 ±1.5s），实际为 {:.1}s",
                expected, meta.duration_sec
            ));
        }
    } else if let Some(src_dur) = source.duration_sec {
        if src_dur > 1.0 {
            let tolerance = (src_dur * 0.05).max(2.0);
            if (meta.duration_sec - src_dur).abs() > tolerance {
                return Err(format!(
                    "输出时长与源文件差异过大：期望 {:.1}s，实际为 {:.1}s",
                    src_dur, meta.duration_sec
                ));
            }
        }
    }

    Ok(())
}

pub(crate) fn extract_ffmpeg_error_line(stderr: &str) -> Option<String> {
    let ignore_substrings = [
        "qavg:",
        "conversion failed",
        "nothing was written into output file",
        "could not open encoder before eof",
        "task finished with error",
        "terminating thread with error",
        "error while filtering",
        "error sending frames to consumers",
        "last message repeated",
    ];
    let error_keywords = [
        "error",
        "invalid",
        "failed",
        "cannot",
        "unable",
        "no such",
        "permission denied",
        "code ",
        "no path between",
    ];
    let is_ignored = |lower: &str| ignore_substrings.iter().any(|ig| lower.contains(ig));

    let keyword_match = stderr.lines().rev().find_map(|line| {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            return None;
        }
        let lower = trimmed.to_ascii_lowercase();
        if is_ignored(&lower) {
            return None;
        }
        if error_keywords.iter().any(|kw| lower.contains(kw)) {
            Some(trimmed.to_string())
        } else {
            None
        }
    });
    if keyword_match.is_some() {
        return keyword_match;
    }

    let fallback = stderr.lines().rev().find_map(|line| {
        let trimmed = line.trim();
        if trimmed.is_empty() || is_ignored(&trimmed.to_ascii_lowercase()) {
            None
        } else {
            Some(trimmed.to_string())
        }
    });
    if fallback.is_some() {
        return fallback;
    }

    stderr.lines().rev().find_map(|line| {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.to_ascii_lowercase().contains("qavg:") {
            None
        } else {
            Some(trimmed.to_string())
        }
    })
}

#[allow(clippy::too_many_arguments)]
pub async fn run_transcode_task(
    app: AppHandle,
    db: &Mutex<CacheDb>,
    ffmpeg_path: String,
    ffprobe_path: String,
    item: ExportItemInput,
    task_id: String,
    output_path: PathBuf,
    preset: ExportPreset,
    encoder_id: String,
    clear_trim_on_success: bool,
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
        progress: 0.0,
        speed: None,
        eta_sec: None,
        output_path: Some(output_str.clone()),
        verified: None,
        error: None,
    });

    if let Some(parent) = output_path.parent() {
        if let Err(e) = std::fs::create_dir_all(parent) {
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

    let effective_encoder = resolve_effective_encoder(preset, &encoder_id);
    let trim_range = normalize_trim_range(item.trim_start, item.trim_end, item.duration_sec);
    let args = build_transcode_args(
        &item.file_path,
        &output_str,
        preset,
        &effective_encoder,
        item.is_hdr,
        trim_range.map(|(s, _)| s),
        trim_range.map(|(_, e)| e),
    );
    let mut cmd = new_tokio_command(&ffmpeg_path);
    cmd.args(&args)
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());

    let mut child = match cmd.spawn() {
        Ok(c) => c,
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

    let expected_duration_sec = trim_range
        .map(|(s, e)| e - s)
        .or(item.duration_sec)
        .unwrap_or(0.0);
    let duration_us = expected_duration_sec * 1_000_000.0;
    let mut last_speed: Option<String> = None;

    // Drain stderr concurrently to avoid pipe deadlocks on verbose FFmpeg logs.
    let stderr_handle = child.stderr.take().map(|mut stderr| {
        tokio::spawn(async move {
            let mut buf = Vec::new();
            let _ = stderr.read_to_end(&mut buf).await;
            buf
        })
    });

    if let Some(stdout) = child.stdout.take() {
        let mut lines = BufReader::new(stdout).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            if let Some(val) = line.strip_prefix("speed=") {
                let s = val.trim();
                if !s.is_empty() && s != "N/A" {
                    last_speed = Some(s.to_string());
                }
            } else if let Some(val) = line.strip_prefix("out_time_us=") {
                if let Ok(us) = val.trim().parse::<f64>() {
                    if duration_us > 0.0 {
                        let pct = ((us / duration_us) * 100.0).clamp(0.0, 99.0) as f32;
                        let eta_sec = last_speed.as_deref().and_then(|sp| {
                            let mult: f64 = sp.trim_end_matches('x').parse().ok()?;
                            if mult <= 0.05 {
                                return None;
                            }
                            let rem_sec = (duration_us - us).max(0.0) / 1_000_000.0;
                            Some((rem_sec / mult).ceil() as u64)
                        });
                        emit(TranscodeProgressEvent {
                            task_id: task_id.clone(),
                            media_id: item.media_id.clone(),
                            file_name: item.file_name.clone(),
                            status: "running".into(),
                            progress: pct,
                            speed: last_speed.clone(),
                            eta_sec,
                            output_path: Some(output_str.clone()),
                            verified: None,
                            error: None,
                        });
                    }
                }
            }
        }
    }

    let exit_status = match child.wait().await {
        Ok(st) => st,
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
                error: Some(format!("等待 FFmpeg 进程失败: {}", e)),
            });
            return;
        }
    };

    let stderr_bytes = match stderr_handle {
        Some(handle) => handle.await.unwrap_or_default(),
        None => Vec::new(),
    };

    if !exit_status.success() {
        let stderr = String::from_utf8_lossy(&stderr_bytes);
        let tail = extract_ffmpeg_error_line(&stderr)
            .unwrap_or_else(|| "未知转码错误".to_string());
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
            error: Some(tail),
        });
        return;
    }

    // Verification phase via ffprobe
    emit(TranscodeProgressEvent {
        task_id: task_id.clone(),
        media_id: item.media_id.clone(),
        file_name: item.file_name.clone(),
        status: "verifying".into(),
        progress: 99.5,
        speed: last_speed.clone(),
        eta_sec: Some(1),
        output_path: Some(output_str.clone()),
        verified: None,
        error: None,
    });

    let verification_result = probe_video_sync(&ffprobe_path, &output_str)
        .map_err(|e| format!("ffprobe 校验失败: {}", e))
        .and_then(|meta| verify_transcoded_metadata(&meta, &item, preset, &effective_encoder));

    if let Err(reason) = verification_result {
        emit(TranscodeProgressEvent {
            task_id,
            media_id: item.media_id,
            file_name: item.file_name,
            status: "failed".into(),
            progress: 99.5,
            speed: last_speed,
            eta_sec: None,
            output_path: Some(output_str),
            verified: Some(false),
            error: Some(format!("导出校验未通过：{}", reason)),
        });
        return;
    }

    if let Ok(guard) = db.lock() {
        let _ = guard.record_export(&item.fingerprint, &output_str, preset.as_str(), true);
        if clear_trim_on_success && trim_range.is_some() {
            let _ = guard.delete_trim_draft(&item.fingerprint);
        }
    }

    emit(TranscodeProgressEvent {
        task_id,
        media_id: item.media_id,
        file_name: item.file_name,
        status: "completed".into(),
        progress: 100.0,
        speed: last_speed,
        eta_sec: Some(0),
        output_path: Some(output_str),
        verified: Some(true),
        error: None,
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pair_value<'a>(args: &'a [String], flag: &str) -> Option<&'a str> {
        args.windows(2)
            .find(|w| w[0] == flag)
            .map(|w| w[1].as_str())
    }

    fn sample_source() -> ExportItemInput {
        ExportItemInput {
            task_id: None,
            media_id: "m1".into(),
            fingerprint: "fp1".into(),
            file_path: "in.webm".into(),
            file_name: "in.webm".into(),
            game_name: "Test".into(),
            captured_at: "2026-12-22T00:00:00Z".into(),
            file_size: 1024,
            width: Some(3840),
            height: Some(2160),
            duration_sec: Some(60.0),
            is_hdr: true,
            media_type: crate::models::MediaType::Video,
            extension: Some("webm".into()),
            trim_start: None,
            trim_end: None,
        }
    }

    #[test]
    fn test_build_hdr_master_args_nvenc_and_x265() {
        let nvenc = build_transcode_args("in.webm", "out.mp4", ExportPreset::HdrMaster, "hevc_nvenc", true, None, None);
        assert_eq!(pair_value(&nvenc, "-c:v"), Some("hevc_nvenc"));
        assert_eq!(pair_value(&nvenc, "-profile:v"), Some("main10"));
        assert_eq!(pair_value(&nvenc, "-pix_fmt"), Some("p010le"));
        assert_eq!(pair_value(&nvenc, "-tag:v"), Some("hvc1"));
        assert_eq!(pair_value(&nvenc, "-color_range"), Some("tv"));
        assert_eq!(pair_value(&nvenc, "-color_primaries"), Some("bt2020"));
        assert_eq!(pair_value(&nvenc, "-color_trc"), Some("smpte2084"));
        assert_eq!(pair_value(&nvenc, "-colorspace"), Some("bt2020nc"));
        assert_eq!(pair_value(&nvenc, "-movflags"), Some("+faststart"));
        assert!(nvenc.windows(2).any(|w| w[0] == "-map" && w[1] == "0:v:0"));
        assert!(nvenc.windows(2).any(|w| w[0] == "-map" && w[1] == "0:a:0?"));
        assert!(!nvenc.iter().any(|a| a == "-s" || a == "-r"));

        let coerced = build_transcode_args("in.webm", "out.mp4", ExportPreset::HdrMaster, "h264_nvenc", true, None, None);
        assert_eq!(pair_value(&coerced, "-c:v"), Some("hevc_nvenc"));
        assert_eq!(pair_value(&coerced, "-tag:v"), Some("hvc1"));

        let vt = build_transcode_args("in.webm", "out.mp4", ExportPreset::HdrMaster, "hevc_videotoolbox", true, None, None);
        assert_eq!(pair_value(&vt, "-profile:v"), Some("main10"));
        assert_eq!(pair_value(&vt, "-pix_fmt"), Some("p010le"));
        assert_eq!(pair_value(&vt, "-tag:v"), Some("hvc1"));

        let qsv = build_transcode_args("in.webm", "out.mp4", ExportPreset::HdrMaster, "hevc_qsv", true, None, None);
        assert_eq!(pair_value(&qsv, "-profile:v"), Some("main10"));
        assert_eq!(pair_value(&qsv, "-pix_fmt"), Some("p010le"));
        assert_eq!(pair_value(&qsv, "-tag:v"), Some("hvc1"));

        let x265 = build_transcode_args("in.webm", "out.mp4", ExportPreset::HdrMaster, "libx265", true, None, None);
        assert_eq!(pair_value(&x265, "-c:v"), Some("libx265"));
        assert_eq!(pair_value(&x265, "-profile:v"), Some("main10"));
        assert_eq!(pair_value(&x265, "-pix_fmt"), Some("yuv420p10le"));
        assert_eq!(pair_value(&x265, "-tag:v"), Some("hvc1"));
        assert!(pair_value(&x265, "-x265-params").is_some());
        assert!(!x265.iter().any(|a| a == "-s" || a == "-r"));
    }

    #[test]
    fn test_verify_transcoded_metadata_catches_hev1_and_missing_video() {
        let src = sample_source();
        let valid = VideoMetadata {
            width: 3840,
            height: 2160,
            fps: 60.0,
            duration_sec: 60.0,
            is_hdr: true,
            codec: "hevc".into(),
            codec_tag_string: Some("hvc1".into()),
            profile: Some("Main 10".into()),
            pix_fmt: Some("yuv420p10le".into()),
            color_transfer: Some("smpte2084".into()),
            color_primaries: Some("bt2020".into()),
            bitrate: Some(45_000_000),
        };
        assert!(verify_transcoded_metadata(&valid, &src, ExportPreset::HdrMaster, "hevc_nvenc").is_ok());

        let mut bad_tag = valid.clone();
        bad_tag.codec_tag_string = Some("hev1".into());
        assert!(verify_transcoded_metadata(&bad_tag, &src, ExportPreset::HdrMaster, "hevc_nvenc").is_err());

        let mut missing_video = valid.clone();
        missing_video.width = 0;
        missing_video.height = 0;
        assert!(verify_transcoded_metadata(&missing_video, &src, ExportPreset::HdrMaster, "hevc_nvenc").is_err());

        let mut wrong_res = valid.clone();
        wrong_res.width = 1920;
        wrong_res.height = 1080;
        assert!(verify_transcoded_metadata(&wrong_res, &src, ExportPreset::HdrMaster, "hevc_nvenc").is_err());

        // 16px macroblock alignment tolerance: 1920x1088 -> 1920x1080 and 3840x2176 -> 3840x2160
        let mut src_1088 = src.clone();
        src_1088.width = Some(1920);
        src_1088.height = Some(1088);
        assert!(verify_transcoded_metadata(&wrong_res, &src_1088, ExportPreset::HdrMaster, "hevc_nvenc").is_ok());

        let mut src_2176 = src.clone();
        src_2176.width = Some(3840);
        src_2176.height = Some(2176);
        assert!(verify_transcoded_metadata(&valid, &src_2176, ExportPreset::HdrMaster, "hevc_nvenc").is_ok());
    }

    #[test]
    fn test_extract_ffmpeg_error_line_ignores_aac_qavg() {
        let stderr = "\
[hevc_nvenc @ 000001] Invalid argument while opening encoder
[aac @ 000001] Qavg: 1.392
";
        assert_eq!(
            extract_ffmpeg_error_line(stderr).as_deref(),
            Some("[hevc_nvenc @ 000001] Invalid argument while opening encoder")
        );

        let only_qavg = "[aac @ 000001] Qavg: 1.392\n";
        assert_eq!(extract_ffmpeg_error_line(only_qavg), None);

        let failed_line = "Conversion failed!\nError opening output file.\n";
        assert_eq!(
            extract_ffmpeg_error_line(failed_line).as_deref(),
            Some("Error opening output file.")
        );
    }

    #[test]
    fn test_build_transcode_args_with_trim_places_ss_before_i_and_uses_t() {
        let args = build_transcode_args(
            "in.webm",
            "out_trim.mp4",
            ExportPreset::HdrMaster,
            "hevc_nvenc",
            true,
            Some(8.5),
            Some(24.2),
        );
        let ss_idx = args.iter().position(|a| a == "-ss").expect("-ss present");
        let i_idx = args.iter().position(|a| a == "-i").expect("-i present");
        assert!(ss_idx < i_idx, "-ss must appear before -i");
        assert_eq!(pair_value(&args, "-ss"), Some("8.500"));
        assert_eq!(pair_value(&args, "-t"), Some("15.700"));
        assert!(!args.iter().any(|a| a == "-to"), "must not use -to when -ss precedes -i");
        assert_eq!(pair_value(&args, "-tag:v"), Some("hvc1"));
        assert_eq!(pair_value(&args, "-color_primaries"), Some("bt2020"));
        assert_eq!(pair_value(&args, "-color_trc"), Some("smpte2084"));
        assert_eq!(pair_value(&args, "-movflags"), Some("+faststart"));
    }

    #[test]
    fn test_format_output_path_appends_trim_suffix_only_when_trimmed() {
        let untrimmed = sample_source();
        assert_eq!(
            format_output_path("E:/Out", "{game}_{index}", &untrimmed, 0),
            PathBuf::from("E:/Out/Test_001.mp4")
        );

        let mut trimmed = sample_source();
        trimmed.trim_start = Some(5.0);
        trimmed.trim_end = Some(20.0);
        assert_eq!(
            format_output_path("E:/Out", "{game}_{index}", &trimmed, 0),
            PathBuf::from("E:/Out/Test_001_trim.mp4")
        );

        let mut full_range = sample_source();
        full_range.trim_start = Some(0.0);
        full_range.trim_end = Some(60.0);
        assert_eq!(
            format_output_path("E:/Out", "{game}_{index}", &full_range, 0),
            PathBuf::from("E:/Out/Test_001.mp4")
        );
    }

    #[test]
    fn test_verify_transcoded_metadata_trimmed_duration_tolerance() {
        let mut src = sample_source();
        src.trim_start = Some(8.5);
        src.trim_end = Some(24.2); // expected 15.7s

        let mut ok_meta = VideoMetadata {
            width: 3840,
            height: 2160,
            fps: 60.0,
            duration_sec: 16.9,
            is_hdr: true,
            codec: "hevc".into(),
            codec_tag_string: Some("hvc1".into()),
            profile: Some("Main 10".into()),
            pix_fmt: Some("yuv420p10le".into()),
            color_transfer: Some("smpte2084".into()),
            color_primaries: Some("bt2020".into()),
            bitrate: Some(45_000_000),
        };
        assert!(verify_transcoded_metadata(&ok_meta, &src, ExportPreset::HdrMaster, "hevc_nvenc").is_ok());

        ok_meta.duration_sec = 18.0; // delta 2.3s > 1.5s
        assert!(verify_transcoded_metadata(&ok_meta, &src, ExportPreset::HdrMaster, "hevc_nvenc").is_err());

        // Untrimmed still checks against full source duration (60s)
        let untrimmed = sample_source();
        let mut full_meta = ok_meta.clone();
        full_meta.duration_sec = 59.5;
        assert!(verify_transcoded_metadata(&full_meta, &untrimmed, ExportPreset::HdrMaster, "hevc_nvenc").is_ok());
    }

    #[test]
    fn test_build_sdr_hdr_tonemap_args_explicit_input_colorspace() {
        let sdr = build_transcode_args(
            "in.webm",
            "out_trim.mp4",
            ExportPreset::SdrCompatible,
            "libx264",
            true,
            Some(5.0),
            Some(20.0),
        );
        let vf_sdr = pair_value(&sdr, "-vf").expect("sdr -vf present");
        assert!(vf_sdr.contains("zscale=pin=bt2020:min=bt2020nc:tin=smpte2084:rin=tv:p=bt709:t=linear:npl=100"));
        assert_eq!(pair_value(&sdr, "-color_primaries"), Some("bt709"));
        assert_eq!(pair_value(&sdr, "-color_trc"), Some("bt709"));
        assert_eq!(pair_value(&sdr, "-colorspace"), Some("bt709"));
        assert_eq!(pair_value(&sdr, "-color_range"), Some("tv"));

        let fast = build_transcode_args(
            "in.webm",
            "out_trim.mp4",
            ExportPreset::FastShare1080p,
            "libx264",
            true,
            Some(5.0),
            Some(20.0),
        );
        let vf_fast = pair_value(&fast, "-vf").expect("fast -vf present");
        let tonemap_pos = vf_fast.find("format=yuv420p").expect("tonemap ends with yuv420p");
        let scale_pos = vf_fast.find("scale=-2:1080").expect("scale present");
        assert!(scale_pos > tonemap_pos, "scale should run after HDR->SDR tonemap");
        assert_eq!(pair_value(&fast, "-color_primaries"), Some("bt709"));
    }

    #[test]
    fn test_extract_ffmpeg_error_line_skips_generic_conversion_failed() {
        let stderr = "\
[Parsed_zscale_0 @ 000001] code 3074: no path between colorspaces
    Last message repeated 9 times
[vf#0:0 @ 000001] Error while filtering: Generic error in an external library
[vf#0:0 @ 000001] Task finished with error: Generic error in an external library
[vf#0:0 @ 000001] Terminating thread with error: Generic error in an external library
[vost#0:0/h264_nvenc @ 000001] Could not open encoder before EOF
[out#0/mp4 @ 000001] Nothing was written into output file, because at least one of its streams received no packets.
[aac @ 000001] Qavg: 0.044
Conversion failed!
";
        assert_eq!(
            extract_ffmpeg_error_line(stderr).as_deref(),
            Some("[Parsed_zscale_0 @ 000001] code 3074: no path between colorspaces")
        );
    }
}
