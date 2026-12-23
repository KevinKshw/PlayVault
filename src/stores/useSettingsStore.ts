import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { tauriApi } from '@/services/tauriApi';
import type {
  CacheStats,
  ExportPreset,
  FfmpegDownloadProgressEvent,
  FfmpegDownloadStage,
  FfmpegStatus,
  FfmpegVerifyResult,
  HardwareEncoder,
  ImageExportPreset,
  PsnCloudStatus,
} from '@/types/media';

export interface FfmpegDownloadState {
  stage: FfmpegDownloadStage;
  progress: number;
  downloadedBytes: number;
  totalBytes: number | null;
  message: string;
  error: string | null;
  installedPath: string | null;
}

const INITIAL_FFMPEG_DOWNLOAD: FfmpegDownloadState = {
  stage: 'idle',
  progress: 0,
  downloadedBytes: 0,
  totalBytes: null,
  message: '',
  error: null,
  installedPath: null,
};

interface SettingsState {
  outputDir: string;
  namingTemplate: string;
  defaultPreset: ExportPreset;
  defaultImagePreset: ImageExportPreset;
  selectedEncoderId: string;
  maxConcurrency: number;
  customFfmpegPath: string;
  ffmpegStatus: FfmpegStatus | null;
  hardwareEncoders: HardwareEncoder[];
  psnStatus: PsnCloudStatus | null;
  cacheStats: CacheStats | null;
  isProbing: boolean;
  isConnectingPsn: boolean;
  ffmpegDownload: FfmpegDownloadState;
  ffmpegVerifyResult: FfmpegVerifyResult | null;

