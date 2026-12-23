import React from 'react';
import { FolderOpen, Sparkles, Usb } from 'lucide-react';
import { MediaCard } from '@/components/media/MediaCard';
import { GlassButton } from '@/components/ui/GlassButton';
import { cn } from '@/lib/utils';
import { useMediaStore } from '@/stores/useMediaStore';
import type { GridDensity, MediaItem } from '@/types/media';

interface MediaGridProps {
  items: MediaItem[];
}

const densityClasses: Record<GridDensity, string> = {
  compact: 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3',
  comfortable: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4',
  large: 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5',
};

export const MediaGrid: React.FC<MediaGridProps> = ({ items }) => {
  const {
    gridDensity,
    selectedIds,
    focusedItemId,
    isScanning,
    scanError,
    activeSourceId,
    toggleSelect,
    openPreview,
    addLocalFolder,
    loadDemoLibrary,
  } = useMediaStore();

  const orderedIds = items.map((i) => i.id);

  const handleCardClick = (e: React.MouseEvent, item: MediaItem) => {
    const isRange = e.shiftKey;
    const isMulti = e.metaKey || e.ctrlKey || selectedIds.length > 0;
    if (isRange || isMulti) {
      toggleSelect(item.id, true, isRange, orderedIds);
    } else {
      toggleSelect(item.id, false, false, orderedIds);
    }
  };

  const handleToggleCheckbox = (e: React.MouseEvent, item: MediaItem) => {
    toggleSelect(item.id, true, e.shiftKey, orderedIds);
  };

  if (isScanning) {
    return (
      <div className={cn('grid p-5 pt-6', densityClasses[gridDensity])}>
        {Array.from({ length: 8 }).map((_, i) => (
          <div
            key={i}
            className="aspect-video animate-pulse rounded-[14px] border border-white/[0.06] bg-white/[0.04]"
          />
        ))}
      </div>
    );
  }

  if (scanError) {
    return (
      <div className="flex h-full flex-col items-center justify-center px-6 text-center">
        <div className="apple-glass-card max-w-md rounded-[18px] p-6">
          <p className="text-[15px] font-semibold text-[#FF6961]">扫描未能完成</p>
          <p className="mt-2 text-[13px] leading-relaxed text-white/65">{scanError}</p>
          <div className="mt-5 flex items-center justify-center gap-2.5">
            <GlassButton variant="primary" onClick={() => void addLocalFolder()}>
              重新选择文件夹
            </GlassButton>
            <GlassButton variant="secondary" onClick={loadDemoLibrary}>
              加载演示媒体库
            </GlassButton>
          </div>
        </div>
      </div>
    );
  }

  if (!activeSourceId && items.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center px-6 text-center">
        <div className="apple-glass-card max-w-lg rounded-[22px] p-8">
          <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-[16px] bg-gradient-to-br from-[#0A84FF]/25 to-[#1D4ED8]/15 ring-1 ring-[#0A84FF]/35">
            <Usb className="h-7 w-7 text-[#64B5FF]" strokeWidth={1.6} />
          </div>
          <h2 className="text-[20px] font-semibold tracking-[-0.02em] text-[#F5F5F7]">
            连接 PS5 U 盘或选择媒体目录
          </h2>
          <p className="mx-auto mt-2.5 max-w-sm text-[13px] leading-relaxed text-white/58">
            自动识别 <code className="rounded bg-white/[0.08] px-1.5 py-0.5 text-[12px] text-white/80">PS5/CREATE</code> 结构、
            解析 4K 60fps HDR 录屏与奖杯短片段，并使用硬件加速批量转码为 MP4。
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <GlassButton variant="primary" onClick={() => void addLocalFolder()}>
              <FolderOpen className="h-4 w-4" />
              选择本地文件夹
            </GlassButton>
            <GlassButton variant="secondary" onClick={loadDemoLibrary}>
              <Sparkles className="h-4 w-4 text-[#FFD60A]" />
              体验演示媒体库
            </GlassButton>
          </div>
          <p className="mt-5 text-[11px] text-white/35">
            快捷键：Space 预览 · ←/→ 切换 · Cmd/Ctrl + A 全选
          </p>
        </div>
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center px-6 text-center">
        <p className="text-[15px] font-medium text-white/75">当前筛选条件下没有媒体文件</p>
        <p className="mt-1.5 text-[12px] text-white/45">尝试切换筛选分类、清除搜索关键字或关闭隐藏重复项</p>
      </div>
    );
  }

  return (
    <div className={cn('grid p-5 pb-28 pt-6', densityClasses[gridDensity])}>
      {items.map((item) => (
        <MediaCard
          key={item.id}
          item={item}
          selected={selectedIds.includes(item.id)}
          focused={focusedItemId === item.id}
          onClick={handleCardClick}
          onDoubleClick={(i) => openPreview(i.id)}
          onToggleCheckbox={handleToggleCheckbox}
        />
      ))}
    </div>
  );
};
