export type MediaType = 'screenshot' | 'video';

export type SourceKind = 'usbDrive' | 'localFolder' | 'psnCloud';

export type ExportPreset = 'sdrCompatible' | 'hdrMaster' | 'fastShare1080p';

export type ImageExportPreset =
  | 'original_copy'
  | 'image_lossless_png'
  | 'image_social_jpg'
  | 'image_webp';

export type FilterCategory = 'all' | 'screenshot' | 'video' | 'trophy' | 'unexported' | 'trimmed';

export type SortOption = 'date' | 'name' | 'size' | 'duration';

export type SortOrder = 'asc' | 'desc';

export type GridDensity = 'compact' | 'comfortable' | 'large';

export interface MediaSourceInfo {
  id: string;
  name: string;
  kind: SourceKind;
  rootPath: string;
  hasPs5Structure: boolean;
  totalBytes: number;
  availableBytes: number;
  isRemovable: boolean;
  itemCount?: number | null;
}

export interface MediaItem {
  id: string;
  fingerprint: string;
  sourceId: string;
  filePath: string;
  fileName: string;
  extension: string;
  mediaType: MediaType;
  gameName: string;
  capturedAt: string;
  fileSize: number;
  width?: number | null;
  height?: number | null;
  durationSec?: number | null;
  fps?: number | null;
  isHdr: boolean;
  codec?: string | null;
  isTrophyClip: boolean;
  isDuplicate: boolean;
  duplicateOfId?: string | null;
  isExported: boolean;
  exportedMp4Path?: string | null;
  thumbnailPath?: string | null;
  spriteSheetPath?: string | null;
  trimStart?: number | null;
  trimEnd?: number | null;
  /** Optional demo-only artwork URL (not emitted by Rust) */
  demoAccent?: string;
}

export interface ScanResult {
  source: MediaSourceInfo;
  items: MediaItem[];
  games: string[];
  duplicateCount: number;
  scannedAt: string;
}

export interface FfmpegStatus {
  available: boolean;
  ffmpegPath?: string | null;
  ffprobePath?: string | null;
  version?: string | null;
  downloadUrl: string;
  installHint: string;
}

export interface HardwareEncoder {
  id: string;
  name: string;
  codec: string;
  vendor: string;
  supportsHdr: boolean;
  recommended: boolean;
  available: boolean;
}

export interface ExportItemInput {
  taskId?: string;
  mediaId: string;
  fingerprint: string;
  filePath: string;
  fileName: string;
  gameName: string;
  capturedAt: string;
  fileSize: number;
  width?: number | null;
  height?: number | null;
  durationSec?: number | null;
  isHdr: boolean;
  mediaType: MediaType;
  extension?: string;
  trimStart?: number | null;
  trimEnd?: number | null;
}

export interface ExportRequest {
  items: ExportItemInput[];
  outputDir: string;
  namingTemplate: string;
  preset: ExportPreset;
  imagePreset?: ImageExportPreset;
  encoderId: string;
  maxConcurrency: number;
  clearTrimOnSuccess?: boolean;
}

export type TranscodeStatus =
  | 'queued'
  | 'running'
  | 'verifying'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface TranscodeProgressEvent {
  taskId: string;
  mediaId: string;
  fileName: string;
  status: TranscodeStatus;
  progress: number;
  speed?: string | null;
  etaSec?: number | null;
  outputPath?: string | null;
  verified?: boolean | null;
  error?: string | null;
}

export interface TranscodeTask {
  taskId: string;
  mediaId: string;
  fingerprint: string;
  filePath: string;
  fileName: string;
  gameName: string;
  capturedAt: string;
  fileSize: number;
  width?: number | null;
  height?: number | null;
  durationSec?: number | null;
  isHdr: boolean;
  mediaType: MediaType;
  extension: string;
  trimStart?: number | null;
  trimEnd?: number | null;
  clearTrimOnSuccess?: boolean;
  outputDir: string;
  namingTemplate: string;
  preset: ExportPreset;
  imagePreset: ImageExportPreset;
  encoderId: string;
  status: TranscodeStatus;
  progress: number;
  speed?: string | null;
  etaSec?: number | null;
  outputPath?: string | null;
  verified?: boolean | null;
  error?: string | null;
  createdAt: number;
}

export interface DiskSpaceCheck {
  targetPath: string;
  availableBytes: number;
  estimatedRequiredBytes: number;
  sufficient: boolean;
  warningMessage?: string | null;
}

export interface CacheStats {
  cachedMediaCount: number;
  exportedCount: number;
  thumbnailCount: number;
  dbPath: string;
}

export interface PsnCloudStatus {
  connected: boolean;
  onlineId?: string | null;
  accountId?: string | null;
  tokenStoredInKeychain: boolean;
  lastSyncedAt?: string | null;
  statusMessage: string;
}

export interface PreviewAssets {
  thumbnailPath?: string | null;
  spriteSheetPath?: string | null;
}

export type FfmpegDownloadStage =
  | 'idle'
  | 'downloading'
  | 'extracting'
  | 'configuring'
  | 'completed'
  | 'error';

export interface FfmpegDownloadProgressEvent {
  stage: Exclude<FfmpegDownloadStage, 'idle'>;
  progress: number;
  downloadedBytes: number;
  totalBytes?: number | null;
  message: string;
  installedPath?: string | null;
  error?: string | null;
}

export interface FfmpegVerifyResult {
  success: boolean;
  ffmpegVersion?: string | null;
  ffprobeVersion?: string | null;
  ffmpegPath?: string | null;
  ffprobePath?: string | null;
  encoders: HardwareEncoder[];
  errorSummary?: string | null;
}
