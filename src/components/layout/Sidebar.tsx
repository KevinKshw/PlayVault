import React from 'react';
import {
  Camera,
  CheckCircle2,
  Cloud,
  CopyCheck,
  Film,
  FolderPlus,
  Gamepad2,
  HardDrive,
  Layers,
  ListVideo,
  RefreshCw,
  Scissors,
  Settings,
  Trophy,
  Usb,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  selectGameGroups,
  selectMediaCounts,
  useMediaStore,
} from '@/stores/useMediaStore';
import { useQueueStore } from '@/stores/useQueueStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import type { SettingsTab } from '@/components/settings/SettingsModal';
import type { FilterCategory } from '@/types/media';

interface SidebarProps {
  onOpenSettings: (tab?: SettingsTab) => void;
  onReplaySplash?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({ onOpenSettings, onReplaySplash }) => {
  const {
    sources,
    activeSourceId,
    items,
    filterCategory,
    selectedGame,
    hideDuplicates,
    setFilterCategory,
    setSelectedGame,
    setHideDuplicates,
    detectSources,
    scanSource,
    scanPsnCloud,
    addLocalFolder,
  } = useMediaStore();

  const { tasks, setOpen, isOpen } = useQueueStore();
  const ffmpegStatus = useSettingsStore((s) => s.ffmpegStatus);
  const psnStatus = useSettingsStore((s) => s.psnStatus);

  const counts = selectMediaCounts(items, hideDuplicates);
  const games = selectGameGroups(items, hideDuplicates);
  const activeTaskCount = tasks.filter(
    (t) => t.status === 'queued' || t.status === 'running' || t.status === 'verifying'
  ).length;

  const filterItems: Array<{
    key: FilterCategory;
    label: string;
    icon: LucideIcon;
    count: number;
  }> = [
    { key: 'all', label: '全部媒体', icon: Layers, count: counts.all },
    { key: 'screenshot', label: '截图', icon: Camera, count: counts.screenshot },
    { key: 'video', label: '录屏', icon: Film, count: counts.video },
    { key: 'trophy', label: '奖杯短片段 <15s', icon: Trophy, count: counts.trophy },
    { key: 'trimmed', label: '已裁剪', icon: Scissors, count: counts.trimmed },
    { key: 'unexported', label: '未导出 MP4', icon: CheckCircle2, count: counts.unexported },
  ];

  return (
    <aside className="apple-sidebar flex h-full w-[252px] shrink-0 flex-col select-none">
      {/* Brand header */}
      <div className="flex items-center gap-2.5 px-4 pb-3 pt-4">
        <button
          type="button"
          onClick={onReplaySplash}
          title="重播启动动画"
          className="apple-pressable h-8 w-8 shrink-0 overflow-hidden rounded-[8px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A84FF]/70"
        >
          <img
            src="/app-icon.png"
            alt="PlayVault"
            className="h-full w-full object-contain"
          />
        </button>
        <div className="min-w-0">
          <div className="truncate text-[13px] font-semibold tracking-[-0.01em] text-[#F5F5F7]">
            PlayVault
          </div>
          <div className="truncate text-[11px] tracking-[0.01em] text-white/45">
            游影库 · 4K HDR 媒体库
          </div>
        </div>
      </div>

      {/* Scrollable navigation groups */}
      <div className="apple-scroll flex-1 space-y-5 overflow-y-auto px-2.5 pb-4 pt-1">
        {/* Data sources */}
        <section>
          <div className="mb-1.5 flex items-center justify-between px-2">
            <span className="text-[11px] font-semibold uppercase tracking-[0.05em] text-white/40">
              数据源
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => void detectSources()}
                title="重新检测 U 盘"
                className="apple-pressable rounded-[6px] p-1 text-white/45 hover:bg-white/[0.08] hover:text-white/90"
              >
                <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.8} />
              </button>
              <button
                type="button"
                onClick={() => void addLocalFolder()}
                title="添加本地文件夹"
                className="apple-pressable rounded-[6px] p-1 text-white/45 hover:bg-white/[0.08] hover:text-white/90"
              >
                <FolderPlus className="h-3.5 w-3.5" strokeWidth={1.8} />
              </button>
            </div>
          </div>

