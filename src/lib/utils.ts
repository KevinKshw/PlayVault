import { convertFileSrc } from '@tauri-apps/api/core';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import type { ImageExportPreset, MediaItem } from '@/types/media';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function getAssetUrl(filePath?: string | null): string | null {
  if (!filePath) return null;
  if (
    filePath.startsWith('data:') ||
    filePath.startsWith('blob:') ||
    filePath.startsWith('http://') ||
    filePath.startsWith('https://')
  ) {
    return filePath;
  }
  if (isTauriRuntime()) {
    try {
      return convertFileSrc(filePath);
    } catch {
      return null;
    }
  }
  return null;
}

export function formatFileSize(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, i);
  return `${val >= 100 || i === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[i]}`;
}

export function formatDuration(seconds?: number | null): string {
  if (!seconds || seconds <= 0) return '0:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatTrimTime(seconds?: number | null): string {
  const safe = seconds !== null && seconds !== undefined && Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const totalTenths = Math.round(safe * 10);
  const tenths = totalTenths % 10;
  const totalSec = Math.floor(totalTenths / 10);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${tenths}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${tenths}`;
}

export function formatTrimBadgeDuration(seconds?: number | null): string {
  const safe = seconds !== null && seconds !== undefined && Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const total = Math.floor(safe);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function getTrimRange(
  item: Pick<MediaItem, 'mediaType' | 'durationSec' | 'trimStart' | 'trimEnd'>
): { start: number; end: number; duration: number } | null {
  if (item.mediaType !== 'video') return null;
  if (item.trimStart == null && item.trimEnd == null) return null;
  const total = item.durationSec ?? null;
  const start = Math.max(0, item.trimStart ?? 0);
  const end = item.trimEnd ?? total;
  if (end == null || !Number.isFinite(start) || !Number.isFinite(end)) return null;
  if (end <= start + 0.05) return null;
  if (start <= 0.05 && total != null && Math.abs(total - end) <= 0.05) return null;
  return { start, end, duration: end - start };
}

export function hasValidTrim(
  item: Pick<MediaItem, 'mediaType' | 'durationSec' | 'trimStart' | 'trimEnd'>
): boolean {
  return getTrimRange(item) !== null;
}

export function formatEta(seconds?: number | null): string {
  if (seconds === null || seconds === undefined) return '计算中';
  if (seconds <= 0) return '即将完成';
  if (seconds < 60) return `${Math.ceil(seconds)}秒`;
  const m = Math.floor(seconds / 60);
  const s = Math.ceil(seconds % 60);
  return `${m}分${String(s).padStart(2, '0')}秒`;
}

export function formatResolutionLabel(width?: number | null, height?: number | null): string | null {
  if (!width || !height) return null;
  if (width >= 3840 || height >= 2160) return '4K';
  if (width >= 2560 || height >= 1440) return '1440p';
  if (width >= 1920 || height >= 1080) return '1080p';
  return `${width}×${height}`;
}

export function formatResolutionFull(width?: number | null, height?: number | null): string {
  if (!width || !height) return '未知分辨率';
  return `${width}×${height}`;
}

export function formatCaptureDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function getImageTargetExtension(
  preset: ImageExportPreset,
  originalExt?: string | null
): string {
  switch (preset) {
    case 'image_lossless_png':
      return 'png';
    case 'image_social_jpg':
      return 'jpg';
    case 'image_webp':
      return 'webp';
    case 'original_copy':
    default: {
      const cleaned = (originalExt ?? '').trim().replace(/^\.+/, '').toLowerCase();
      return cleaned || 'png';
    }
  }
}

export function resolveNamingTemplate(
  template: string,
  item: Pick<MediaItem, 'fileName' | 'gameName' | 'capturedAt' | 'width' | 'height'>,
  index = 0,
  targetExt = 'mp4',
  appendTrimSuffix = false
): string {
  const origStem = item.fileName.replace(/\.[^.]+$/, '');
  const datePart = (item.capturedAt.slice(0, 10) || '2025-01-01').replace(/-/g, '');
  const timePart = (item.capturedAt.slice(11, 19) || '00:00:00').replace(/:/g, '');
  const resPart = formatResolutionLabel(item.width, item.height) ?? 'HD';
  const sanitize = (s: string) => s.replace(/[\\/:*?"<>|]/g, '_').trim();
  const cleanExt = targetExt.trim().replace(/^\.+/, '') || 'mp4';

  const out = template
    .replaceAll('{game}', sanitize(item.gameName))
    .replaceAll('{date}', datePart)
    .replaceAll('{time}', timePart)
    .replaceAll('{index}', String(index + 1).padStart(3, '0'))
    .replaceAll('{orig}', sanitize(origStem))
    .replaceAll('{res}', resPart);

  let stem = sanitize(out) || `ps5_export_${String(index + 1).padStart(3, '0')}`;
  if (appendTrimSuffix && !stem.endsWith('_trim')) {
    stem = `${stem}_trim`;
  }
  return `${stem}.${cleanExt}`;
}
