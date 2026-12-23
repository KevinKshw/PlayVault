import { create } from 'zustand';
import { hasValidTrim } from '@/lib/utils';
import { buildDemoScanResult, tauriApi } from '@/services/tauriApi';
import type {
  FilterCategory,
  GridDensity,
  MediaItem,
  MediaSourceInfo,
  SortOption,
  SortOrder,
  SourceKind,
} from '@/types/media';

export interface GameGroup {
  name: string;
  count: number;
}

export interface MediaCounts {
  all: number;
  screenshot: number;
  video: number;
  trophy: number;
  unexported: number;
  trimmed: number;
  duplicates: number;
}

interface MediaState {
  sources: MediaSourceInfo[];
  activeSourceId: string | null;
  items: MediaItem[];
  filterCategory: FilterCategory;
  selectedGame: string | null;
  hideDuplicates: boolean;
  searchQuery: string;
  sortBy: SortOption;
  sortOrder: SortOrder;
  gridDensity: GridDensity;
  selectedIds: string[];
  lastSelectedId: string | null;
  focusedItemId: string | null;
  previewItemId: string | null;
  isScanning: boolean;
  scanError: string | null;
  isDemoMode: boolean;

  detectSources: () => Promise<void>;
  scanSource: (source: { rootPath: string; id?: string; name?: string; kind?: SourceKind }) => Promise<void>;
  scanPsnCloud: () => Promise<void>;
  addLocalFolder: () => Promise<void>;
  loadDemoLibrary: () => void;
  setFilterCategory: (cat: FilterCategory) => void;
  setSelectedGame: (game: string | null) => void;
  setHideDuplicates: (hide: boolean) => void;
  setSearchQuery: (q: string) => void;
  setSortBy: (sort: SortOption) => void;
  toggleSortOrder: () => void;
  setGridDensity: (density: GridDensity) => void;
  toggleSelect: (id: string, multi?: boolean, range?: boolean, orderedIds?: string[]) => void;
  selectAllFiltered: (ids: string[]) => void;
  clearSelection: () => void;
  setFocusedItemId: (id: string | null) => void;
  openPreview: (id: string) => void;
  closePreview: () => void;
  navigatePreview: (delta: number, orderedIds: string[]) => void;
  markExported: (mediaId: string, outputPath: string) => void;
  updateItemFilePath: (mediaId: string, localPath: string) => void;
  updatePreviewAssets: (mediaId: string, thumbnailPath?: string | null, spriteSheetPath?: string | null) => void;
  saveVideoTrim: (mediaId: string, trimStart: number, trimEnd: number) => Promise<void>;
  clearVideoTrim: (mediaId: string) => Promise<void>;
  clearVideoTrimLocal: (mediaId: string) => void;
}