          <div className="space-y-0.5">
            {sources
              .filter((src) => src.kind !== 'psnCloud')
              .map((src) => {
                const active = src.id === activeSourceId;
                return (
                  <button
                    key={src.id}
                    type="button"
                    onClick={() =>
                      void scanSource({
                        rootPath: src.rootPath,
                        id: src.id,
                        name: src.name,
                        kind: src.kind,
                      })
                    }
                    className={cn(
                      'apple-pressable flex w-full items-center gap-2 rounded-[9px] px-2.5 py-1.5 text-left text-[13px]',
                      active
                        ? 'bg-white/[0.12] font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                        : 'text-white/70 hover:bg-white/[0.06] hover:text-white'
                    )}
                  >
                    {src.kind === 'usbDrive' ? (
                      <Usb className={cn('h-4 w-4 shrink-0', active ? 'text-[#0A84FF]' : 'text-white/50')} strokeWidth={1.75} />
                    ) : (
                      <HardDrive className={cn('h-4 w-4 shrink-0', active ? 'text-[#0A84FF]' : 'text-white/50')} strokeWidth={1.75} />
                    )}
                    <span className="min-w-0 flex-1 truncate">{src.name}</span>
                    {src.hasPs5Structure && (
                      <span className="rounded-[5px] bg-[#0A84FF]/20 px-1 py-0.5 text-[9px] font-semibold tracking-[0.03em] text-[#64B5FF]">
                        PS5
                      </span>
                    )}
                  </button>
                );
              })}

            <button
              type="button"
              onClick={() => void addLocalFolder()}
              className="apple-pressable flex w-full items-center gap-2 rounded-[9px] px-2.5 py-1.5 text-left text-[13px] text-white/60 hover:bg-white/[0.06] hover:text-white"
            >
              <FolderPlus className="h-4 w-4 shrink-0 text-white/45" strokeWidth={1.75} />
              <span className="truncate">选择本地文件夹…</span>
            </button>

            {(() => {
              const isCloudActive = activeSourceId === 'psn-cloud';
              const cloudReady = Boolean(psnStatus?.connected || psnStatus?.tokenStoredInKeychain);
              const cloudItemCount = sources.find((s) => s.id === 'psn-cloud')?.itemCount;
              return (
                <div
                  className={cn(
                    'flex w-full items-center gap-1 rounded-[9px] pr-1 transition-colors',
                    isCloudActive
                      ? 'bg-white/[0.12] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                      : 'hover:bg-white/[0.06]'
                  )}
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (cloudReady) {
                        void scanPsnCloud();
                      } else {
                        onOpenSettings('psn');
                      }
                    }}
                    className={cn(
                      'apple-pressable flex min-w-0 flex-1 items-center gap-2 rounded-[9px] px-2.5 py-1.5 text-left text-[13px]',
                      isCloudActive ? 'font-medium text-white' : cloudReady ? 'text-white/75 hover:text-white' : 'text-white/55 hover:text-white'
                    )}
                  >
                    <Cloud
                      className={cn(
                        'h-4 w-4 shrink-0',
                        isCloudActive ? 'text-[#0A84FF]' : psnStatus?.connected ? 'text-[#30D158]' : 'text-white/40'
                      )}
                      strokeWidth={1.75}
                    />
                    <span className="min-w-0 flex-1 truncate">PSN 云端</span>
                    {psnStatus?.connected ? (
                      <span className="rounded-[5px] bg-[#30D158]/20 px-1.5 py-0.5 text-[9px] font-semibold text-[#66E588] tabular-nums">
                        {typeof cloudItemCount === 'number' ? cloudItemCount : '已连接'}
                      </span>
                    ) : (
                      <span className="rounded-[5px] bg-white/[0.08] px-1.5 py-0.5 text-[9px] font-medium text-white/45">
                        {psnStatus?.tokenStoredInKeychain ? '待同步' : '未连接'}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    title="管理 PSN 云端凭证"
                    onClick={() => onOpenSettings('psn')}
                    className="apple-pressable flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-white/35 hover:bg-white/[0.08] hover:text-white/85"
                  >
                    <Settings className="h-3.5 w-3.5" strokeWidth={1.75} />
                  </button>
                </div>
              );
            })()}
          </div>
        </section>

