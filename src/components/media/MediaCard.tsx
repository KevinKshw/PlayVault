import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, CheckCircle2, Copy, Play, Scissors, Trophy } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import {
  cn,
  formatDuration,
  formatResolutionLabel,
  formatTrimBadgeDuration,
  getAssetUrl,
  getTrimRange,
} from '@/lib/utils';
import type { MediaItem } from '@/types/media';

interface MediaCardProps {
  item: MediaItem;
  selected: boolean;
  focused: boolean;
  onClick: (e: React.MouseEvent, item: MediaItem) => void;
  onDoubleClick: (item: MediaItem) => void;
  onToggleCheckbox: (e: React.MouseEvent, item: MediaItem) => void;
}

export const MediaCard: React.FC<MediaCardProps> = ({
  item,
  selected,
  focused,
  onClick,
  onDoubleClick,
  onToggleCheckbox,
}) => {
  const isVideo = item.mediaType === 'video';
  const resLabel = formatResolutionLabel(item.width, item.height);
  const fpsLabel = item.fps && item.fps >= 55 ? '60fps' : item.fps ? `${Math.round(item.fps)}fps` : null;
  const trimRange = getTrimRange(item);

  const thumbUrl = getAssetUrl(item.thumbnailPath) ?? (!isVideo ? getAssetUrl(item.filePath) : null);
  const spriteUrl = getAssetUrl(item.spriteSheetPath);
  const videoUrl = isVideo && !spriteUrl ? getAssetUrl(item.filePath) : null;

  const [hovered, setHovered] = useState(false);
  const [scrubRatio, setScrubRatio] = useState(0);
  const rafRef = useRef<number | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isVideo || !cardRef.current) return;
      const rect = cardRef.current.getBoundingClientRect();
      const rawRatio = (e.clientX - rect.left) / Math.max(rect.width, 1);
      const clamped = Math.max(0, Math.min(1, rawRatio));

      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(() => {
        setScrubRatio(clamped);
        if (videoRef.current && item.durationSec && Number.isFinite(videoRef.current.duration)) {
          videoRef.current.currentTime = clamped * videoRef.current.duration;
        }
      });
    },
    [isVideo, item.durationSec]
  );

  const spriteIndex = Math.min(9, Math.floor(scrubRatio * 10));
  const scrubTimeSec = (item.durationSec ?? 0) * scrubRatio;

  return (
    <div
      ref={cardRef}
      role="button"
      tabIndex={0}
      onClick={(e) => onClick(e, item)}
      onDoubleClick={() => onDoubleClick(item)}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => {
        setHovered(false);
        setScrubRatio(0);
      }}
      onPointerMove={handlePointerMove}
      className={cn(
        'group relative aspect-video w-full cursor-pointer overflow-hidden rounded-[14px] bg-[#161619] transition-transform duration-200 ease-out focus-visible:outline-none',
        selected
          ? 'ring-2 ring-[#0A84FF] ring-offset-2 ring-offset-[#0C0C0E]'
          : focused
          ? 'ring-1 ring-white/40 ring-offset-2 ring-offset-[#0C0C0E]'
          : 'ring-1 ring-white/[0.08] hover:ring-white/20',
        hovered && !selected && 'scale-[1.015]'
      )}
    >
      {/* Thumbnail / Video fallback poster */}
      {thumbUrl ? (
        <img
          src={thumbUrl}
          alt={item.fileName}
          loading="lazy"
          draggable={false}
          className={cn(
            'h-full w-full object-cover transition-transform duration-300 ease-out',
            hovered && 'scale-[1.04]'
          )}
        />
      ) : videoUrl ? (
        <video
          ref={videoRef}
          src={videoUrl}
          muted
          playsInline
          preload="metadata"
          className="h-full w-full object-cover"
        />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-[#1C1C22] to-[#121216] p-3 text-center">
          <Play className="mb-1.5 h-6 w-6 text-white/25" strokeWidth={1.6} />
          <span className="line-clamp-1 text-[11px] font-medium text-white/45">{item.gameName}</span>
        </div>
      )}

      {/* Hover sprite-sheet scrubbing layer (10-frame horizontal strip) */}
      {isVideo && hovered && spriteUrl && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-no-repeat"
          style={{
            backgroundImage: `url("${spriteUrl}")`,
            backgroundSize: '1000% 100%',
            backgroundPosition: `${(spriteIndex / 9) * 100}% 0%`,
          }}
        />
      )}

      {/* Hover subtle vignette scrim so badges stay crisp over bright frames */}
      <div
        className={cn(
          'pointer-events-none absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-black/45 transition-opacity duration-200',
          hovered || selected ? 'opacity-100' : 'opacity-0'
        )}
      />

      {/* Minimal resting indicators (always clean) */}
      {isVideo && !hovered && (
        <div className="pointer-events-none absolute bottom-2 right-2 rounded-[6px] bg-black/60 px-1.5 py-[2px] text-[10px] font-semibold text-white/95 backdrop-blur-md tabular-nums">
          {formatDuration(item.durationSec)}
        </div>
      )}

      {item.isExported && !hovered && (
        <div
          title={isVideo ? '已导出 MP4' : '已导出图片'}
          className="pointer-events-none absolute bottom-2 left-2 flex h-5 w-5 items-center justify-center rounded-full bg-[#30D158]/90 text-[#07150B] shadow-sm"
        >
          <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={2.4} />
        </div>
      )}

      {trimRange && !hovered && !selected && (
        <div
          title="已保存裁剪区间"
          className="pointer-events-none absolute right-2 top-2 inline-flex items-center gap-1 rounded-[6px] border border-[#FFD60A]/40 bg-black/65 px-1.5 py-[2px] text-[10px] font-semibold text-[#FFE566] backdrop-blur-md tabular-nums"
        >
          <Scissors className="h-2.5 w-2.5" strokeWidth={2.4} />
          {formatTrimBadgeDuration(trimRange.duration)}
        </div>
      )}

      {/* Top-left selection checkbox (fades in on hover or when selected) */}
      <button
        type="button"
        aria-label={selected ? '取消选择' : '选择此项'}
        onClick={(e) => {
          e.stopPropagation();
          onToggleCheckbox(e, item);
        }}
        className={cn(
          'apple-pressable absolute left-2.5 top-2.5 z-10 flex h-6 w-6 items-center justify-center rounded-full border backdrop-blur-md transition-opacity duration-150',
          selected
            ? 'border-[#409CFF] bg-[#0A84FF] text-white opacity-100'
            : 'border-white/40 bg-black/45 text-transparent opacity-0 hover:border-white/80 hover:bg-black/60 group-hover:opacity-100'
        )}
      >
        <Check className="h-3.5 w-3.5" strokeWidth={2.8} />
      </button>

      {/* Top-right technical badges (fade in smoothly on hover) */}
      <div
        className={cn(
          'pointer-events-none absolute right-2.5 top-2.5 flex flex-wrap items-center justify-end gap-1 transition-opacity duration-150',
          hovered || selected ? 'opacity-100' : 'opacity-0'
        )}
      >
        {trimRange && (
          <Badge tone="amber">
            <Scissors className="h-2.5 w-2.5" strokeWidth={2.4} />
            {formatTrimBadgeDuration(trimRange.duration)}
          </Badge>
        )}
        {item.isTrophyClip && (
          <Badge tone="amber">
            <Trophy className="h-2.5 w-2.5" strokeWidth={2.4} />
            奖杯
          </Badge>
        )}
        {resLabel && <Badge tone="neutral">{resLabel}</Badge>}
        {fpsLabel && <Badge tone="neutral">{fpsLabel}</Badge>}
        {item.isHdr && <Badge tone="blue">HDR</Badge>}
        {item.isExported && <Badge tone="green">{isVideo ? '已转 MP4' : '已导出'}</Badge>}
        {item.isDuplicate && (
          <Badge tone="red">
            <Copy className="h-2.5 w-2.5" strokeWidth={2.4} />
            重复
          </Badge>
        )}
      </div>

      {/* Bottom hover info + scrubbing live timestamp */}
      <div
        className={cn(
          'pointer-events-none absolute inset-x-2.5 bottom-2 flex items-end justify-between gap-2 transition-opacity duration-150',
          hovered ? 'opacity-100' : 'opacity-0'
        )}
      >
        <span className="truncate text-[11px] font-medium text-white/90 drop-shadow">
          {item.gameName}
        </span>
        {isVideo && (
          <span className="shrink-0 rounded-[6px] bg-black/65 px-1.5 py-[2px] text-[10px] font-semibold text-white backdrop-blur-md tabular-nums">
            {formatDuration(scrubTimeSec)} / {formatDuration(item.durationSec)}
          </span>
        )}
      </div>

      {/* Ultra-thin transform-accelerated scrub progress bar */}
      {isVideo && hovered && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[3px] bg-white/20">
          <div
            className="h-full origin-left bg-[#0A84FF]"
            style={{ transform: `scaleX(${scrubRatio})` }}
          />
        </div>
      )}
    </div>
  );
};
