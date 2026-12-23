import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { openUrl } from '@tauri-apps/plugin-opener';
import { relaunch } from '@tauri-apps/plugin-process';
import { isTauriRuntime } from '@/lib/utils';
import type {
  CacheStats,
  DiskSpaceCheck,
  ExportRequest,
  FfmpegDownloadProgressEvent,
  FfmpegStatus,
  FfmpegVerifyResult,
  HardwareEncoder,
  MediaItem,
  MediaSourceInfo,
  PreviewAssets,
  PsnCloudStatus,
  ScanResult,
  SourceKind,
  TranscodeProgressEvent,
} from '@/types/media';

function makePosterDataUri(
  title: string,
  subtitle: string,
  colors: [string, string, string],
  variant: 'mountain' | 'city' | 'space' | 'ocean' | 'forest'
): string {
  const [c1, c2, c3] = colors;
  const shapes =
    variant === 'mountain'
      ? `<path d="M0 320 L180 180 L340 270 L500 130 L640 240 L640 360 L0 360 Z" fill="${c3}" opacity="0.55"/>
         <path d="M0 360 L120 250 L290 310 L460 205 L640 290 L640 360 Z" fill="#08080a" opacity="0.72"/>`
      : variant === 'city'
      ? `<rect x="40" y="130" width="58" height="230" rx="2" fill="#0a0d14" opacity="0.75"/>
         <rect x="115" y="88" width="76" height="272" rx="2" fill="#0e1420" opacity="0.82"/>
         <rect x="210" y="155" width="54" height="205" rx="2" fill="#0a0d14" opacity="0.7"/>
         <rect x="285" y="68" width="90" height="292" rx="2" fill="#101828" opacity="0.86"/>
         <rect x="396" y="120" width="68" height="240" rx="2" fill="#0b101a" opacity="0.78"/>
         <rect x="488" y="96" width="92" height="264" rx="2" fill="#0a0d14" opacity="0.8"/>
         <circle cx="330" cy="112" r="3" fill="${c3}"/><circle cx="152" cy="126" r="2.5" fill="${c3}"/>`
      : variant === 'space'
      ? `<circle cx="480" cy="110" r="88" fill="${c3}" opacity="0.28"/>
         <circle cx="480" cy="110" r="56" fill="${c3}" opacity="0.5"/>
         <ellipse cx="480" cy="118" rx="135" ry="20" fill="none" stroke="rgba(255,255,255,0.45)" stroke-width="3" transform="rotate(-14 480 118)"/>
         <circle cx="110" cy="70" r="2" fill="#fff" opacity="0.8"/><circle cx="240" cy="52" r="1.5" fill="#fff" opacity="0.6"/>
         <circle cx="190" cy="148" r="2.2" fill="#fff" opacity="0.7"/><circle cx="560" cy="240" r="1.8" fill="#fff" opacity="0.6"/>`
      : variant === 'ocean'
      ? `<circle cx="320" cy="195" r="72" fill="${c3}" opacity="0.42"/>
         <path d="M0 245 Q160 220 320 245 T640 245 L640 360 L0 360 Z" fill="#09131c" opacity="0.7"/>
         <path d="M0 282 Q160 260 320 282 T640 282 L640 360 L0 360 Z" fill="#060b10" opacity="0.82"/>`
      : `<path d="M0 300 Q120 230 260 285 T540 250 L640 280 L640 360 L0 360 Z" fill="${c3}" opacity="0.35"/>
         <path d="M60 360 L82 140 L104 360 Z" fill="#08100d" opacity="0.75"/>
         <path d="M160 360 L190 95 L220 360 Z" fill="#070d0b" opacity="0.8"/>
         <path d="M440 360 L468 120 L496 360 Z" fill="#08100d" opacity="0.78"/>
         <path d="M530 360 L558 165 L586 360 Z" fill="#070d0b" opacity="0.72"/>`;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" width="640" height="360">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${c1}"/>
        <stop offset="55%" stop-color="${c2}"/>
        <stop offset="100%" stop-color="#090a0e"/>
      </linearGradient>
      <linearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
        <stop offset="40%" stop-color="rgba(0,0,0,0)"/>
        <stop offset="100%" stop-color="rgba(0,0,0,0.68)"/>
      </linearGradient>
    </defs>
    <rect width="640" height="360" fill="url(#bg)"/>
    ${shapes}
    <rect width="640" height="360" fill="url(#fade)"/>
    <text x="28" y="302" fill="rgba(255,255,255,0.92)" font-family="-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif" font-size="22" font-weight="600" letter-spacing="-0.4">${title}</text>
    <text x="28" y="328" fill="rgba(255,255,255,0.58)" font-family="-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif" font-size="13" letter-spacing="0.2">${subtitle}</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function makeSpriteSheetDataUri(
  gameName: string,
  colors: [string, string, string]
): string {
  const [c1, c2, c3] = colors;
  const frames: string[] = [];
  for (let i = 0; i < 10; i++) {
    const x = i * 320;
    const progress = (i + 1) / 10;
    const cx = x + 40 + i * 24;
    const cy = 90 + Math.sin(i * 0.8) * 32;
    const barW = Math.round(280 * progress);
    frames.push(`
      <g>
        <rect x="${x}" y="0" width="320" height="180" fill="url(#g${i % 2})"/>
        <circle cx="${cx}" cy="${cy}" r="${26 + (i % 3) * 10}" fill="${c3}" opacity="${0.25 + (i % 4) * 0.08}"/>
        <path d="M${x} ${135 - (i % 4) * 8} Q${x + 160} ${95 + (i % 3) * 18} ${x + 320} ${128 - (i % 3) * 10} L${x + 320} 180 L${x} 180 Z" fill="rgba(0,0,0,0.48)"/>
        <rect x="${x + 20}" y="148" width="${barW}" height="3" rx="1.5" fill="rgba(255,255,255,0.6)"/>
        <text x="${x + 20}" y="30" fill="rgba(255,255,255,0.75)" font-family="-apple-system, sans-serif" font-size="12" font-weight="600">${gameName}</text>
        <text x="${x + 20}" y="136" fill="rgba(255,255,255,0.9)" font-family="ui-monospace, monospace" font-size="11">FRAME ${String(i + 1).padStart(2, '0')} / 10</text>
      </g>
    `);
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 3200 180" width="3200" height="180">
    <defs>
      <linearGradient id="g0" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/>
      </linearGradient>
      <linearGradient id="g1" x1="1" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${c2}"/><stop offset="100%" stop-color="${c1}"/>
      </linearGradient>
    </defs>
    ${frames.join('')}
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

const DEMO_TRIMS_STORAGE_KEY = 'playvault-demo-trims';

function readDemoTrims(): Record<string, { trimStart: number; trimEnd: number }> {
  try {
    const raw = window.localStorage.getItem(DEMO_TRIMS_STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, { trimStart: number; trimEnd: number }>;
  } catch {
    return {};
  }
}

function writeDemoTrims(map: Record<string, { trimStart: number; trimEnd: number }>) {
  try {
    window.localStorage.setItem(DEMO_TRIMS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore quota errors in demo mode
  }
}

export function buildDemoScanResult(): ScanResult {
  const source: MediaSourceInfo = {
    id: 'demo-ps5-usb',
    name: 'PS5-DEMO-SSD (演示媒体库)',
    kind: 'usbDrive',
    rootPath: 'DEMO:/PS5/CREATE',
    hasPs5Structure: true,
    totalBytes: 512 * 1024 * 1024 * 1024,
    availableBytes: 248 * 1024 * 1024 * 1024,
    isRemovable: true,
    itemCount: 10,
  };

  const items: MediaItem[] = [
    {
      id: 'demo-1',
      fingerprint: 'fp-gow-hdr-001',
      sourceId: source.id,
      filePath: 'DEMO:/PS5/CREATE/Video Clips/God of War Ragnarök/God of War Ragnarök_20261220214530.webm',
      fileName: 'God of War Ragnarök_20261220214530.webm',
      extension: 'webm',
      mediaType: 'video',
      gameName: 'God of War Ragnarök',
      capturedAt: '2026-12-20T21:45:30Z',
      fileSize: 842 * 1024 * 1024,
      width: 3840,
      height: 2160,
      durationSec: 186.4,
      fps: 60,
      isHdr: true,
      codec: 'vp9',
      isTrophyClip: false,
      isDuplicate: false,
      duplicateOfId: null,
      isExported: false,
      exportedMp4Path: null,
      thumbnailPath: makePosterDataUri(
        'God of War Ragnarök',
        '米德加尔特 · 4K 60fps HDR 录屏',
        ['#13293d', '#1b4965', '#62b6cb'],
        'mountain'
      ),
      spriteSheetPath: makeSpriteSheetDataUri('God of War Ragnarök', ['#13293d', '#1b4965', '#62b6cb']),
    },
    {
      id: 'demo-2',
      fingerprint: 'fp-astro-trophy-002',
      sourceId: source.id,
      filePath: 'DEMO:/PS5/CREATE/Video Clips/ASTRO BOT/ASTRO BOT_20261219182210.webm',
      fileName: 'ASTRO BOT_20261219182210.webm',
      extension: 'webm',
      mediaType: 'video',
      gameName: 'ASTRO BOT',
      capturedAt: '2026-12-19T18:22:10Z',
      fileSize: 94 * 1024 * 1024,
      width: 3840,
      height: 2160,
      durationSec: 12.8,
      fps: 60,
      isHdr: true,
      codec: 'vp9',
      isTrophyClip: true,
      isDuplicate: false,
      duplicateOfId: null,
      isExported: true,
      exportedMp4Path: 'E:/PS5_Exports/ASTRO BOT_20261219_001.mp4',
      thumbnailPath: makePosterDataUri(
        'ASTRO BOT',
        '白金奖杯时刻 · 12.8s 4K 60fps',
        ['#1a237e', '#0d47a1', '#40c4ff'],
        'space'
      ),
      spriteSheetPath: makeSpriteSheetDataUri('ASTRO BOT', ['#1a237e', '#0d47a1', '#40c4ff']),
    },
    {
      id: 'demo-3',
      fingerprint: 'fp-ff7-shot-003',
      sourceId: source.id,
      filePath: 'DEMO:/PS5/CREATE/Screenshots/FINAL FANTASY VII REBIRTH/FF7R_20261218151200.png',
      fileName: 'FINAL FANTASY VII REBIRTH_20261218151200.png',
      extension: 'png',
      mediaType: 'screenshot',
      gameName: 'FINAL FANTASY VII REBIRTH',
      capturedAt: '2026-12-18T15:12:00Z',
      fileSize: 11.4 * 1024 * 1024,
      width: 3840,
      height: 2160,
      durationSec: null,
      fps: null,
      isHdr: true,
      codec: null,
      isTrophyClip: false,
      isDuplicate: false,
      duplicateOfId: null,
      isExported: false,
      exportedMp4Path: null,
      thumbnailPath: makePosterDataUri(
        'FF VII REBIRTH',
        '金碟游乐园夜景 · 4K HDR 截图',
        ['#2c1654', '#16324f', '#f4a261'],
        'city'
      ),
      spriteSheetPath: null,
    },
    {
      id: 'demo-4',
      fingerprint: 'fp-sm2-clip-004',
      sourceId: source.id,
      filePath: 'DEMO:/PS5/CREATE/Video Clips/Marvels Spider-Man 2/SpiderMan2_20261217201144.webm',
      fileName: "Marvel's Spider-Man 2_20261217201144.webm",
      extension: 'webm',
      mediaType: 'video',
      gameName: "Marvel's Spider-Man 2",
      capturedAt: '2026-12-17T20:11:44Z',
      fileSize: 318 * 1024 * 1024,
      width: 3840,
      height: 2160,
      durationSec: 58.2,
      fps: 60,
      isHdr: true,
      codec: 'vp9',
      isTrophyClip: false,
      isDuplicate: false,
      duplicateOfId: null,
      isExported: false,
      exportedMp4Path: null,
      thumbnailPath: makePosterDataUri(
        'Spider-Man 2',
        '曼哈顿黄昏摆荡 · 4K 60fps HDR',
        ['#3c1518', '#69140e', '#ff6b6b'],
        'city'
      ),
      spriteSheetPath: makeSpriteSheetDataUri('Spider-Man 2', ['#3c1518', '#69140e', '#ff6b6b']),
    },
    {
      id: 'demo-5',
      fingerprint: 'fp-hfw-shot-005',
      sourceId: source.id,
      filePath: 'DEMO:/PS5/CREATE/Screenshots/Horizon Forbidden West/Horizon_20261216140822.jpg',
      fileName: 'Horizon Forbidden West_20261216140822.jpg',
      extension: 'jpg',
      mediaType: 'screenshot',
      gameName: 'Horizon Forbidden West',
      capturedAt: '2026-12-16T14:08:22Z',
      fileSize: 4.8 * 1024 * 1024,
      width: 3840,
      height: 2160,
      durationSec: null,
      fps: null,
      isHdr: false,
      codec: null,
      isTrophyClip: false,
      isDuplicate: false,
      duplicateOfId: null,
      isExported: false,
      exportedMp4Path: null,
      thumbnailPath: makePosterDataUri(
        'Horizon Forbidden West',
        '炙炎海岸日落 · 4K SDR 截图',
        ['#0f2c2a', '#1b4d3e', '#52b788'],
        'forest'
      ),
      spriteSheetPath: null,
    },
    {
      id: 'demo-6',
      fingerprint: 'fp-gow-trophy-006',
      sourceId: source.id,
      filePath: 'DEMO:/PS5/CREATE/Video Clips/God of War Ragnarök/God of War Ragnarök_20261215230109.webm',
      fileName: 'God of War Ragnarök_20261215230109.webm',
      extension: 'webm',
      mediaType: 'video',
      gameName: 'God of War Ragnarök',
      capturedAt: '2026-12-15T23:01:09Z',
      fileSize: 68 * 1024 * 1024,
      width: 1920,
      height: 1080,
      durationSec: 11.2,
      fps: 60,
      isHdr: false,
      codec: 'vp9',
      isTrophyClip: true,
      isDuplicate: false,
      duplicateOfId: null,
      isExported: false,
      exportedMp4Path: null,
      thumbnailPath: makePosterDataUri(
        'God of War Ragnarök',
        '击败女武神王奖杯 · 11.2s 短片段',
        ['#1b263b', '#415a77', '#e0fbfc'],
        'ocean'
      ),
      spriteSheetPath: makeSpriteSheetDataUri('God of War Ragnarök', ['#1b263b', '#415a77', '#e0fbfc']),
    },
    {
      id: 'demo-7',
      fingerprint: 'fp-ff7-clip-007',
      sourceId: source.id,
      filePath: 'DEMO:/PS5/CREATE/Video Clips/FINAL FANTASY VII REBIRTH/FF7R_20261214173055.webm',
      fileName: 'FINAL FANTASY VII REBIRTH_20261214173055.webm',
      extension: 'webm',
      mediaType: 'video',
      gameName: 'FINAL FANTASY VII REBIRTH',
      capturedAt: '2026-12-14T17:30:55Z',
      fileSize: 526 * 1024 * 1024,
      width: 3840,
      height: 2160,
      durationSec: 112.5,
      fps: 60,
      isHdr: true,
      codec: 'vp9',
      isTrophyClip: false,
      isDuplicate: false,
      duplicateOfId: null,
      isExported: true,
      exportedMp4Path: 'E:/PS5_Exports/FF7R_20261214_002.mp4',
      thumbnailPath: makePosterDataUri(
        'FF VII REBIRTH',
        '海边夕阳过场 · 已导出 MP4',
        ['#132a13', '#1f4e5f', '#48bfe3'],
        'ocean'
      ),
      spriteSheetPath: makeSpriteSheetDataUri('FF VII REBIRTH', ['#132a13', '#1f4e5f', '#48bfe3']),
    },
    {
      id: 'demo-8',
      fingerprint: 'fp-gow-hdr-001',
      sourceId: source.id,
      filePath: 'DEMO:/PS5/CREATE/Video Clips/God of War Ragnarök/God of War Ragnarök_copy.webm',
      fileName: 'God of War Ragnarök_copy.webm',
      extension: 'webm',
      mediaType: 'video',
      gameName: 'God of War Ragnarök',
      capturedAt: '2026-12-13T11:20:00Z',
      fileSize: 842 * 1024 * 1024,
      width: 3840,
      height: 2160,
      durationSec: 186.4,
      fps: 60,
      isHdr: true,
      codec: 'vp9',
      isTrophyClip: false,
      isDuplicate: true,
      duplicateOfId: 'demo-1',
      isExported: false,
      exportedMp4Path: null,
      thumbnailPath: makePosterDataUri(
        'God of War Ragnarök',
        '指纹重复副本 · 可自动过滤',
        ['#13293d', '#1b4965', '#62b6cb'],
        'mountain'
      ),
      spriteSheetPath: makeSpriteSheetDataUri('God of War Ragnarök', ['#13293d', '#1b4965', '#62b6cb']),
    },
    {
      id: 'demo-9',
      fingerprint: 'fp-astro-shot-009',
      sourceId: source.id,
      filePath: 'DEMO:/PS5/CREATE/Screenshots/ASTRO BOT/ASTRO BOT_20261212101500.png',
      fileName: 'ASTRO BOT_20261212101500.png',
      extension: 'png',
      mediaType: 'screenshot',
      gameName: 'ASTRO BOT',
      capturedAt: '2026-12-12T10:15:00Z',
      fileSize: 9.2 * 1024 * 1024,
      width: 3840,
      height: 2160,
      durationSec: null,
      fps: null,
      isHdr: true,
      codec: null,
      isTrophyClip: false,
      isDuplicate: false,
      duplicateOfId: null,
      isExported: false,
      exportedMp4Path: null,
      thumbnailPath: makePosterDataUri(
        'ASTRO BOT',
        '星际母舰合影 · 4K 截图',
        ['#0f172a', '#1d4ed8', '#93c5fd'],
        'space'
      ),
      spriteSheetPath: null,
    },
    {
      id: 'demo-10',
      fingerprint: 'fp-hfw-trophy-010',
      sourceId: source.id,
      filePath: 'DEMO:/PS5/CREATE/Video Clips/Horizon Forbidden West/Horizon_20261210190540.webm',
      fileName: 'Horizon Forbidden West_20261210190540.webm',
      extension: 'webm',
      mediaType: 'video',
      gameName: 'Horizon Forbidden West',
      capturedAt: '2026-12-10T19:05:40Z',
      fileSize: 78 * 1024 * 1024,
      width: 3840,
      height: 2160,
      durationSec: 14.1,
      fps: 30,
      isHdr: false,
      codec: 'vp9',
      isTrophyClip: true,
      isDuplicate: false,
      duplicateOfId: null,
      isExported: false,
      exportedMp4Path: null,
      thumbnailPath: makePosterDataUri(
        'Horizon Forbidden West',
        '攀登长颈兽奖杯 · 14.1s 短片段',
        ['#183a37', '#2d6a4f', '#95d5b2'],
        'forest'
      ),
      spriteSheetPath: makeSpriteSheetDataUri('Horizon Forbidden West', ['#183a37', '#2d6a4f', '#95d5b2']),
    },
  ];

  const demoTrims = typeof window !== 'undefined' ? readDemoTrims() : {};
  const hydratedItems = items.map((item) => {
    const saved = demoTrims[item.fingerprint];
    if (saved && item.mediaType === 'video') {
      return { ...item, trimStart: saved.trimStart, trimEnd: saved.trimEnd };
    }
    return item;
  });

  const games = Array.from(new Set(hydratedItems.map((i) => i.gameName))).sort();
  return {
    source,
    items: hydratedItems,
    games,
    duplicateCount: hydratedItems.filter((i) => i.isDuplicate).length,
    scannedAt: new Date().toISOString(),
  };
}

export const tauriApi = {
  async detectUsbSources(): Promise<MediaSourceInfo[]> {
    if (!isTauriRuntime()) return [];
    return invoke<MediaSourceInfo[]>('detect_usb_sources');
  },

  async scanMediaSource(params: {
    rootPath: string;
    sourceId?: string;
    sourceName?: string;
    kind?: SourceKind;
  }): Promise<ScanResult> {
    if (!isTauriRuntime()) {
      return buildDemoScanResult();
    }
    return invoke<ScanResult>('scan_media_source', params);
  },

  async pickFolder(title = '选择 PS5/CREATE 或媒体文件夹'): Promise<string | null> {
    if (!isTauriRuntime()) {
      return null;
    }
    const selected = await openDialog({
      directory: true,
      multiple: false,
      title,
    });
    return typeof selected === 'string' ? selected : null;
  },

  async checkFfmpegStatus(customPath?: string | null): Promise<FfmpegStatus> {
    if (!isTauriRuntime()) {
      return {
        available: true,
        ffmpegPath: 'ffmpeg (Web 预览模式)',
        ffprobePath: 'ffprobe (Web 预览模式)',
        version: 'ffmpeg version 9.1 (Demo)',
        downloadUrl: 'https://www.gyan.dev/ffmpeg/builds/',
        installHint: '桌面端运行将自动探测系统或自定义路径下的 FFmpeg / FFprobe。',
      };
    }
    return invoke<FfmpegStatus>('check_ffmpeg_status', {
      customPath: customPath || null,
    });
  },

  async probeHardwareEncoders(): Promise<HardwareEncoder[]> {
    if (!isTauriRuntime()) {
      return [
        {
          id: 'hevc_nvenc',
          name: 'NVIDIA NVENC (HEVC)',
          codec: 'hevc',
          vendor: 'NVIDIA',
          supportsHdr: true,
          recommended: true,
          available: true,
        },
        {
          id: 'h264_nvenc',
          name: 'NVIDIA NVENC (H.264)',
          codec: 'h264',
          vendor: 'NVIDIA',
          supportsHdr: false,
          recommended: false,
          available: true,
        },
        {
          id: 'libx265',
          name: 'x265 软件编码 (HEVC)',
          codec: 'hevc',
          vendor: 'CPU',
          supportsHdr: true,
          recommended: false,
          available: true,
        },
        {
          id: 'libx264',
          name: 'x264 软件编码 (H.264)',
          codec: 'h264',
          vendor: 'CPU',
          supportsHdr: false,
          recommended: false,
          available: true,
        },
      ];
    }
    return invoke<HardwareEncoder[]>('probe_hardware_encoders');
  },

  async checkDiskSpace(targetDir: string, estimatedBytes: number): Promise<DiskSpaceCheck> {
    if (!isTauriRuntime()) {
      const avail = 186 * 1024 * 1024 * 1024;
      const req = Math.round(estimatedBytes * 1.15) + 256 * 1024 * 1024;
      return {
        targetPath: targetDir,
        availableBytes: avail,
        estimatedRequiredBytes: req,
        sufficient: avail >= req,
        warningMessage: null,
      };
    }
    return invoke<DiskSpaceCheck>('check_disk_space', { targetDir, estimatedBytes });
  },

  async startTranscodeBatch(request: ExportRequest): Promise<string[]> {
    if (!isTauriRuntime()) {
      return request.items.map((i) => i.taskId || crypto.randomUUID());
    }
    return invoke<string[]>('start_transcode_batch', { request });
  },

  async generatePreviewAssets(params: {
    filePath: string;
    fingerprint: string;
    durationSec: number;
  }): Promise<PreviewAssets> {
    if (!isTauriRuntime()) {
      return { thumbnailPath: null, spriteSheetPath: null };
    }
    return invoke<PreviewAssets>('generate_media_preview_assets', params);
  },

  async revealInFolder(path: string): Promise<void> {
    if (!isTauriRuntime()) {
      return;
    }
    return invoke<void>('reveal_in_folder', { path });
  },

  async openExternalUrl(url: string): Promise<void> {
    if (isTauriRuntime()) {
      await openUrl(url);
    } else {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  },

  async getCacheStats(): Promise<CacheStats> {
    if (!isTauriRuntime()) {
      return {
        cachedMediaCount: 10,
        exportedCount: 2,
        thumbnailCount: 10,
        dbPath: 'Web Demo Memory Cache',
      };
    }
    return invoke<CacheStats>('get_cache_stats');
  },

  async clearMediaCache(): Promise<CacheStats> {
    if (!isTauriRuntime()) {
      return {
        cachedMediaCount: 0,
        exportedCount: 0,
        thumbnailCount: 0,
        dbPath: 'Web Demo Memory Cache',
      };
    }
    return invoke<CacheStats>('clear_media_cache');
  },

  async saveVideoTrim(fingerprint: string, trimStart: number, trimEnd: number): Promise<void> {
    if (!isTauriRuntime()) {
      const map = readDemoTrims();
      map[fingerprint] = { trimStart, trimEnd };
      writeDemoTrims(map);
      return;
    }
    return invoke<void>('save_video_trim', { fingerprint, trimStart, trimEnd });
  },

  async clearVideoTrim(fingerprint: string): Promise<void> {
    if (!isTauriRuntime()) {
      const map = readDemoTrims();
      delete map[fingerprint];
      writeDemoTrims(map);
      return;
    }
    return invoke<void>('clear_video_trim', { fingerprint });
  },

  async getPsnStatus(): Promise<PsnCloudStatus> {
    if (!isTauriRuntime()) {
      return {
        connected: false,
        onlineId: null,
        accountId: null,
        tokenStoredInKeychain: false,
        lastSyncedAt: null,
        statusMessage: 'PSN 云端模块接口已预留，桌面端可将 NPSSO 凭证安全写入系统钥匙串。',
      };
    }
    return invoke<PsnCloudStatus>('get_psn_status');
  },

  async connectPsnNpsso(npsso: string): Promise<PsnCloudStatus> {
    if (!isTauriRuntime()) {
      return {
        connected: false,
        onlineId: null,
        accountId: null,
        tokenStoredInKeychain: true,
        lastSyncedAt: null,
        statusMessage: '演示模式已模拟保存 NPSSO 凭证，桌面端将加密写入 OS 钥匙串。',
      };
    }
    return invoke<PsnCloudStatus>('connect_psn_npsso', { npsso });
  },

  async disconnectPsn(): Promise<PsnCloudStatus> {
    if (!isTauriRuntime()) {
      return {
        connected: false,
        onlineId: null,
        accountId: null,
        tokenStoredInKeychain: false,
        lastSyncedAt: null,
        statusMessage: '已清除 PSN 凭证。',
      };
    }
    return invoke<PsnCloudStatus>('disconnect_psn');
  },

  async scanPsnCloud(): Promise<ScanResult> {
    if (!isTauriRuntime()) {
      const demo = buildDemoScanResult();
      return {
        ...demo,
        source: {
          ...demo.source,
          id: 'psn-cloud',
          name: 'PSN 云端 (14天)',
          kind: 'psnCloud',
          rootPath: 'psn://cloud/captures',
        },
      };
    }
    return invoke<ScanResult>('scan_psn_cloud');
  },

  async downloadPsnCapture(mediaId: string): Promise<string> {
    if (!isTauriRuntime()) {
      throw new Error('演示模式不支持真实云端下载。');
    }
    return invoke<string>('download_psn_capture', { mediaId });
  },

  async listenTranscodeProgress(
    handler: (event: TranscodeProgressEvent) => void
  ): Promise<UnlistenFn> {
    if (!isTauriRuntime()) {
      return () => {};
    }
    return listen<TranscodeProgressEvent>('transcode-progress', (e) => handler(e.payload));
  },

  async downloadAndSetupFfmpeg(): Promise<string> {
    if (!isTauriRuntime()) {
      throw new Error('当前为 Web 预览模式，请在桌面端应用中使用一键下载 FFmpeg。');
    }
    return invoke<string>('download_and_setup_ffmpeg');
  },

  async listenFfmpegDownloadProgress(
    handler: (event: FfmpegDownloadProgressEvent) => void
  ): Promise<UnlistenFn> {
    if (!isTauriRuntime()) {
      return () => {};
    }
    return listen<FfmpegDownloadProgressEvent>('ffmpeg-download-progress', (e) =>
      handler(e.payload)
    );
  },

  async consumePendingFfmpegVerify(): Promise<FfmpegVerifyResult | null> {
    if (!isTauriRuntime()) {
      return null;
    }
    return invoke<FfmpegVerifyResult | null>('consume_pending_ffmpeg_verify');
  },

  async relaunchApp(): Promise<void> {
    if (isTauriRuntime()) {
      await relaunch();
    } else {
      window.location.reload();
    }
  },
};