export function selectFilteredItems(state: MediaState): MediaItem[] {
  const q = state.searchQuery.trim().toLowerCase();
  const filtered = state.items.filter((item) => {
    if (state.hideDuplicates && item.isDuplicate) return false;
    if (state.selectedGame && item.gameName !== state.selectedGame) return false;

    if (state.filterCategory === 'screenshot' && item.mediaType !== 'screenshot') return false;
    if (state.filterCategory === 'video' && item.mediaType !== 'video') return false;
    if (state.filterCategory === 'trophy' && !item.isTrophyClip) return false;
    if (state.filterCategory === 'trimmed' && !hasValidTrim(item)) return false;
    if (state.filterCategory === 'unexported' && (item.mediaType !== 'video' || item.isExported)) {
      return false;
    }

    if (q) {
      const hay = `${item.gameName} ${item.fileName}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const factor = state.sortOrder === 'asc' ? 1 : -1;
  return [...filtered].sort((a, b) => {
    switch (state.sortBy) {
      case 'name':
        return a.fileName.localeCompare(b.fileName) * factor;
      case 'size':
        return (a.fileSize - b.fileSize) * factor;
      case 'duration':
        return ((a.durationSec ?? 0) - (b.durationSec ?? 0)) * factor;
      case 'date':
      default:
        return a.capturedAt.localeCompare(b.capturedAt) * factor;
    }
  });
}

export function selectGameGroups(items: MediaItem[], hideDuplicates: boolean): GameGroup[] {
  const map = new Map<string, number>();
  for (const item of items) {
    if (hideDuplicates && item.isDuplicate) continue;
    map.set(item.gameName, (map.get(item.gameName) ?? 0) + 1);
  }
  return Array.from(map.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

export function selectMediaCounts(items: MediaItem[], hideDuplicates: boolean): MediaCounts {
  const visible = hideDuplicates ? items.filter((i) => !i.isDuplicate) : items;
  return {
    all: visible.length,
    screenshot: visible.filter((i) => i.mediaType === 'screenshot').length,
    video: visible.filter((i) => i.mediaType === 'video').length,
    trophy: visible.filter((i) => i.isTrophyClip).length,
    unexported: visible.filter((i) => i.mediaType === 'video' && !i.isExported).length,
    trimmed: visible.filter((i) => hasValidTrim(i)).length,
    duplicates: items.filter((i) => i.isDuplicate).length,
  };
}

export const useMediaStore = create<MediaState>((set, get) => ({
  sources: [],
  activeSourceId: null,
  items: [],
  filterCategory: 'all',
  selectedGame: null,
  hideDuplicates: true,
  searchQuery: '',
  sortBy: 'date',
  sortOrder: 'desc',
  gridDensity: 'comfortable',
  selectedIds: [],
  lastSelectedId: null,
  focusedItemId: null,
  previewItemId: null,
  isScanning: false,
  scanError: null,
  isDemoMode: false,

  detectSources: async () => {
    try {
      const usb = await tauriApi.detectUsbSources();
      set((state) => {
        const localAndCloud = state.sources.filter((s) => s.kind !== 'usbDrive' || s.id === 'demo-ps5-usb');
        const merged = [...usb];
        for (const existing of localAndCloud) {
          if (!merged.some((m) => m.id === existing.id)) {
            merged.push(existing);
          }
        }
        return { sources: merged };
      });
    } catch {
      // Ignore silent auto-detect errors
    }
  },

  scanSource: async (source) => {
    set({ isScanning: true, scanError: null });
    try {
      const result = await tauriApi.scanMediaSource({
        rootPath: source.rootPath,
        sourceId: source.id,
        sourceName: source.name,
        kind: source.kind,
      });

      set((state) => {
        const existingIdx = state.sources.findIndex((s) => s.id === result.source.id);
        const nextSources = [...state.sources];
        if (existingIdx >= 0) {
          nextSources[existingIdx] = { ...nextSources[existingIdx], ...result.source };
        } else {
          nextSources.push(result.source);
        }
        return {
          sources: nextSources,
          activeSourceId: result.source.id,
          items: result.items,
          selectedIds: [],
          lastSelectedId: null,
          focusedItemId: result.items[0]?.id ?? null,
          previewItemId: null,
          selectedGame: null,
          isScanning: false,
          isDemoMode: result.source.id === 'demo-ps5-usb',
        };
      });
    } catch (err) {
      set({
        isScanning: false,
        scanError: typeof err === 'string' ? err : err instanceof Error ? err.message : '扫描失败',
      });
    }
  },

  scanPsnCloud: async () => {
    set({ isScanning: true, scanError: null });
    try {
      const result = await tauriApi.scanPsnCloud();
      set((state) => {
        const existingIdx = state.sources.findIndex((s) => s.id === result.source.id);
        const nextSources = [...state.sources];
        if (existingIdx >= 0) {
          nextSources[existingIdx] = { ...nextSources[existingIdx], ...result.source };
        } else {
          nextSources.push(result.source);
        }
        return {
          sources: nextSources,
          activeSourceId: result.source.id,
          items: result.items,
          selectedIds: [],
          lastSelectedId: null,
          focusedItemId: result.items[0]?.id ?? null,
          previewItemId: null,
          selectedGame: null,
          isScanning: false,
          isDemoMode: false,
        };
      });
    } catch (err) {
      set({
        isScanning: false,
        activeSourceId: 'psn-cloud',
        scanError:
          typeof err === 'string'
            ? err
            : err instanceof Error
            ? err.message
            : '同步 PSN 云端失败',
      });
    }
  },

  addLocalFolder: async () => {
    const picked = await tauriApi.pickFolder('选择 PS5/CREATE 或媒体文件夹');
    if (!picked) return;
    await get().scanSource({ rootPath: picked, kind: 'localFolder' });
  },

  loadDemoLibrary: () => {
    const demo = buildDemoScanResult();
    set((state) => {
      const exists = state.sources.some((s) => s.id === demo.source.id);
      return {
        sources: exists ? state.sources : [demo.source, ...state.sources],
        activeSourceId: demo.source.id,
        items: demo.items,
        selectedGame: null,
        filterCategory: 'all',
        selectedIds: [],
        focusedItemId: demo.items[0]?.id ?? null,
        previewItemId: null,
        scanError: null,
        isDemoMode: true,
      };
    });
  },

  setFilterCategory: (filterCategory) => set({ filterCategory }),
  setSelectedGame: (selectedGame) => set({ selectedGame }),
  setHideDuplicates: (hideDuplicates) => set({ hideDuplicates }),
  setSearchQuery: (searchQuery) => set({ searchQuery }),
  setSortBy: (sortBy) => set({ sortBy }),
  toggleSortOrder: () =>
    set((state) => ({ sortOrder: state.sortOrder === 'desc' ? 'asc' : 'desc' })),
  setGridDensity: (gridDensity) => set({ gridDensity }),

  toggleSelect: (id, multi = true, range = false, orderedIds = []) => {
    set((state) => {
      if (range && state.lastSelectedId && orderedIds.length > 0) {
        const a = orderedIds.indexOf(state.lastSelectedId);
        const b = orderedIds.indexOf(id);
        if (a !== -1 && b !== -1) {
          const [start, end] = a < b ? [a, b] : [b, a];
          const slice = orderedIds.slice(start, end + 1);
          const merged = Array.from(new Set([...state.selectedIds, ...slice]));
          return { selectedIds: merged, focusedItemId: id, lastSelectedId: id };
        }
      }

      const exists = state.selectedIds.includes(id);
      if (!multi) {
        return {
          selectedIds: exists && state.selectedIds.length === 1 ? [] : [id],
          focusedItemId: id,
          lastSelectedId: id,
        };
      }
      return {
        selectedIds: exists
          ? state.selectedIds.filter((s) => s !== id)
          : [...state.selectedIds, id],
        focusedItemId: id,
        lastSelectedId: id,
      };
    });
  },

  selectAllFiltered: (ids) => set({ selectedIds: ids }),
  clearSelection: () => set({ selectedIds: [], lastSelectedId: null }),
  setFocusedItemId: (focusedItemId) => set({ focusedItemId }),
  openPreview: (id) => set({ previewItemId: id, focusedItemId: id }),
  closePreview: () => set({ previewItemId: null }),

  navigatePreview: (delta, orderedIds) => {
    set((state) => {
      if (orderedIds.length === 0) return state;
      const current = state.previewItemId ?? state.focusedItemId ?? orderedIds[0];
      const idx = orderedIds.indexOf(current);
      if (idx === -1) {
        const nextId = orderedIds[0];
        return { previewItemId: state.previewItemId ? nextId : null, focusedItemId: nextId };
      }
      const nextIdx = (idx + delta + orderedIds.length) % orderedIds.length;
      const nextId = orderedIds[nextIdx];
      return {
        previewItemId: state.previewItemId ? nextId : null,
        focusedItemId: nextId,
      };
    });
  },

  markExported: (mediaId, outputPath) => {
    set((state) => ({
      items: state.items.map((item) =>
        item.id === mediaId
          ? { ...item, isExported: true, exportedMp4Path: outputPath }
          : item
      ),
    }));
  },

  updateItemFilePath: (mediaId, localPath) => {
    set((state) => ({
      items: state.items.map((item) =>
        item.id === mediaId ? { ...item, filePath: localPath } : item
      ),
    }));
  },

  updatePreviewAssets: (mediaId, thumbnailPath, spriteSheetPath) => {
    set((state) => ({
      items: state.items.map((item) =>
        item.id === mediaId
          ? {
              ...item,
              thumbnailPath: thumbnailPath ?? item.thumbnailPath,
              spriteSheetPath: spriteSheetPath ?? item.spriteSheetPath,
            }
          : item
      ),
    }));
  },

  saveVideoTrim: async (mediaId, trimStart, trimEnd) => {
    const target = get().items.find((i) => i.id === mediaId);
    if (!target) return;
    const fp = target.fingerprint;
    set((state) => ({
      items: state.items.map((item) =>
        item.fingerprint === fp ? { ...item, trimStart, trimEnd } : item
      ),
    }));
    await tauriApi.saveVideoTrim(fp, trimStart, trimEnd);
  },

  clearVideoTrim: async (mediaId) => {
    const target = get().items.find((i) => i.id === mediaId);
    if (!target) return;
    const fp = target.fingerprint;
    set((state) => ({
      items: state.items.map((item) =>
        item.fingerprint === fp ? { ...item, trimStart: null, trimEnd: null } : item
      ),
    }));
    await tauriApi.clearVideoTrim(fp);
  },

  clearVideoTrimLocal: (mediaId) => {
    const target = get().items.find((i) => i.id === mediaId);
    if (!target) return;
    const fp = target.fingerprint;
    set((state) => ({
      items: state.items.map((item) =>
        item.fingerprint === fp ? { ...item, trimStart: null, trimEnd: null } : item
      ),
    }));
  },
}));
