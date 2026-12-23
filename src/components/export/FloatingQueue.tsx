import React from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FolderOpen,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { cn, formatEta } from '@/lib/utils';
import { tauriApi } from '@/services/tauriApi';
import { useQueueStore } from '@/stores/useQueueStore';

export const FloatingQueue: React.FC = () => {
  const {
    tasks,
    isExpanded,
    isOpen,
    diskWarning,
    toggleExpanded,
    setOpen,
    setDiskWarning,
    retryTask,
    removeTask,
    clearCompleted,
  } = useQueueStore();

  const runningCount = tasks.filter(
    (t) => t.status === 'queued' || t.status === 'running' || t.status === 'verifying'
  ).length;
  const failedCount = tasks.filter((t) => t.status === 'failed').length;
  const completedCount = tasks.filter((t) => t.status === 'completed').length;

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.section
          key="floating-queue"
          initial={{ opacity: 0, y: 20, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 20, scale: 0.96 }}
          transition={{ type: 'spring', bounce: 0, duration: 0.34 }}
          aria-label="转码队列"
          className="apple-glass-float fixed bottom-5 right-5 z-40 w-[348px] max-w-[calc(100vw-2.5rem)] overflow-hidden rounded-[16px]"
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
            <button
              type="button"
              onClick={toggleExpanded}
              className="flex min-w-0 flex-1 items-center gap-2 text-left"
            >
              <span
                className={cn(
                  'h-2 w-2 shrink-0 rounded-full',
                  failedCount > 0
                    ? 'bg-[#FF453A]'
                    : runningCount > 0
                    ? 'bg-[#0A84FF] animate-pulse'
                    : 'bg-[#30D158]'
                )}
              />
              <span className="truncate text-[13px] font-semibold tracking-[-0.01em] text-[#F5F5F7]">
                转码队列
              </span>
              <span className="text-[11px] text-white/45 tabular-nums">
                {runningCount > 0
                  ? `${runningCount} 进行中`
                  : failedCount > 0
                  ? `${failedCount} 失败`
                  : `${completedCount} 已完成`}
              </span>
            </button>

            <div className="flex items-center gap-1">
              {completedCount > 0 && (
                <button
                  type="button"
                  onClick={clearCompleted}
                  title="清除已完成"
                  className="apple-pressable rounded-[7px] p-1 text-white/45 hover:bg-white/[0.08] hover:text-white"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={toggleExpanded}
                title={isExpanded ? '收起' : '展开'}
                className="apple-pressable rounded-[7px] p-1 text-white/45 hover:bg-white/[0.08] hover:text-white"
              >
                {isExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                title="隐藏面板"
                className="apple-pressable rounded-[7px] p-1 text-white/45 hover:bg-white/[0.08] hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Expanded body */}
          <AnimatePresence initial={false}>
            {isExpanded && (
              <motion.div
                key="queue-body"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.22, ease: 'easeOut' }}
                className="overflow-hidden border-t border-white/[0.08]"
              >
                {/* Disk space warning */}
                {diskWarning && (
                  <div className="m-2.5 flex items-start gap-2 rounded-[10px] border border-[#FFD60A]/30 bg-[#FFD60A]/12 p-2.5 text-[11px] leading-relaxed text-[#FFE566]">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <div className="flex-1">{diskWarning}</div>
                    <button
                      type="button"
                      onClick={() => setDiskWarning(null)}
                      className="text-white/50 hover:text-white"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                )}

                <div className="apple-scroll max-h-[280px] divide-y divide-white/[0.06] overflow-y-auto">
                  {tasks.length === 0 ? (
                    <div className="px-4 py-6 text-center text-[12px] text-white/40">
                      暂无转码任务
                    </div>
                  ) : (
                    tasks.map((task) => {
                      const ratio = Math.max(0, Math.min(1, task.progress / 100));
                      return (
                        <div key={task.taskId} className="px-3.5 py-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-[12px] font-medium text-[#F5F5F7]">
                                {task.fileName}
                              </p>
                              <div className="mt-0.5 flex items-center gap-2 text-[11px] text-white/45 tabular-nums">
                                {task.status === 'queued' && <span>排队等待中…</span>}
                                {task.status === 'running' && (
                                  <>
                                    <span>{task.progress.toFixed(0)}%</span>
                                    {task.speed && <span>· {task.speed}</span>}
                                    <span>· 剩余 {formatEta(task.etaSec)}</span>
                                  </>
                                )}
                                {task.status === 'verifying' && (
                                  <span className="text-[#64B5FF]">正在校验输出文件…</span>
                                )}
                                {task.status === 'completed' && (
                                  <span className="inline-flex items-center gap-1 text-[#30D158]">
                                    <CheckCircle2 className="h-3 w-3" />
                                    {task.verified === false ? '已完成（未校验）' : '导出并校验完成'}
                                  </span>
                                )}
                                {task.status === 'failed' && (
                                  <span className="text-[#FF6961]">转码失败</span>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              {task.status === 'failed' && (
                                <button
                                  type="button"
                                  onClick={() => void retryTask(task.taskId)}
                                  title="重试此任务"
                                  className="apple-pressable rounded-[6px] bg-white/[0.08] p-1 text-white/80 hover:bg-white/[0.15] hover:text-white"
                                >
                                  <RotateCcw className="h-3.5 w-3.5" />
                                </button>
                              )}
                              {task.outputPath && task.status === 'completed' && (
                                <button
                                  type="button"
                                  onClick={() => void tauriApi.revealInFolder(task.outputPath!)}
                                  title="在文件夹中显示"
                                  className="apple-pressable rounded-[6px] p-1 text-white/60 hover:bg-white/[0.1] hover:text-white"
                                >
                                  <FolderOpen className="h-3.5 w-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => removeTask(task.taskId)}
                                title="移除记录"
                                className="apple-pressable rounded-[6px] p-1 text-white/35 hover:bg-white/[0.08] hover:text-white/80"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>

                          {/* Hardware-accelerated scaleX progress bar */}
                          {(task.status === 'running' ||
                            task.status === 'verifying' ||
                            task.status === 'queued') && (
                            <div className="mt-2 h-[4px] w-full overflow-hidden rounded-full bg-white/[0.1]">
                              <div
                                className="h-full w-full origin-left rounded-full bg-[#0A84FF] transition-transform duration-200 ease-out"
                                style={{ transform: `scaleX(${task.status === 'queued' ? 0.04 : ratio})` }}
                              />
                            </div>
                          )}

                          {/* Isolated per-task error details */}
                          {task.status === 'failed' && task.error && (
                            <p className="mt-1.5 rounded-[7px] bg-[#FF453A]/12 px-2 py-1 text-[11px] leading-snug text-[#FF8A84]">
                              {task.error}
                            </p>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.section>
      )}
    </AnimatePresence>
  );
};
