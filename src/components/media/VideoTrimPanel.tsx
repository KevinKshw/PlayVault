import React, { useCallback, useRef, useState } from 'react';
import { Check, Download, Pause, Play, RotateCcw } from 'lucide-react';
import { GlassButton } from '@/components/ui/GlassButton';
import { cn, formatTrimTime, getAssetUrl } from '@/lib/utils';
import type { MediaItem } from '@/types/media';

interface VideoTrimPanelProps {
  item: MediaItem;
  duration: number;
  currentTime: number;
  isPlaying: boolean;
  draftStart: number;
  draftEnd: number;
  hasSavedTrim: boolean;
  onChangeRange: (start: number, end: number, seekTo: number) => void;
  onSeek: (time: number) => void;
  onTogglePlay: () => void;
  onSave: () => void;
  onReset: () => void;
  onExportClip: () => void;
}

type DragMode = 'start' | 'end' | 'seek' | null;

const MIN_SPAN_SEC = 0.5;
const TICK_COUNT = 24;

export const VideoTrimPanel: React.FC<VideoTrimPanelProps> = ({
  item,
  duration,
  currentTime,
  isPlaying,
  draftStart,
  draftEnd,
  hasSavedTrim,
  onChangeRange,
  onSeek,
  onTogglePlay,
  onSave,
  onReset,
  onExportClip,
}) => {
  const trackRef = useRef<HTMLDivElement>(null);
  const [dragMode, setDragMode] = useState<DragMode>(null);

  const safeDuration = Math.max(duration, 0.1);
  const minSpan = Math.min(MIN_SPAN_SEC, safeDuration);
  const clampedStart = Math.max(0, Math.min(draftStart, safeDuration - minSpan));
  const clampedEnd = Math.max(clampedStart + minSpan, Math.min(draftEnd, safeDuration));
  const trimmedDuration = Math.max(0, clampedEnd - clampedStart);

  const startPct = (clampedStart / safeDuration) * 100;
  const endPct = (clampedEnd / safeDuration) * 100;
  const playheadPct = Math.max(0, Math.min(100, (currentTime / safeDuration) * 100));

  const spriteUrl = getAssetUrl(item.spriteSheetPath);
  const isAtFullRange = clampedStart <= 0.05 && Math.abs(safeDuration - clampedEnd) <= 0.05;

  const clientXToTime = useCallback(
    (clientX: number): number => {
      const rect = trackRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0) return 0;
      const ratio = (clientX - rect.left) / rect.width;
      return Math.max(0, Math.min(safeDuration, ratio * safeDuration));
    },
    [safeDuration]
  );

  const applyDrag = useCallback(
    (mode: DragMode, clientX: number) => {
      if (!mode) return;
      const t = clientXToTime(clientX);
      if (mode === 'start') {
        const nextStart = Math.max(0, Math.min(t, clampedEnd - minSpan));
        onChangeRange(nextStart, clampedEnd, nextStart);
      } else if (mode === 'end') {
        const nextEnd = Math.min(safeDuration, Math.max(t, clampedStart + minSpan));
        onChangeRange(clampedStart, nextEnd, nextEnd);
      } else if (mode === 'seek') {
        onSeek(t);
      }
    },
    [clientXToTime, clampedEnd, clampedStart, minSpan, onChangeRange, onSeek, safeDuration]
  );

  const beginDrag = (mode: Exclude<DragMode, null>) => (e: React.PointerEvent<HTMLElement>) => {
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDragMode(mode);
    applyDrag(mode, e.clientX);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (!dragMode) return;
    e.stopPropagation();
    applyDrag(dragMode, e.clientX);
  };

  const endDrag = (e: React.PointerEvent<HTMLElement>) => {
    if (!dragMode) return;
    e.stopPropagation();
    setDragMode(null);
  };

  return (
    <div className="border-t border-white/[0.08] bg-[#131317]/95 px-5 py-3.5 backdrop-blur-xl">
      {/* Filmstrip Trim Timeline */}
      <div
        ref={trackRef}
        onPointerDown={beginDrag('seek')}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        className="relative h-12 w-full cursor-pointer select-none touch-none overflow-hidden rounded-[10px] border border-white/[0.1] bg-[#19191F]"
      >
        {/* Background: 10-frame sprite sheet filmstrip or subtle dark gradient ticks */}
        {spriteUrl ? (
          <div className="pointer-events-none flex h-full w-full">
            {Array.from({ length: 10 }).map((_, idx) => (
              <div
                key={idx}
                className="h-full flex-1 bg-no-repeat"
                style={{
                  backgroundImage: `url("${spriteUrl}")`,
                  backgroundSize: '1000% 100%',
                  backgroundPosition: `${(idx / 9) * 100}% 0%`,
                }}
              />
            ))}
          </div>
        ) : (
          <div className="pointer-events-none relative flex h-full w-full items-center justify-between bg-gradient-to-r from-white/[0.03] via-white/[0.07] to-white/[0.03] px-2">
            {Array.from({ length: TICK_COUNT }).map((_, idx) => (
              <span
                key={idx}
                className={cn(
                  'w-px rounded-full bg-white/15',
                  idx % 4 === 0 ? 'h-5 bg-white/28' : 'h-2.5'
                )}
              />
            ))}
          </div>
        )}

        {/* Dimmed outside regions */}
        <div
          className="pointer-events-none absolute inset-y-0 left-0 bg-black/68"
          style={{ width: `${startPct}%` }}
        />
        <div
          className="pointer-events-none absolute inset-y-0 right-0 bg-black/68"
          style={{ width: `${Math.max(0, 100 - endPct)}%` }}
        />

        {/* Highlighted selection frame */}
        <div
          className="pointer-events-none absolute inset-y-0 border-y-2 border-[#FFD60A] shadow-[inset_0_0_0_1px_rgba(255,214,10,0.2)]"
          style={{
            left: `${startPct}%`,
            width: `${Math.max(0, endPct - startPct)}%`,
          }}
        />

        {/* Left handle (Start / 入点) */}
        <div
          role="slider"
          aria-label="裁剪入点"
          aria-valuemin={0}
          aria-valuemax={Number(safeDuration.toFixed(1))}
          aria-valuenow={Number(clampedStart.toFixed(1))}
          tabIndex={0}
          onPointerDown={beginDrag('start')}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          className="absolute inset-y-0 z-20 flex w-3.5 -translate-x-1/2 cursor-ew-resize items-center justify-center rounded-l-[6px] bg-[#FFD60A] shadow-[0_0_12px_rgba(255,214,10,0.45)] transition-transform active:scale-x-110"
          style={{ left: `${startPct}%` }}
        >
          <span className="h-5 w-[2px] rounded-full bg-black/70" />
        </div>

        {/* Right handle (End / 出点) */}
        <div
          role="slider"
          aria-label="裁剪出点"
          aria-valuemin={0}
          aria-valuemax={Number(safeDuration.toFixed(1))}
          aria-valuenow={Number(clampedEnd.toFixed(1))}
          tabIndex={0}
          onPointerDown={beginDrag('end')}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          className="absolute inset-y-0 z-20 flex w-3.5 -translate-x-1/2 cursor-ew-resize items-center justify-center rounded-r-[6px] bg-[#FFD60A] shadow-[0_0_12px_rgba(255,214,10,0.45)] transition-transform active:scale-x-110"
          style={{ left: `${endPct}%` }}
        >
          <span className="h-5 w-[2px] rounded-full bg-black/70" />
        </div>

        {/* Live playhead hairline */}
        <div
          className="pointer-events-none absolute inset-y-0 z-10 w-[2px] -translate-x-1/2 bg-white shadow-[0_0_8px_rgba(255,255,255,0.8)]"
          style={{ left: `${playheadPct}%` }}
        />
      </div>

      {/* Readout & action controls row */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 text-[12px] text-white/70 tabular-nums">
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? '暂停试播' : '试播裁剪片段'}
            title={isPlaying ? '暂停 (Space)' : '试播区间 (Space)'}
            className="apple-pressable flex h-8 w-8 items-center justify-center rounded-full border border-white/[0.14] bg-white/[0.08] text-white hover:bg-white/[0.14]"
          >
            {isPlaying ? (
              <Pause className="h-3.5 w-3.5" fill="currentColor" />
            ) : (
              <Play className="ml-0.5 h-3.5 w-3.5" fill="currentColor" />
            )}
          </button>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>
              入点：<strong className="font-mono font-medium text-[#FFE566]">{formatTrimTime(clampedStart)}</strong>
            </span>
            <span>
              出点：<strong className="font-mono font-medium text-[#FFE566]">{formatTrimTime(clampedEnd)}</strong>
            </span>
            <span>
              裁剪后时长：<strong className="font-mono font-semibold text-white">{formatTrimTime(trimmedDuration)}</strong>
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <GlassButton
            variant="ghost"
            size="sm"
            disabled={isAtFullRange && !hasSavedTrim}
            onClick={onReset}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            重置
          </GlassButton>
          <GlassButton variant="secondary" size="sm" onClick={onExportClip}>
            <Download className="h-3.5 w-3.5" />
            直接导出此片段
          </GlassButton>
          <GlassButton variant="primary" size="sm" onClick={onSave}>
            <Check className="h-3.5 w-3.5" />
            保存裁剪
          </GlassButton>
        </div>
      </div>
    </div>
  );
};