  setOutputDir: (dir: string) => void;
  setNamingTemplate: (tpl: string) => void;
  setDefaultPreset: (preset: ExportPreset) => void;
  setDefaultImagePreset: (preset: ImageExportPreset) => void;
  setSelectedEncoderId: (id: string) => void;
  setMaxConcurrency: (n: number) => void;
  setCustomFfmpegPath: (path: string) => void;
  probeEnvironment: () => Promise<void>;
  refreshCacheStats: () => Promise<void>;
  clearCache: () => Promise<void>;
  refreshPsnStatus: () => Promise<void>;
  savePsnNpsso: (npsso: string) => Promise<void>;
  disconnectPsn: () => Promise<void>;
  handleFfmpegDownloadEvent: (evt: FfmpegDownloadProgressEvent) => void;
  startFfmpegDownload: () => Promise<void>;
  resetFfmpegDownload: () => void;
  checkPendingFfmpegVerify: () => Promise<void>;
  dismissFfmpegVerifyResult: () => void;
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set, get) => ({
      outputDir: 'E:/PS5_Exports',
      namingTemplate: '{game}_{date}_{index}',
      defaultPreset: 'sdrCompatible',
      defaultImagePreset: 'original_copy',
      selectedEncoderId: 'libx264',
      maxConcurrency: 2,
      customFfmpegPath: '',
      ffmpegStatus: null,
      hardwareEncoders: [],
      psnStatus: null,
      cacheStats: null,
      isProbing: false,
      isConnectingPsn: false,
      ffmpegDownload: INITIAL_FFMPEG_DOWNLOAD,
      ffmpegVerifyResult: null,

      setOutputDir: (outputDir) => set({ outputDir }),
      setNamingTemplate: (namingTemplate) => set({ namingTemplate }),
      setDefaultPreset: (defaultPreset) => set({ defaultPreset }),
      setDefaultImagePreset: (defaultImagePreset) => set({ defaultImagePreset }),
      setSelectedEncoderId: (selectedEncoderId) => set({ selectedEncoderId }),
      setMaxConcurrency: (maxConcurrency) => set({ maxConcurrency: Math.min(4, Math.max(1, maxConcurrency)) }),
      setCustomFfmpegPath: (customFfmpegPath) => set({ customFfmpegPath }),

      probeEnvironment: async () => {
        set({ isProbing: true });
        try {
          const customPath = get().customFfmpegPath.trim() || null;
          // Ensure backend custom_ffmpeg_path is synced before probing encoders.
          const ffmpegStatus = await tauriApi.checkFfmpegStatus(customPath);
          const [encoders, cacheStats, psnStatus] = await Promise.all([
            tauriApi.probeHardwareEncoders(),
            tauriApi.getCacheStats(),
            tauriApi.getPsnStatus(),
          ]);

          const currentEnc = get().selectedEncoderId;
          const hasCurrent = encoders.some((e) => e.id === currentEnc);
          const recommended = encoders.find((e) => e.recommended) ?? encoders[0];

          set({
            ffmpegStatus,
            hardwareEncoders: encoders,
            cacheStats,
            psnStatus,
            selectedEncoderId: hasCurrent ? currentEnc : (recommended?.id ?? 'libx264'),
          });
        } finally {
          set({ isProbing: false });
        }
      },

      refreshCacheStats: async () => {
        const cacheStats = await tauriApi.getCacheStats();
        set({ cacheStats });
      },

      clearCache: async () => {
        const cacheStats = await tauriApi.clearMediaCache();
        set({ cacheStats });
      },

      refreshPsnStatus: async () => {
        const psnStatus = await tauriApi.getPsnStatus();
        set({ psnStatus });
      },

      savePsnNpsso: async (npsso: string) => {
        set({ isConnectingPsn: true });
        try {
          const psnStatus = await tauriApi.connectPsnNpsso(npsso);
          set({ psnStatus });
        } finally {
          set({ isConnectingPsn: false });
        }
      },

      disconnectPsn: async () => {
        set({ isConnectingPsn: true });
        try {
          const psnStatus = await tauriApi.disconnectPsn();
          set({ psnStatus });
        } finally {
          set({ isConnectingPsn: false });
        }
      },

      handleFfmpegDownloadEvent: (evt: FfmpegDownloadProgressEvent) => {
        set((state) => ({
          ffmpegDownload: {
            stage: evt.stage,
            progress: evt.progress,
            downloadedBytes: evt.downloadedBytes,
            totalBytes: evt.totalBytes ?? null,
            message: evt.message,
            error: evt.error ?? null,
            installedPath: evt.installedPath ?? state.ffmpegDownload.installedPath,
          },
          ...(evt.stage === 'completed' && evt.installedPath
            ? { customFfmpegPath: evt.installedPath }
            : {}),
        }));
      },

      startFfmpegDownload: async () => {
        set({
          ffmpegDownload: {
            stage: 'downloading',
            progress: 0,
            downloadedBytes: 0,
            totalBytes: null,
            message: '正在连接下载服务器...',
            error: null,
            installedPath: null,
          },
        });
        try {
          const installedPath = await tauriApi.downloadAndSetupFfmpeg();
          set((state) => ({
            customFfmpegPath: installedPath,
            ffmpegDownload: {
              ...state.ffmpegDownload,
              stage: 'completed',
              progress: 100,
              message: 'FFmpeg 已安装，正在重启以完成环境校验...',
              error: null,
              installedPath,
            },
          }));
        } catch (err) {
          const errorMsg =
            typeof err === 'string'
              ? err
              : err instanceof Error
              ? err.message
              : '下载失败，请检查网络连接';
          set({
            ffmpegDownload: {
              stage: 'error',
              progress: 0,
              downloadedBytes: 0,
              totalBytes: null,
              message: errorMsg,
              error: errorMsg,
              installedPath: null,
            },
          });
        }
      },

      resetFfmpegDownload: () => set({ ffmpegDownload: INITIAL_FFMPEG_DOWNLOAD }),

      checkPendingFfmpegVerify: async () => {
        try {
          const result = await tauriApi.consumePendingFfmpegVerify();
          if (!result) return;
          if (result.ffmpegPath && !get().customFfmpegPath.trim()) {
            set({ customFfmpegPath: result.ffmpegPath });
          }
          set({ ffmpegVerifyResult: result });
          await get().probeEnvironment();
        } catch {
          // Ignore unexpected startup verification errors
        }
      },

      dismissFfmpegVerifyResult: () => set({ ffmpegVerifyResult: null }),
    }),
    {
      name: 'playvault-settings',
      partialize: (state) => ({
        outputDir: state.outputDir,
        namingTemplate: state.namingTemplate,
        defaultPreset: state.defaultPreset,
        defaultImagePreset: state.defaultImagePreset,
        selectedEncoderId: state.selectedEncoderId,
        maxConcurrency: state.maxConcurrency,
        customFfmpegPath: state.customFfmpegPath,
      }),
    }
  )
);
