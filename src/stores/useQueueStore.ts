import { create } from 'zustand';
import {
  getImageTargetExtension,
  getTrimRange,
  isTauriRuntime,
  resolveNamingTemplate,
} from '@/lib/utils';
import { tauriApi } from '@/services/tauriApi';
import { useMediaStore } from '@/stores/useMediaStore';
import type {
  ExportPreset,
  ImageExportPreset,
  MediaItem,
  TranscodeProgressEvent,
  TranscodeTask,
} from '@/types/media';

interface QueueState {
  tasks: TranscodeTask[];
  isExpanded: boolean;
  isOpen: boolean;
  diskWarning: string | null;

  toggleExpanded: () => void;
  setOpen: (open: boolean) => void;
  setDiskWarning: (warning: string | null) => void;
  enqueueBatch: (params: {
    items: MediaItem[];
    outputDir: string;
    namingTemplate: string;
    preset: ExportPreset;
    imagePreset: ImageExportPreset;
    encoderId: string;
    maxConcurrency: number;
    clearTrimOnSuccess?: boolean;
  }) => Promise<void>;
  handleProgressEvent: (evt: TranscodeProgressEvent) => void;
  retryTask: (taskId: string) => Promise<void>;
  removeTask: (taskId: string) => void;
  clearCompleted: () => void;
}

function runSimulatedTask(task: TranscodeTask, onEvent: (e: TranscodeProgressEvent) => void) {
  if (task.mediaType === 'screenshot') {
    onEvent({
      taskId: task.taskId,
      mediaId: task.mediaId,
      fileName: task.fileName,
      status: 'running',
      progress: 40,
      speed: null,
      etaSec: 1,
      outputPath: task.outputPath,
    });
    window.setTimeout(() => {
      onEvent({
        taskId: task.taskId,
        mediaId: task.mediaId,
        fileName: task.fileName,
        status: 'completed',
        progress: 100,
        speed: null,
        etaSec: 0,
        outputPath: task.outputPath,
        verified: true,
      });
    }, 550 + Math.round(Math.random() * 550));
    return;
  }

  let pct = 0;
  const shouldSimulateError = task.fileName.includes('copy') && task.progress === 0;
  const totalSec = Math.max(4, Math.min(18, Math.round((task.durationSec ?? 20) / 8)));
  const tickMs = 260;
  const step = 100 / ((totalSec * 1000) / tickMs);

  const timer = window.setInterval(() => {
    pct = Math.min(100, pct + step * (0.75 + Math.random() * 0.5));
    if (shouldSimulateError && pct >= 38) {
      window.clearInterval(timer);
      onEvent({
        taskId: task.taskId,
        mediaId: task.mediaId,
        fileName: task.fileName,
        status: 'failed',
        progress: 38,
        speed: null,
        etaSec: null,
        outputPath: task.outputPath,
        verified: false,
        error: '模拟错误：源文件读取超时，点击右侧「重试」可单独恢复此任务。',
      });
      return;
    }

    if (pct >= 100) {
      window.clearInterval(timer);
      onEvent({
        taskId: task.taskId,
        mediaId: task.mediaId,
        fileName: task.fileName,
        status: 'verifying',
        progress: 99.5,
        speed: '4.2x',
        etaSec: 1,
        outputPath: task.outputPath,
      });
      window.setTimeout(() => {
        onEvent({
          taskId: task.taskId,
          mediaId: task.mediaId,
          fileName: task.fileName,
          status: 'completed',
          progress: 100,
          speed: '4.2x',
          etaSec: 0,
          outputPath: task.outputPath,
          verified: true,
        });
      }, 420);
      return;
    }

    const eta = Math.max(1, Math.round(((100 - pct) / 100) * totalSec));
    onEvent({
      taskId: task.taskId,
      mediaId: task.mediaId,
      fileName: task.fileName,
      status: 'running',
      progress: Number(pct.toFixed(1)),
      speed: '4.2x',
      etaSec: eta,
      outputPath: task.outputPath,
    });
  }, tickMs);
}