        {/* Filters */}
        <section>
          <div className="mb-1.5 px-2 text-[11px] font-semibold uppercase tracking-[0.05em] text-white/40">
            媒体筛选
          </div>
          <div className="space-y-0.5">
            {filterItems.map((entry) => {
              const Icon = entry.icon;
              const active = filterCategory === entry.key && !selectedGame;
              return (
                <button
                  key={entry.key}
                  type="button"
                  onClick={() => {
                    setFilterCategory(entry.key);
                    setSelectedGame(null);
                  }}
                  className={cn(
                    'apple-pressable flex w-full items-center gap-2 rounded-[9px] px-2.5 py-1.5 text-left text-[13px]',
                    active
                      ? 'bg-[#0A84FF]/22 font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                      : 'text-white/70 hover:bg-white/[0.06] hover:text-white'
                  )}
                >
                  <Icon
                    className={cn('h-4 w-4 shrink-0', active ? 'text-[#409CFF]' : 'text-white/48')}
                    strokeWidth={1.75}
                  />
                  <span className="min-w-0 flex-1 truncate">{entry.label}</span>
                  <span
                    className={cn(
                      'text-[11px] tabular-nums',
                      active ? 'text-[#93C5FD]' : 'text-white/38'
                    )}
                  >
                    {entry.count}
                  </span>
                </button>
              );
            })}
          </div>

          {counts.duplicates > 0 && (
            <button
              type="button"
              onClick={() => setHideDuplicates(!hideDuplicates)}
              className="apple-pressable mt-1.5 flex w-full items-center gap-2 rounded-[9px] px-2.5 py-1.5 text-left text-[12px] text-white/60 hover:bg-white/[0.06] hover:text-white/90"
            >
              <CopyCheck
                className={cn('h-3.5 w-3.5 shrink-0', hideDuplicates ? 'text-[#30D158]' : 'text-white/40')}
                strokeWidth={1.8}
              />
              <span className="flex-1 truncate">自动隐藏重复项</span>
              <span className="text-[11px] text-white/40 tabular-nums">{counts.duplicates}</span>
            </button>
          )}
        </section>

        {/* Games */}
        {games.length > 0 && (
          <section>
            <div className="mb-1.5 px-2 text-[11px] font-semibold uppercase tracking-[0.05em] text-white/40">
              游戏分类
            </div>
            <div className="space-y-0.5">
              {games.map((g) => {
                const active = selectedGame === g.name;
                return (
                  <button
                    key={g.name}
                    type="button"
                    onClick={() => setSelectedGame(active ? null : g.name)}
                    className={cn(
                      'apple-pressable flex w-full items-center gap-2 rounded-[9px] px-2.5 py-1.5 text-left text-[13px]',
                      active
                        ? 'bg-white/[0.13] font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                        : 'text-white/68 hover:bg-white/[0.06] hover:text-white'
                    )}
                  >
                    <Gamepad2
                      className={cn('h-3.5 w-3.5 shrink-0', active ? 'text-[#409CFF]' : 'text-white/40')}
                      strokeWidth={1.75}
                    />
                    <span className="min-w-0 flex-1 truncate">{g.name}</span>
                    <span className="text-[11px] text-white/38 tabular-nums">{g.count}</span>
                  </button>
                );
              })}
            </div>
          </section>
        )}
      </div>

      {/* Footer status & queue toggle */}
      <div className="border-t border-white/[0.07] p-2.5 space-y-1">
        <button
          type="button"
          onClick={() => setOpen(!isOpen)}
          className="apple-pressable flex w-full items-center gap-2 rounded-[9px] px-2.5 py-1.5 text-[12px] text-white/75 hover:bg-white/[0.07] hover:text-white"
        >
          <ListVideo className="h-4 w-4 text-white/55" strokeWidth={1.75} />
          <span className="flex-1 text-left">转码队列</span>
          {activeTaskCount > 0 ? (
            <span className="rounded-full bg-[#0A84FF] px-1.5 py-[1px] text-[10px] font-semibold text-white tabular-nums">
              {activeTaskCount}
            </span>
          ) : (
            <span className="text-[11px] text-white/35 tabular-nums">{tasks.length}</span>
          )}
        </button>

        <button
          type="button"
          onClick={() => onOpenSettings('ffmpeg')}
          className="apple-pressable flex w-full items-center gap-2 rounded-[9px] px-2.5 py-1.5 text-[12px] text-white/60 hover:bg-white/[0.06] hover:text-white/90"
        >
          <span
            className={cn(
              'h-2 w-2 rounded-full',
              ffmpegStatus?.available ? 'bg-[#30D158]' : 'bg-[#FFD60A]'
            )}
          />
          <span className="truncate">
            {ffmpegStatus?.available ? 'FFmpeg 已就绪' : '需要配置 FFmpeg'}
          </span>
        </button>
      </div>
    </aside>
  );
};
