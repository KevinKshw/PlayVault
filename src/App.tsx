import React, { useEffect, useMemo, useState } from 'react';
import { MotionConfig } from 'motion/react';
import { Sidebar } from '@/components/layout/Sidebar';
import { SplashScreen } from '@/components/layout/SplashScreen';
import { TopToolbar } from '@/components/layout/TopToolbar';
import { MediaGrid } from '@/components/media/MediaGrid';
import { SelectionBar } from '@/components/media/SelectionBar';
import { QuickLookModal } from '@/components/media/QuickLookModal';
import { FloatingQueue } from '@/components/export/FloatingQueue';
import { ExportModal } from '@/components/export/ExportModal';
import { FfmpegVerifyModal } from '@/components/settings/FfmpegVerifyModal';
import { SettingsModal, type SettingsTab } from '@/components/settings/SettingsModal';
import { useKeyboardShortcuts } from '@/hooks/useKeyboardShortcuts';
import { hasValidTrim } from '@/lib/utils';
import { tauriApi } from '@/services/tauriApi';
import { selectFilteredItems, useMediaStore } from '@/stores/useMediaStore';
import { useQueueStore } from '@/stores/useQueueStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import type { MediaItem } from '@/types/media';

export const App: React.FC = () => {
  const mediaState = useMediaStore();
  const handleProgressEvent = useQueueStore((s) => s.handleProgressEvent);
  const probeEnvironment = useSettingsStore((s) => s.probeEnvironment);
  const handleFfmpegDownloadEvent = useSettingsStore((s) => s.handleFfmpegDownloadEvent);
  const checkPendingFfmpegVerify = useSettingsStore((s) => s.checkPendingFfmpegVerify);
  const ffmpegVerifyResult = useSettingsStore((s) => s.ffmpegVerifyResult);
  const dismissFfmpegVerifyResult = useSettingsStore((s) => s.dismissFfmpegVerifyResult);
  const startFfmpegDownload = useSettingsStore((s) => s.startFfmpegDownload);

  const [exportOpen, setExportOpen] = useState(false);
  const [exportTargetItems, setExportTargetItems] = useState<MediaItem[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('general');
  const [showSplash, setShowSplash] = useState(true);
  const [trimPanelOpen, setTrimPanelOpen] = useState(false);

  // Bootstrap environment detection and Tauri progress listeners
  useEffect(() => {
    void probeEnvironment().then(() => {
      void checkPendingFfmpegVerify();
    });
    void mediaState.detectSources();

    let unlistenTranscode: (() => void) | undefined;
    let unlistenFfmpeg: (() => void) | undefined;
    tauriApi
      .listenTranscodeProgress((evt) => {
        handleProgressEvent(evt);
      })
      .then((fn) => {
        unlistenTranscode = fn;
      })
      .catch(() => {
        // Ignore in web-only preview
      });

    tauriApi
      .listenFfmpegDownloadProgress((evt) => {
        handleFfmpegDownloadEvent(evt);
      })
      .then((fn) => {
        unlistenFfmpeg = fn;
      })
      .catch(() => {
        // Ignore in web-only preview
      });

    return () => {
      if (unlistenTranscode) unlistenTranscode();
      if (unlistenFfmpeg) unlistenFfmpeg();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filteredItems = useMemo(() => selectFilteredItems(mediaState), [mediaState]);
  const orderedIds = useMemo(() => filteredItems.map((i) => i.id), [filteredItems]);
  const visibleTotalBytes = useMemo(
    () => filteredItems.reduce((sum, i) => sum + i.fileSize, 0),
    [filteredItems]
  );

  const selectedItems = useMemo(
    () => filteredItems.filter((i) => mediaState.selectedIds.includes(i.id)),
    [filteredItems, mediaState.selectedIds]
  );

  const trimmedItems = useMemo(
    () =>
      mediaState.items.filter(
        (i) => (!mediaState.hideDuplicates || !i.isDuplicate) && hasValidTrim(i)
      ),
    [mediaState.items, mediaState.hideDuplicates]
  );

  const previewIndex = mediaState.previewItemId
    ? orderedIds.indexOf(mediaState.previewItemId)
    : -1;
  const previewItem = previewIndex >= 0 ? filteredItems[previewIndex] : null;

  useKeyboardShortcuts({
    orderedIds,
    focusedItemId: mediaState.focusedItemId,
    selectedIds: mediaState.selectedIds,
    previewItemId: mediaState.previewItemId,
    isModalOpen:
      exportOpen ||
      settingsOpen ||
      showSplash ||
      trimPanelOpen ||
      Boolean(!showSplash && ffmpegVerifyResult),
    onOpenPreview: mediaState.openPreview,
    onClosePreview: mediaState.closePreview,
    onNavigate: mediaState.navigatePreview,
    onSelectAll: mediaState.selectAllFiltered,
    onClearSelection: mediaState.clearSelection,
  });

  const handleOpenSettings = (tab: SettingsTab = 'general') => {
    setSettingsTab(tab);
    setSettingsOpen(true);
  };

  const handleOpenExport = (items: MediaItem[]) => {
    setExportTargetItems(items);
    setExportOpen(true);
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="flex h-screen w-screen overflow-hidden bg-[#0C0C0E] text-[#F5F5F7]">
        <Sidebar
          onOpenSettings={handleOpenSettings}
          onReplaySplash={() => setShowSplash(true)}
        />

        <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
          <TopToolbar
            visibleCount={filteredItems.length}
            visibleTotalBytes={visibleTotalBytes}
            trimmedItems={trimmedItems}
            onExportTrimmed={() => handleOpenExport(trimmedItems)}
            onOpenSettings={() => handleOpenSettings('general')}
          />

          <main className="apple-scroll relative flex-1 overflow-y-auto">
            <MediaGrid items={filteredItems} />
          </main>
        </div>

        <SelectionBar
          selectedItems={selectedItems}
          allVisibleIds={orderedIds}
          trimmedItems={trimmedItems}
          isTrimmedFilterActive={mediaState.filterCategory === 'trimmed' && !mediaState.selectedGame}
          onToggleTrimmedFilter={() => {
            mediaState.setSelectedGame(null);
            mediaState.setFilterCategory(
              mediaState.filterCategory === 'trimmed' ? 'all' : 'trimmed'
            );
          }}
          onExportTrimmed={() => handleOpenExport(trimmedItems)}
          onExportClick={() => handleOpenExport(selectedItems)}
          onSelectAll={mediaState.selectAllFiltered}
          onClear={mediaState.clearSelection}
        />

        <QuickLookModal
          item={previewItem}
          index={previewIndex}
          total={filteredItems.length}
          onClose={mediaState.closePreview}
          onNavigate={(delta) => mediaState.navigatePreview(delta, orderedIds)}
          onExportItem={(item) => {
            mediaState.closePreview();
            handleOpenExport([item]);
          }}
          onTrimModeChange={setTrimPanelOpen}
        />

        <ExportModal
          open={exportOpen}
          items={exportTargetItems}
          onClose={() => setExportOpen(false)}
          onExportStarted={() => mediaState.clearSelection()}
        />

        <SettingsModal
          open={settingsOpen}
          initialTab={settingsTab}
          onClose={() => setSettingsOpen(false)}
        />

        <FfmpegVerifyModal
          result={!showSplash ? ffmpegVerifyResult : null}
          onClose={dismissFfmpegVerifyResult}
          onOpenSettings={() => {
            dismissFfmpegVerifyResult();
            handleOpenSettings('ffmpeg');
          }}
          onRetryDownload={() => {
            dismissFfmpegVerifyResult();
            handleOpenSettings('ffmpeg');
            void startFfmpegDownload();
          }}
        />

        <FloatingQueue />
        <SplashScreen visible={showSplash} onComplete={() => setShowSplash(false)} />
      </div>
    </MotionConfig>
  );
};

export default App;