export const useQueueStore = create<QueueState>((set, get) => ({
  tasks: [],
  isExpanded: true,
  isOpen: false,
  diskWarning: null,

  toggleExpanded: () => set((s) => ({ isExpanded: !s.isExpanded })),
  setOpen: (isOpen) => set({ isOpen }),
  setDiskWarning: (diskWarning) => set({ diskWarning }),

  enqueueBatch: async ({
    items,
    outputDir,
    namingTemplate,
    preset,
    imagePreset,
    encoderId,
    maxConcurrency,
    clearTrimOnSuccess = false,
  }) => {
    if (items.length === 0) return;

    const totalBytes = items.reduce((acc, i) => acc + i.fileSize, 0);
    const spaceCheck = await tauriApi.checkDiskSpace(outputDir, totalBytes);
    if (!spaceCheck.sufficient) {
      set({
        diskWarning: spaceCheck.warningMessage ?? '目标磁盘空间不足，请清理空间或更换输出目录。',
        isOpen: true,
        isExpanded: true,
      });
      return;
    }

    const newTasks: TranscodeTask[] = items.map((item, idx) => {
      const taskId = crypto.randomUUID();
      const trim = getTrimRange(item);
      const targetExt =
        item.mediaType === 'screenshot'
          ? getImageTargetExtension(imagePreset, item.extension)
          : 'mp4';
      const fileOut = `${outputDir.replace(/[\\/]+$/, '')}/${resolveNamingTemplate(
        namingTemplate,
        item,
        idx,
        targetExt,
        item.mediaType === 'video' && Boolean(trim)
      )}`;
      return {
        taskId,
        mediaId: item.id,
        fingerprint: item.fingerprint,
        filePath: item.filePath,
        fileName: item.fileName,
        gameName: item.gameName,
        capturedAt: item.capturedAt,
        fileSize: item.fileSize,
        width: item.width,
        height: item.height,
        durationSec: item.durationSec,
        isHdr: item.isHdr,
        mediaType: item.mediaType,
        extension: item.extension,
        trimStart: trim?.start ?? null,
        trimEnd: trim?.end ?? null,
        clearTrimOnSuccess,
        outputDir,
        namingTemplate,
        preset,
        imagePreset,
        encoderId,
        status: 'queued',
        progress: 0,
        speed: null,
        etaSec: null,
        outputPath: fileOut,
        verified: null,
        error: null,
        createdAt: Date.now() + idx,
      };
    });

    set((state) => ({
      tasks: [...newTasks, ...state.tasks],
      isOpen: true,
      isExpanded: true,
      diskWarning: null,
    }));

    const isDemo = useMediaStore.getState().isDemoMode || !isTauriRuntime();
    if (isDemo) {
      newTasks.forEach((task) => runSimulatedTask(task, get().handleProgressEvent));
      return;
    }

    try {
      await tauriApi.startTranscodeBatch({
        items: newTasks.map((t) => ({
          taskId: t.taskId,
          mediaId: t.mediaId,
          fingerprint: t.fingerprint,
          filePath: t.filePath,
          fileName: t.fileName,
          gameName: t.gameName,
          capturedAt: t.capturedAt,
          fileSize: t.fileSize,
          width: t.width,
          height: t.height,
          durationSec: t.durationSec,
          isHdr: t.isHdr,
          mediaType: t.mediaType,
          extension: t.extension,
          trimStart: t.trimStart ?? null,
          trimEnd: t.trimEnd ?? null,
        })),
        outputDir,
        namingTemplate,
        preset,
        imagePreset,
        encoderId,
        maxConcurrency,
        clearTrimOnSuccess,
      });
    } catch (err) {
      const msg = typeof err === 'string' ? err : err instanceof Error ? err.message : '启动导出失败';
      set((state) => ({
        tasks: state.tasks.map((t) =>
          newTasks.some((nt) => nt.taskId === t.taskId)
            ? { ...t, status: 'failed', error: msg }
            : t
        ),
        diskWarning: msg.includes('空间') ? msg : state.diskWarning,
      }));
    }
  },

  handleProgressEvent: (evt) => {
    set((state) => ({
      tasks: state.tasks.map((t) =>
        t.taskId === evt.taskId
          ? {
              ...t,
              status: evt.status,
              progress: evt.progress,
              speed: evt.speed ?? t.speed,
              etaSec: evt.etaSec ?? t.etaSec,
              outputPath: evt.outputPath ?? t.outputPath,
              verified: evt.verified ?? t.verified,
              error: evt.error ?? null,
            }
          : t
      ),
    }));

    if (evt.status === 'completed' && evt.outputPath) {
      const finishedTask = get().tasks.find((t) => t.taskId === evt.taskId);
      const mediaStore = useMediaStore.getState();
      mediaStore.markExported(evt.mediaId, evt.outputPath);
      if (
        finishedTask?.clearTrimOnSuccess &&
        finishedTask.trimStart != null &&
        finishedTask.trimEnd != null
      ) {
        if (mediaStore.isDemoMode || !isTauriRuntime()) {
          void mediaStore.clearVideoTrim(finishedTask.mediaId);
        } else {
          mediaStore.clearVideoTrimLocal(finishedTask.mediaId);
        }
      }
    }
  },

  retryTask: async (taskId) => {
    const task = get().tasks.find((t) => t.taskId === taskId);
    if (!task) return;

    set((state) => ({
      tasks: state.tasks.map((t) =>
        t.taskId === taskId
          ? { ...t, status: 'queued', progress: 0.1, error: null, etaSec: null }
          : t
      ),
    }));

    const updated = get().tasks.find((t) => t.taskId === taskId);
    if (!updated) return;

    const isDemo = useMediaStore.getState().isDemoMode || !isTauriRuntime();
    if (isDemo) {
      runSimulatedTask({ ...updated, progress: 0.1 }, get().handleProgressEvent);
      return;
    }

    try {
      await tauriApi.startTranscodeBatch({
        items: [
          {
            taskId: updated.taskId,
            mediaId: updated.mediaId,
            fingerprint: updated.fingerprint,
            filePath: updated.filePath,
            fileName: updated.fileName,
            gameName: updated.gameName,
            capturedAt: updated.capturedAt,
            fileSize: updated.fileSize,
            width: updated.width,
            height: updated.height,
            durationSec: updated.durationSec,
            isHdr: updated.isHdr,
            mediaType: updated.mediaType,
            extension: updated.extension,
            trimStart: updated.trimStart ?? null,
            trimEnd: updated.trimEnd ?? null,
          },
        ],
        outputDir: updated.outputDir,
        namingTemplate: updated.namingTemplate,
        preset: updated.preset,
        imagePreset: updated.imagePreset,
        encoderId: updated.encoderId,
        maxConcurrency: 1,
        clearTrimOnSuccess: updated.clearTrimOnSuccess ?? false,
      });
    } catch (err) {
      const msg = typeof err === 'string' ? err : err instanceof Error ? err.message : '重试失败';
      set((state) => ({
        tasks: state.tasks.map((t) =>
          t.taskId === taskId ? { ...t, status: 'failed', error: msg } : t
        ),
      }));
    }
  },

  removeTask: (taskId) =>
    set((state) => {
      const next = state.tasks.filter((t) => t.taskId !== taskId);
      return { tasks: next, isOpen: next.length > 0 ? state.isOpen : false };
    }),

  clearCompleted: () =>
    set((state) => {
      const next = state.tasks.filter((t) => t.status !== 'completed');
      return { tasks: next, isOpen: next.length > 0 ? state.isOpen : false };
    }),
}));
