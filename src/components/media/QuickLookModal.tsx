import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  FolderOpen,
  Loader2,
  Scissors,
  Trophy,
  X,
} from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { GlassButton } from '@/components/ui/GlassButton';
import { VideoTrimPanel } from '@/components/media/VideoTrimPanel';
import { tauriApi } from '@/services/tauriApi';
import { useMediaStore } from '@/stores/useMediaStore';
import {
  cn,
  formatCaptureDate,
  formatDuration,
  formatFileSize,
  formatResolutionFull,
  formatTrimBadgeDuration,
  getAssetUrl,
  getTrimRange,
} from '@/lib/utils';
import type { MediaItem } from '@/types/media';

interface QuickLookModalProps {
  item: MediaItem | null;
  index: number;
  total: number;
  onClose: () => void;
  onNavigate: (delta: number) => void;
  onExportItem: (item: MediaItem) => void;
  onTrimModeChange?: (open: boolean) => void;
}

export const QuickLookModal: React.FC<QuickLookModalProps> = ({
  item,
  index,
  total,
  onClose,
  onNavigate,
  onExportItem,
  onTrimModeChange,
}) => {
  const isRemotePsn = Boolean(item?.filePath.startsWith('psn://'));
  const mediaSrc =
    item && !isRemotePsn
      ? getAssetUrl(item.filePath) ?? getAssetUrl(item.thumbnailPath)
      : null;
  const posterSrc = item ? getAssetUrl(item.thumbnailPath) : null;
  const isSvgDemo = Boolean(posterSrc?.startsWith('data:image/svg+xml'));
  const videoRef = useRef<HTMLVideoElement>(null);
  const spriteRequestedRef = useRef<string | null>(null);

  const [videoDecodeIssue, setVideoDecodeIssue] = useState<'black-screen' | 'error' | null>(null);
  const [isDownloadingCloud, setIsDownloadingCloud] = useState(false);
  const [cloudError, setCloudError] = useState<string | null>(null);

  const [trimOpen, setTrimOpen] = useState(false);
  const [videoDuration, setVideoDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [draftStart, setDraftStart] = useState(0);
  const [draftEnd, setDraftEnd] = useState(0);
  const [isDirty, setIsDirty] = useState(false);

  const updateItemFilePath = useMediaStore((s) => s.updateItemFilePath);
  const updatePreviewAssets = useMediaStore((s) => s.updatePreviewAssets);
  const saveVideoTrim = useMediaStore((s) => s.saveVideoTrim);
  const clearVideoTrim = useMediaStore((s) => s.clearVideoTrim);

  const savedTrimRange = item ? getTrimRange(item) : null;
  const effectiveDuration =
    videoDuration > 0 ? videoDuration : Math.max(item?.durationSec ?? 0, 0);

  useEffect(() => {
    onTrimModeChange?.(trimOpen);
  }, [trimOpen, onTrimModeChange]);

  // Reset trim state & hydrate saved range whenever active item changes
  useEffect(() => {
    setVideoDecodeIssue(null);
    setCloudError(null);
    setTrimOpen(false);
    setIsDirty(false);
    setIsPlaying(false);
    setCurrentTime(0);

    const dur = Math.max(item?.durationSec ?? 0, 0);
    setVideoDuration(dur);
    if (item && item.mediaType === 'video') {
      const existing = getTrimRange(item);
      setDraftStart(existing?.start ?? 0);
      setDraftEnd(existing?.end ?? dur);
    } else {
      setDraftStart(0);
      setDraftEnd(0);
    }

    if (!item || !item.filePath.startsWith('psn://')) {
      setIsDownloadingCloud(false);
      return;
    }

    let cancelled = false;
    setIsDownloadingCloud(true);
    tauriApi
      .downloadPsnCapture(item.id)
      .then((localPath) => {
        if (!cancelled) {
          updateItemFilePath(item.id, localPath);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setCloudError(
            typeof err === 'string' ? err : err instanceof Error ? err.message : '缓冲云端媒体失败'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setIsDownloadingCloud(false);
      });

    return () => {
      cancelled = true;
    };
  }, [item?.id, item?.filePath, updateItemFilePath]);

  // Opportunistically generate keyframe sprite strip when opening trim panel on local videos
  useEffect(() => {
    if (
      !trimOpen ||
      !item ||
      item.mediaType !== 'video' ||
      item.spriteSheetPath ||
      isSvgDemo ||
      isRemotePsn ||
      spriteRequestedRef.current === item.id
    ) {
      return;
    }
    spriteRequestedRef.current = item.id;
    const targetId = item.id;
    tauriApi
      .generatePreviewAssets({
        filePath: item.filePath,
        fingerprint: item.fingerprint,
        durationSec: effectiveDuration || item.durationSec || 0,
      })
      .then((assets) => {
        if (assets.thumbnailPath || assets.spriteSheetPath) {
          updatePreviewAssets(targetId, assets.thumbnailPath, assets.spriteSheetPath);
        }
      })
      .catch(() => {
        // Fallback gradient timeline remains visible
      });
  }, [trimOpen, item, isSvgDemo, isRemotePsn, effectiveDuration, updatePreviewAssets]);

  const persistCurrentRange = useCallback(
    async (start: number, end: number): Promise<{ trimStart: number | null; trimEnd: number | null }> => {
      if (!item || item.mediaType !== 'video') {
        return { trimStart: null, trimEnd: null };
      }
      const dur = effectiveDuration;
      if (end <= start + 0.05) {
        return { trimStart: null, trimEnd: null };
      }
      const isFull = start <= 0.05 && dur > 0 && Math.abs(dur - end) <= 0.05;
      if (isFull) {
        await clearVideoTrim(item.id);
        setIsDirty(false);
        return { trimStart: null, trimEnd: null };
      }
      await saveVideoTrim(item.id, Number(start.toFixed(2)), Number(end.toFixed(2)));
      setIsDirty(false);
      return { trimStart: Number(start.toFixed(2)), trimEnd: Number(end.toFixed(2)) };
    },
    [item, effectiveDuration, clearVideoTrim, saveVideoTrim]
  );

  const flushTrimIfDirty = useCallback(async () => {
    if (!isDirty || !item || item.mediaType !== 'video') return;
    await persistCurrentRange(draftStart, draftEnd);
  }, [isDirty, item, draftStart, draftEnd, persistCurrentRange]);

  const handleClose = useCallback(() => {
    void flushTrimIfDirty();
    setTrimOpen(false);
    onClose();
  }, [flushTrimIfDirty, onClose]);

  const handleNavigate = useCallback(
    (delta: number) => {
      void flushTrimIfDirty();
      setTrimOpen(false);
      onNavigate(delta);
    },
    [flushTrimIfDirty, onNavigate]
  );

  const handleToggleTrimPanel = useCallback(() => {
    if (!item || item.mediaType !== 'video') return;
    if (trimOpen) {
      void flushTrimIfDirty();
      setTrimOpen(false);
      return;
    }
    const dur = effectiveDuration;
    const existing = getTrimRange(item);
    setDraftStart(existing?.start ?? 0);
    setDraftEnd(existing?.end ?? dur);
    setIsDirty(false);
    setTrimOpen(true);
  }, [item, trimOpen, effectiveDuration, flushTrimIfDirty]);

  const handleSeek = useCallback((time: number) => {
    setCurrentTime(time);
    const el = videoRef.current;
    if (el && Number.isFinite(time)) {
      el.currentTime = time;
    }
  }, []);

  const handleChangeRange = useCallback(
    (start: number, end: number, seekTo: number) => {
      setDraftStart(start);
      setDraftEnd(end);
      setIsDirty(true);
      handleSeek(seekTo);
    },
    [handleSeek]
  );

  const handleTogglePlay = useCallback(() => {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) {
      if (el.currentTime < draftStart || el.currentTime >= draftEnd - 0.05) {
        el.currentTime = draftStart;
        setCurrentTime(draftStart);
      }
      void el.play().catch(() => {});
    } else {
      el.pause();
    }
  }, [draftStart, draftEnd]);

  const handleSaveTrim = useCallback(async () => {
    await persistCurrentRange(draftStart, draftEnd);
    setTrimOpen(false);
  }, [persistCurrentRange, draftStart, draftEnd]);

  const handleResetTrim = useCallback(async () => {
    if (!item) return;
    const dur = effectiveDuration;
    setDraftStart(0);
    setDraftEnd(dur);
    setIsDirty(false);
    handleSeek(0);
    await clearVideoTrim(item.id);
  }, [item, effectiveDuration, handleSeek, clearVideoTrim]);

  const handleExportClip = useCallback(async () => {
    if (!item) return;
    const saved = await persistCurrentRange(draftStart, draftEnd);
    setTrimOpen(false);
    onExportItem({ ...item, trimStart: saved.trimStart, trimEnd: saved.trimEnd });
  }, [item, persistCurrentRange, draftStart, draftEnd, onExportItem]);

  // Local keyboard handling while trim panel is open (Space plays trimmed range, Esc closes trim panel)
  useEffect(() => {
    if (!item || !trimOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePlay();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        void flushTrimIfDirty();
        setTrimOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [item, trimOpen, handleTogglePlay, flushTrimIfDirty]);

  const checkVideoDimensions = (e: React.SyntheticEvent<HTMLVideoElement>) => {
    const el = e.currentTarget;
    if (Number.isFinite(el.duration) && el.duration > 0) {
      setVideoDuration(el.duration);
      if (!isDirty && item) {
        const existing = getTrimRange({ ...item, durationSec: el.duration });
        setDraftStart(existing?.start ?? 0);
        setDraftEnd(existing?.end ?? el.duration);
      }
    }
    if (el.videoWidth === 0 || el.videoHeight === 0) {
      setVideoDecodeIssue('black-screen');
    } else {
      setVideoDecodeIssue(null);
    }
  };

  const handleTimeUpdate = (e: React.SyntheticEvent<HTMLVideoElement>) => {
    const el = e.currentTarget;
    const t = el.currentTime;
    setCurrentTime(t);
    if (trimOpen && !el.paused && draftEnd > draftStart + 0.05 && t >= draftEnd) {
      el.pause();
      el.currentTime = draftEnd;
      setCurrentTime(draftEnd);
    }
  };

  return (
    <AnimatePresence>
      {item && (
        <motion.div
          key="quicklook-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2, ease: 'easeOut' }}
          onClick={handleClose}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-6 backdrop-blur-md"
        >
          {/* Previous / Next floating buttons */}
          {total > 1 && (
            <>
              <button
                type="button"
                aria-label="上一项"
                onClick={(e) => {
                  e.stopPropagation();
                  handleNavigate(-1);
                }}
                className="apple-glass-float apple-pressable fixed left-5 top-1/2 z-50 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full text-white/85 hover:text-white"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
              <button
                type="button"
                aria-label="下一项"
                onClick={(e) => {
                  e.stopPropagation();
                  handleNavigate(1);
                }}
                className="apple-glass-float apple-pressable fixed right-5 top-1/2 z-50 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full text-white/85 hover:text-white"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            </>
          )}

          {/* Quick Look panel */}
          <motion.div
            key="quicklook-panel"
            initial={{ opacity: 0, scale: 0.94, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.94, y: 12 }}
            transition={{ type: 'spring', bounce: 0, duration: 0.3 }}
            onClick={(e) => e.stopPropagation()}
            className="apple-glass-card flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-[20px]"
          >
            {/* Header bar */}
            <div className="flex items-center justify-between gap-4 border-b border-white/[0.08] px-5 py-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="truncate text-[14px] font-semibold tracking-[-0.01em] text-[#F5F5F7]">
                    {item.fileName}
                  </h2>
                  {item.isHdr && <Badge tone="blue">HDR</Badge>}
                  {item.isTrophyClip && (
                    <Badge tone="amber">
                      <Trophy className="h-2.5 w-2.5" />
                      奖杯
                    </Badge>
                  )}
                  {savedTrimRange && (
                    <Badge tone="amber">
                      <Scissors className="h-2.5 w-2.5" />
                      {formatTrimBadgeDuration(savedTrimRange.duration)}
                    </Badge>
                  )}
                  {item.isExported && (
                    <Badge tone="green">{item.mediaType === 'video' ? '已转 MP4' : '已导出'}</Badge>
                  )}
                </div>
                <p className="mt-0.5 text-[11px] text-white/45 tabular-nums">
                  {item.gameName} · {index + 1} / {total}
                </p>
              </div>

              <div className="flex items-center gap-2">
                <GlassButton
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    void (async () => {
                      if (isDirty) {
                        const saved = await persistCurrentRange(draftStart, draftEnd);
                        setTrimOpen(false);
                        onExportItem({ ...item, trimStart: saved.trimStart, trimEnd: saved.trimEnd });
                      } else {
                        setTrimOpen(false);
                        onExportItem(item);
                      }
                    })();
                  }}
                >
                  <Download className="h-3.5 w-3.5" />
                  {item.mediaType === 'video' ? '导出为 MP4' : '导出图片'}
                </GlassButton>
                <GlassButton
                  variant="secondary"
                  size="sm"
                  disabled={isRemotePsn}
                  title={isRemotePsn ? '云端原文件缓冲完成后可定位' : '在文件夹中显示'}
                  onClick={() => void tauriApi.revealInFolder(item.filePath)}
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  在文件夹中显示
                </GlassButton>
                <GlassButton variant="ghost" size="icon" onClick={handleClose} aria-label="关闭预览">
                  <X className="h-4 w-4" />
                </GlassButton>
              </div>
            </div>

            {/* Main viewport */}
            <div className="relative flex flex-1 items-center justify-center overflow-hidden bg-black/80">
              {item.mediaType === 'video' && !isSvgDemo && mediaSrc ? (
                <video
                  ref={videoRef}
                  key={item.id}
                  src={mediaSrc}
                  poster={posterSrc ?? undefined}
                  controls
                  autoPlay={!trimOpen}
                  playsInline
                  onLoadedMetadata={checkVideoDimensions}
                  onCanPlay={checkVideoDimensions}
                  onPlaying={() => setIsPlaying(true)}
                  onPause={() => setIsPlaying(false)}
                  onEnded={() => setIsPlaying(false)}
                  onTimeUpdate={handleTimeUpdate}
                  onError={() => setVideoDecodeIssue('error')}
                  className={cn(
                    'w-full bg-black object-contain transition-[max-height] duration-200',
                    trimOpen ? 'max-h-[52vh]' : 'max-h-[68vh]'
                  )}
                />
              ) : (
                <img
                  key={item.id}
                  src={posterSrc ?? mediaSrc ?? ''}
                  alt={item.fileName}
                  className={cn(
                    'w-full object-contain transition-[max-height] duration-200',
                    trimOpen ? 'max-h-[52vh]' : 'max-h-[68vh]'
                  )}
                />
              )}
              {item.mediaType === 'video' && !isSvgDemo && videoDecodeIssue && (
                <div className="absolute bottom-4 left-1/2 z-10 flex max-w-lg -translate-x-1/2 items-start gap-2.5 rounded-[14px] border border-[#FFD60A]/30 bg-black/75 px-4 py-3 text-[12px] text-white/90 backdrop-blur-xl">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#FFD60A]" />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="font-medium text-white">
                      {videoDecodeIssue === 'black-screen'
                        ? '当前 WebView 无法解码视频画面（可能仅有声音）'
                        : '当前 WebView 无法直接播放此视频'}
                    </div>
                    <p className="text-[11px] leading-relaxed text-white/65">
                      这通常是因为内置 WebView 缺少 HEVC 10-bit HDR 硬解支持，而非文件损坏。请使用系统播放器（如「电影和电视」/ QuickTime / MPV）打开核验。
                    </p>
                  </div>
                  <GlassButton
                    variant="secondary"
                    size="sm"
                    onClick={() => void tauriApi.revealInFolder(item.filePath)}
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    在文件夹中显示
                  </GlassButton>
                </div>
              )}
              {isDownloadingCloud && (
                <div className="pointer-events-none absolute bottom-4 inline-flex items-center gap-2 rounded-full border border-white/15 bg-black/75 px-4 py-1.5 text-[12px] text-white/90 backdrop-blur-md">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0A84FF]" />
                  正在从 PSN 云端缓冲原文件…
                </div>
              )}
              {cloudError && !isDownloadingCloud && (
                <div className="absolute bottom-4 rounded-full border border-[#FF453A]/35 bg-black/80 px-4 py-1.5 text-[12px] text-[#FF8A84] backdrop-blur-md">
                  {cloudError}
                </div>
              )}
              {item.mediaType === 'video' && isSvgDemo && (
                <div className="pointer-events-none absolute bottom-4 rounded-full border border-white/15 bg-black/65 px-3.5 py-1.5 text-[12px] text-white/80 backdrop-blur-md">
                  演示媒体预览 · 可点击下方「裁剪」体验区间保存与批量导出
                </div>
              )}
            </div>

            {/* Expandable QuickTime-style trim panel */}
            <AnimatePresence initial={false}>
              {item.mediaType === 'video' && trimOpen && effectiveDuration > 0 && (
                <motion.div
                  key="quicklook-trim-panel"
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.2, ease: 'easeOut' }}
                  className="overflow-hidden"
                >
                  <VideoTrimPanel
                    item={item}
                    duration={effectiveDuration}
                    currentTime={currentTime}
                    isPlaying={isPlaying}
                    draftStart={draftStart}
                    draftEnd={draftEnd}
                    hasSavedTrim={Boolean(savedTrimRange)}
                    onChangeRange={handleChangeRange}
                    onSeek={handleSeek}
                    onTogglePlay={handleTogglePlay}
                    onSave={() => void handleSaveTrim()}
                    onReset={() => void handleResetTrim()}
                    onExportClip={() => void handleExportClip()}
                  />
                </motion.div>
              )}
            </AnimatePresence>

            {/* Bottom metadata strip + trim trigger */}
            <div className="flex flex-wrap items-center justify-between gap-4 border-t border-white/[0.08] bg-white/[0.02] px-5 py-2.5 text-[12px] text-white/60 tabular-nums">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
                {item.mediaType === 'video' && (
                  <GlassButton
                    variant={trimOpen ? 'primary' : 'secondary'}
                    size="sm"
                    title="裁剪视频片段"
                    disabled={effectiveDuration <= 0}
                    onClick={handleToggleTrimPanel}
                  >
                    <Scissors className="h-3.5 w-3.5" />
                    裁剪
                    {savedTrimRange && !trimOpen && (
                      <span className="ml-0.5 rounded bg-[#FFD60A]/25 px-1 py-[1px] font-mono text-[10px] font-semibold text-[#FFE566]">
                        {formatTrimBadgeDuration(savedTrimRange.duration)}
                      </span>
                    )}
                  </GlassButton>
                )}
                <span>分辨率：<strong className="font-medium text-white/90">{formatResolutionFull(item.width, item.height)}</strong></span>
                {item.fps && <span>帧率：<strong className="font-medium text-white/90">{Math.round(item.fps)} fps</strong></span>}
                {item.mediaType === 'video' && (
                  <span>时长：<strong className="font-medium text-white/90">{formatDuration(item.durationSec)}</strong></span>
                )}
                <span>大小：<strong className="font-medium text-white/90">{formatFileSize(item.fileSize)}</strong></span>
                <span>拍摄：<strong className="font-medium text-white/90">{formatCaptureDate(item.capturedAt)}</strong></span>
              </div>
              <span className="text-[11px] text-white/35">
                {trimOpen ? 'Space 试播区间 · Esc 收起裁剪' : 'Space 关闭 · ← / → 切换'}
              </span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
