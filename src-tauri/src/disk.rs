use crate::models::DiskSpaceCheck;
use std::path::Path;
use sysinfo::Disks;

const MIN_SAFETY_MARGIN_BYTES: u64 = 256 * 1024 * 1024; // 256 MB

fn normalize_path_for_match(p: &str) -> String {
    let normalized = p.replace('\\', "/");
    if cfg!(target_os = "windows") {
        normalized.to_ascii_lowercase()
    } else {
        normalized
    }
}

pub fn check_disk_space(target_dir: &str, estimated_bytes: u64) -> DiskSpaceCheck {
    let disks = Disks::new_with_refreshed_list();
    let target_path = Path::new(target_dir);
    let abs_str = if target_path.is_absolute() {
        target_dir.to_string()
    } else {
        std::env::current_dir()
            .map(|c| c.join(target_path).to_string_lossy().to_string())
            .unwrap_or_else(|_| target_dir.to_string())
    };
    let target_norm = normalize_path_for_match(&abs_str);

    let mut best_match_len = 0usize;
    let mut available_bytes = 0u64;
    let mut matched = false;

    for disk in disks.list() {
        let mount_str = disk.mount_point().to_string_lossy().to_string();
        let mount_norm = normalize_path_for_match(&mount_str);
        if target_norm.starts_with(&mount_norm) && mount_norm.len() >= best_match_len {
            best_match_len = mount_norm.len();
            available_bytes = disk.available_space();
            matched = true;
        }
    }

    if !matched {
        if let Some(first) = disks.list().first() {
            available_bytes = first.available_space();
        }
    }

    // Add 15% safety margin (at least 256MB)
    let margin = std::cmp::max((estimated_bytes as f64 * 0.15) as u64, MIN_SAFETY_MARGIN_BYTES);
    let estimated_required_bytes = estimated_bytes.saturating_add(margin);
    let sufficient = available_bytes >= estimated_required_bytes;

    let warning_message = if sufficient {
        None
    } else {
        let avail_gb = available_bytes as f64 / (1024.0 * 1024.0 * 1024.0);
        let req_gb = estimated_required_bytes as f64 / (1024.0 * 1024.0 * 1024.0);
        Some(format!(
            "目标磁盘剩余空间不足：当前可用 {:.2} GB，预计至少需要 {:.2} GB（含安全缓冲）。请清理空间或更换输出目录。",
            avail_gb, req_gb
        ))
    };

    DiskSpaceCheck {
        target_path: target_dir.to_string(),
        available_bytes,
        estimated_required_bytes,
        sufficient,
        warning_message,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_disk_space_check_workspace() {
        let cwd = std::env::current_dir().expect("cwd");
        let check = check_disk_space(&cwd.to_string_lossy(), 1024 * 1024);
        assert!(check.available_bytes > 0, "expected positive disk space");
        assert!(check.sufficient, "expected sufficient space for 1MB");
        assert!(check.warning_message.is_none());

        // Ask for an absurdly large requirement to verify warning generation
        let huge = check_disk_space(&cwd.to_string_lossy(), u64::MAX / 4);
        assert!(!huge.sufficient);
        assert!(huge.warning_message.is_some());
    }
}
