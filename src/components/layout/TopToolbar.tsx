import React from 'react';
import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  Download,
  Grid2x2,
  Grid3x3,
  LayoutGrid,
  RefreshCw,
  Scissors,
  Search,
  Settings,
  X,
} from 'lucide-react';
import { GlassButton } from '@/components/ui/GlassButton';
import { cn, formatFileSize } from '@/lib/utils';
import { useMediaStore } from '@/stores/useMediaStore';
import type { GridDensity, MediaItem, SortOption } from '@/types/media';

interface TopToolbarProps {
  visibleCount: number;
  visibleTotalBytes: number;
  trimmedItems?: MediaItem[];
  onExportTrimmed?: () => void;
  onOpenSettings: () => void;
}

const FILTER_LABELS: Record<string, string> = {
  all: '全部媒体',
  screenshot: '截图',
  video: '录屏视频',
  trophy: '奖杯短片段 (<15s)',
  trimmed: '已裁剪片段',
  unexported: '未导出 MP4',
};

export const TopToolbar: React.FC<TopToolbarProps> = ({
  visibleCount,
  visibleTotalBytes,
  trimmedItems = [],
  onExportTrimmed,
  onOpenSettings,
}) => {
  const {
    sources,
    activeSourceId,
    filterCategory,
    selectedGame,
    searchQuery,
    sortBy,
    sortOrder,
    gridDensity,
    isScanning,
    isDemoMode,
    setSearchQuery,
    setSortBy,
    setFilterCategory,
    setSelectedGame,
    toggleSortOrder,
    setGridDensity,
    scanSource,
    scanPsnCloud,
  } = useMediaStore();

  const activeSource = sources.find((s) => s.id === activeSourceId);
  const title = selectedGame ?? FILTER_LABELS[filterCategory] ?? '媒体库';

  const densityOptions: Array<{ key: GridDensity; icon: React.FC<{ className?: string }>; label: string }> = [
    { key: 'compact', icon: Grid3x3, label: '紧凑网格' },
    { key: 'comfortable', icon: LayoutGrid, label: '标准网格' },
    { key: 'large', icon: Grid2x2, label: '大图网格' },
  ];

  return (
    <header className="relative z-20 shrink-0">
      <div className="apple-toolbar flex h-[56px] items-center justify-between gap-4 px-5">
        {/* Title & live tabular stats */}
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-[16px] font-semibold leading-tight tracking-[-0.02em] text-[#F5F5F7]">
              {title}
            </h1>
            {isDemoMode && (
              <span className="rounded-full border border-[#0A84FF]/30 bg-[#0A84FF]/15 px-2 py-0.5 text-[10px] font-semibold text-[#64B5FF]">
                演示模式
              </span>
            )}
          </div>
          <p className="mt-0.5 truncate text-[11px] text-white/45 tabular-nums">
            {visibleCount} 项 · {formatFileSize(visibleTotalBytes)}
            {activeSource ? ` · ${activeSource.name}` : ''}
          </p>
        </div>

        {/* Right controls */}
        <div className="flex items-center gap-2">
          {/* Quick trim filter & batch export actions */}
          {trimmedItems.length > 0 && (
            <div className="hidden items-center gap-1.5 lg:flex">
              <button
                type="button"
                onClick={() => {
                  setSelectedGame(null);
                  setFilterCategory(filterCategory === 'trimmed' ? 'all' : 'trimmed');
                }}
                className={cn(
                  'apple-pressable inline-flex h-8 items-center gap-1.5 rounded-[9px] border px-2.5 text-[12px] font-medium tabular-nums transition-colors',
                  filterCategory === 'trimmed'
                    ? 'border-[#FFD60A]/50 bg-[#FFD60A]/20 text-[#FFE566]'
                    : 'border-white/[0.1] bg-white/[0.06] text-white/80 hover:bg-white/[0.1] hover:text-white'
                )}
              >
                <Scissors className="h-3.5 w-3.5 text-[#FFD60A]" />
                已裁剪 ({trimmedItems.length})
              </button>
              {onExportTrimmed && (
                <GlassButton
                  variant="primary"
                  size="sm"
                  onClick={onExportTrimmed}
                  className="tabular-nums"
                >
                  <Download className="h-3.5 w-3.5" />
                  导出全部已裁剪 ({trimmedItems.length})
                </GlassButton>
              )}
            </div>
          )}

          {/* Search input */}
          <div className="relative flex items-center">
            <Search
              className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-white/40"
              strokeWidth={1.9}
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索游戏或文件名"
              className="h-8 w-[190px] rounded-[9px] border border-white/[0.09] bg-white/[0.06] pl-8 pr-7 text-[12px] text-[#F5F5F7] placeholder:text-white/35 focus:border-[#0A84FF]/60 focus:bg-white/[0.09] focus:outline-none transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-1.5 rounded-full p-0.5 text-white/40 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* Sort dropdown + direction toggle */}
          <div className="flex items-center rounded-[9px] border border-white/[0.09] bg-white/[0.05] p-0.5">
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              aria-label="排序字段"
              className="h-7 cursor-pointer bg-transparent pl-2 pr-1 text-[12px] text-white/80 focus:outline-none"
            >
              <option value="date" className="bg-[#1C1C21]">按时间</option>
              <option value="name" className="bg-[#1C1C21]">按名称</option>
              <option value="size" className="bg-[#1C1C21]">按大小</option>
              <option value="duration" className="bg-[#1C1C21]">按时长</option>
            </select>
            <button
              type="button"
              onClick={toggleSortOrder}
              title={sortOrder === 'desc' ? '当前降序' : '当前升序'}
              className="apple-pressable flex h-7 w-7 items-center justify-center rounded-[7px] text-white/65 hover:bg-white/[0.08] hover:text-white"
            >
              {sortOrder === 'desc' ? (
                <ArrowDownWideNarrow className="h-3.5 w-3.5" />
              ) : (
                <ArrowUpNarrowWide className="h-3.5 w-3.5" />
              )}
            </button>
          </div>

          {/* Grid density segmented control */}
          <div className="hidden items-center rounded-[9px] border border-white/[0.09] bg-white/[0.05] p-0.5 md:flex">
            {densityOptions.map((opt) => {
              const Icon = opt.icon;
              const active = gridDensity === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setGridDensity(opt.key)}
                  title={opt.label}
                  className={cn(
                    'apple-pressable flex h-7 w-7 items-center justify-center rounded-[7px]',
                    active ? 'bg-white/[0.15] text-white' : 'text-white/50 hover:text-white'
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                </button>
              );
            })}
          </div>

          {/* Rescan */}
          {activeSource && (
            <GlassButton
              variant="ghost"
              size="icon"
              disabled={isScanning}
              title="重新扫描当前数据源"
              onClick={() => {
                if (activeSource.kind === 'psnCloud') {
                  void scanPsnCloud();
                } else {
                  void scanSource({
                    rootPath: activeSource.rootPath,
                    id: activeSource.id,
                    name: activeSource.name,
                    kind: activeSource.kind,
                  });
                }
              }}
            >
              <RefreshCw className={cn('h-4 w-4', isScanning && 'animate-spin')} strokeWidth={1.8} />
            </GlassButton>
          )}

          {/* Settings */}
          <GlassButton variant="ghost" size="icon" title="偏好设置" onClick={onOpenSettings}>
            <Settings className="h-4 w-4" strokeWidth={1.8} />
          </GlassButton>
        </div>
      </div>

      {/* Subtle scroll edge fade mask below floating toolbar */}
      <div className="apple-toolbar-fade absolute inset-x-0 top-full h-5" />
    </header>
  );
};
