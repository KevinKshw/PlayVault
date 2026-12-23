import React from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { CheckSquare, Download, Scissors, X } from 'lucide-react';
import { GlassButton } from '@/components/ui/GlassButton';
import { cn, formatFileSize } from '@/lib/utils';
import type { MediaItem } from '@/types/media';

interface SelectionBarProps {
  selectedItems: MediaItem[];
  allVisibleIds: string[];
  trimmedItems: MediaItem[];
  isTrimmedFilterActive: boolean;
  onToggleTrimmedFilter: () => void;
  onExportTrimmed: () => void;
  onExportClick: () => void;
  onSelectAll: (ids: string[]) => void;
  onClear: () => void;
}

export const SelectionBar: React.FC<SelectionBarProps> = ({
  selectedItems,
  allVisibleIds,
  trimmedItems,
  isTrimmedFilterActive,
  onToggleTrimmedFilter,
  onExportTrimmed,
  onExportClick,
  onSelectAll,
  onClear,
}) => {
  const count = selectedItems.length;
  const trimmedCount = trimmedItems.length;
  const videoCount = selectedItems.filter((i) => i.mediaType === 'video').length;
  const imageCount = count - videoCount;
  const totalBytes = selectedItems.reduce((sum, i) => sum + i.fileSize, 0);

  const isOnlyImages = imageCount > 0 && videoCount === 0;
  const isOnlyVideos = videoCount > 0 && imageCount === 0;
  const exportLabel = isOnlyImages
    ? `导出图片 (${imageCount})`
    : isOnlyVideos
    ? `导出为 MP4 (${videoCount})`
    : `批量导出 (${count} 项)`;
  const exportTitle = isOnlyImages
    ? '导出选中的截图'
    : isOnlyVideos
    ? '导出选中视频为 MP4'
    : '批量导出选中的视频与截图';

  const mode = count > 0 ? 'selection' : trimmedCount > 0 ? 'trimmed' : 'hidden';

  return (
    <AnimatePresence mode="wait">
      {mode === 'selection' && (
        <motion.div
          key="selection-bar"
          initial={{ opacity: 0, y: 24, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 24, scale: 0.96 }}
          transition={{ type: 'spring', bounce: 0, duration: 0.34 }}
          className="pointer-events-none fixed bottom-6 left-[252px] right-0 z-30 flex justify-center px-4"
        >
          <div className="apple-glass-float pointer-events-auto flex items-center gap-3 rounded-full px-4 py-2">
            <div className="flex items-center gap-2 pr-1">
              <span className="flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#0A84FF] px-1.5 text-[11px] font-semibold text-white tabular-nums">
                {count}
              </span>
              <span className="text-[13px] font-medium text-[#F5F5F7] tabular-nums">
                已选 {count} 项
              </span>
              <span className="hidden text-[12px] text-white/45 sm:inline tabular-nums">
                ({formatFileSize(totalBytes)})
              </span>
            </div>

            <div className="h-4 w-px bg-white/15" />

            <GlassButton
              variant="primary"
              size="sm"
              className="rounded-full px-3.5"
              onClick={onExportClick}
              title={exportTitle}
            >
              <Download className="h-3.5 w-3.5" />
              {exportLabel}
            </GlassButton>

            {count < allVisibleIds.length && (
              <GlassButton
                variant="ghost"
                size="sm"
                className="rounded-full"
                onClick={() => onSelectAll(allVisibleIds)}
              >
                <CheckSquare className="h-3.5 w-3.5" />
                全选
              </GlassButton>
            )}

            <GlassButton
              variant="ghost"
              size="sm"
              className="rounded-full"
              onClick={onClear}
            >
              <X className="h-3.5 w-3.5" />
              取消选择
            </GlassButton>
          </div>
        </motion.div>
      )}

      {mode === 'trimmed' && (
        <motion.div
          key="trimmed-bar"
          initial={{ opacity: 0, y: 24, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 24, scale: 0.96 }}
          transition={{ type: 'spring', bounce: 0, duration: 0.34 }}
          className="pointer-events-none fixed bottom-6 left-[252px] right-0 z-30 flex justify-center px-4"
        >
          <div className="apple-glass-float pointer-events-auto flex items-center gap-2.5 rounded-full px-4 py-2">
            <div className="flex items-center gap-2 pr-1">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#FFD60A]/25 text-[#FFE566]">
                <Scissors className="h-3 w-3" strokeWidth={2.4} />
              </span>
              <span className="text-[13px] font-medium text-[#F5F5F7] tabular-nums">
                已裁剪 {trimmedCount} 个片段
              </span>
            </div>

            <div className="h-4 w-px bg-white/15" />

            <button
              type="button"
              onClick={onToggleTrimmedFilter}
              className={cn(
                'apple-pressable rounded-full border px-3 py-1 text-[12px] font-medium tabular-nums transition-colors',
                isTrimmedFilterActive
                  ? 'border-[#FFD60A]/50 bg-[#FFD60A]/20 text-[#FFE566]'
                  : 'border-white/[0.14] bg-white/[0.06] text-white/80 hover:bg-white/[0.12] hover:text-white'
              )}
            >
              已裁剪 ({trimmedCount})
            </button>

            <GlassButton
              variant="primary"
              size="sm"
              className="rounded-full px-3.5 tabular-nums"
              onClick={onExportTrimmed}
            >
              <Download className="h-3.5 w-3.5" />
              导出全部已裁剪 ({trimmedCount})
            </GlassButton>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
