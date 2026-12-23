import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  CheckCircle2,
  FolderOpen,
  HardDrive,
  Image as ImageIcon,
  Sparkles,
  X,
} from 'lucide-react';
import { GlassButton } from '@/components/ui/GlassButton';
import {
  cn,
  formatFileSize,
  getImageTargetExtension,
  hasValidTrim,
  resolveNamingTemplate,
} from '@/lib/utils';
import { tauriApi } from '@/services/tauriApi';
import { useQueueStore } from '@/stores/useQueueStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import type {
  DiskSpaceCheck,
  ExportPreset,
  ImageExportPreset,
  MediaItem,
} from '@/types/media';

interface ExportModalProps {
  open: boolean;
  items: MediaItem[];
  onClose: () => void;
  onExportStarted: () => void;
}

const PRESETS: Array<{
  id: ExportPreset;
  title: string;
  desc: string;
  badge: string;
}> = [
  {
    id: 'sdrCompatible',
    title: 'SDR 高兼容',
    desc: 'HDR 自动 Tone-Map 转 BT.709，微信/剪映/网页即播',
    badge: '推荐',
  },
  {
    id: 'hdrMaster',
    title: 'HDR10 母带',
    desc: '保留 BT.2020 / PQ 色域，10-bit HEVC 高码率封装',
    badge: '10-bit',
  },
  {
    id: 'fastShare1080p',
    title: '1080p 轻量分享',
    desc: '缩小分辨率并压缩体积，适合快速发送与社媒上传',
    badge: '小体积',
  },
];

const IMAGE_PRESETS: Array<{
  id: ImageExportPreset;
  title: string;
  desc: string;
  badge: string;
}> = [
  {
    id: 'original_copy',
    title: '原图无损归档',
    desc: '按命名模板直接复制原文件，不做重编码',
    badge: '原画',
  },
  {
    id: 'image_lossless_png',
    title: '无损 PNG',
    desc: '转为标准 .png 格式，适合收藏与后期处理',
    badge: '无损',
  },
  {
    id: 'image_social_jpg',
    title: '社交平台 JPG',
    desc: '高画质 .jpg（~88%），方便发微信 / B站',
    badge: '推荐',
  },
  {
    id: 'image_webp',
    title: '高压缩 WebP',
    desc: '转为 .webp（85%），大幅节省归档空间',
    badge: '省空间',
  },
];

const TEMPLATE_TOKENS = ['{game}', '{date}', '{time}', '{index}', '{res}', '{orig}'];

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  items,
  onClose,
  onExportStarted,
}) => {
  const {
    outputDir,
    namingTemplate,
    defaultPreset,
    defaultImagePreset,
    selectedEncoderId,
    maxConcurrency,
    hardwareEncoders,
    setOutputDir,
    setNamingTemplate,
    setDefaultPreset,
    setDefaultImagePreset,
    setSelectedEncoderId,
  } = useSettingsStore();

  const enqueueBatch = useQueueStore((s) => s.enqueueBatch);
  const [diskCheck, setDiskCheck] = useState<DiskSpaceCheck | null>(null);
  const [clearTrimOnSuccess, setClearTrimOnSuccess] = useState(false);

  const videoItems = items.filter((i) => i.mediaType === 'video');
  const trimmedVideoItems = videoItems.filter((i) => hasValidTrim(i));
  const imageItems = items.filter((i) => i.mediaType === 'screenshot');
  const hasVideos = videoItems.length > 0;
  const hasImages = imageItems.length > 0;
  const isMixed = hasVideos && hasImages;

  const totalBytes = items.reduce((sum, i) => sum + i.fileSize, 0);
  const sampleVideo = videoItems[0];
  const sampleImage = imageItems[0];

  useEffect(() => {
    if (open) setClearTrimOnSuccess(false);
  }, [open]);

  useEffect(() => {
    if (!open || !outputDir) return;
    let cancelled = false;
    tauriApi
      .checkDiskSpace(outputDir, totalBytes)
      .then((res) => {
        if (!cancelled) setDiskCheck(res);
      })
      .catch(() => {
        if (!cancelled) setDiskCheck(null);
      });
    return () => {
      cancelled = true;
    };
  }, [open, outputDir, totalBytes]);

  const handleBrowseOutput = async () => {
    const picked = await tauriApi.pickFolder('选择导出目录');
    if (picked) setOutputDir(picked);
  };

  const handleSelectPreset = (presetId: ExportPreset) => {
    setDefaultPreset(presetId);
    if (presetId === 'hdrMaster') {
      const current = hardwareEncoders.find((e) => e.id === selectedEncoderId);
      if (!current || !current.supportsHdr) {
        const hdrEncoder = hardwareEncoders.find((e) => e.supportsHdr);
        if (hdrEncoder) {
          setSelectedEncoderId(hdrEncoder.id);
        }
      }
    }
  };

  const handleConfirm = async () => {
    await enqueueBatch({
      items,
      outputDir,
      namingTemplate,
      preset: defaultPreset,
      imagePreset: defaultImagePreset,
      encoderId: selectedEncoderId,
      maxConcurrency,
      clearTrimOnSuccess,
    });
    onExportStarted();
    onClose();
  };

  const modalTitle = isMixed
    ? '批量导出媒体'
    : hasImages
    ? '导出图片'
    : '导出为 MP4';

  const trimNote =
    trimmedVideoItems.length > 0 ? `（含 ${trimmedVideoItems.length} 个已裁剪片段）` : '';

  const modalSubtitle = isMixed
    ? `已选 ${videoItems.length} 个视频 + ${imageItems.length} 张截图${trimNote} · 共 ${formatFileSize(totalBytes)}`
    : hasImages
    ? `已选 ${imageItems.length} 张截图 · 源文件共 ${formatFileSize(totalBytes)}`
    : `已选 ${videoItems.length} 个视频录屏${trimNote} · 源文件共 ${formatFileSize(totalBytes)}`;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="export-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-5 backdrop-blur-sm"
        >
          <motion.div
            key="export-modal"
            initial={{ opacity: 0, scale: 0.95, y: 14 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 14 }}
            transition={{ type: 'spring', bounce: 0, duration: 0.3 }}
            onClick={(e) => e.stopPropagation()}
            className="apple-glass-card flex w-full max-w-xl flex-col overflow-hidden rounded-[20px]"
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-3.5">
              <div>
                <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-[#F5F5F7]">
                  {modalTitle}
                </h2>
                <p className="mt-0.5 text-[12px] text-white/45 tabular-nums">
                  {modalSubtitle}
                </p>
              </div>
              <GlassButton variant="ghost" size="icon" onClick={onClose}>
                <X className="h-4 w-4" />
              </GlassButton>
            </div>

            {/* Body */}
            <div className="apple-scroll max-h-[70vh] space-y-5 overflow-y-auto p-5">
              {/* Output Directory */}
              <div className="space-y-1.5">
                <label className="text-[12px] font-medium text-white/75">输出目录</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={outputDir}
                    onChange={(e) => setOutputDir(e.target.value)}
                    className="h-9 flex-1 rounded-[10px] border border-white/[0.1] bg-white/[0.06] px-3 text-[12px] text-[#F5F5F7] focus:border-[#0A84FF]/60 focus:outline-none"
                  />
                  <GlassButton variant="secondary" onClick={() => void handleBrowseOutput()}>
                    <FolderOpen className="h-4 w-4" />
                    选择
                  </GlassButton>
                </div>

                {/* Disk space preflight indicator */}
                {diskCheck && (
                  <div
                    className={cn(
                      'mt-1.5 flex items-center gap-2 rounded-[9px] border px-2.5 py-1.5 text-[11px] tabular-nums',
                      diskCheck.sufficient
                        ? 'border-[#30D158]/25 bg-[#30D158]/10 text-[#66E588]'
                        : 'border-[#FFD60A]/35 bg-[#FFD60A]/12 text-[#FFE566]'
                    )}
                  >
                    {diskCheck.sufficient ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <HardDrive className="h-3.5 w-3.5 shrink-0 opacity-75" />
                    <span className="truncate">
                      可用 {formatFileSize(diskCheck.availableBytes)} · 预估需要{' '}
                      {formatFileSize(diskCheck.estimatedRequiredBytes)}
                    </span>
                  </div>
                )}
              </div>

              {/* Video Presets (only when videos are selected) */}
              {hasVideos && (
                <div className="space-y-2">
                  <label className="flex items-center gap-1.5 text-[12px] font-medium text-white/75">
                    <Sparkles className="h-3.5 w-3.5 text-[#0A84FF]" />
                    视频预设{isMixed ? `（${videoItems.length} 个录屏）` : ''}
                  </label>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {PRESETS.map((p) => {
                      const active = defaultPreset === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => handleSelectPreset(p.id)}
                          className={cn(
                            'apple-pressable flex flex-col items-start rounded-[12px] border p-3 text-left',
                            active
                              ? 'border-[#0A84FF]/70 bg-[#0A84FF]/15 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]'
                              : 'border-white/[0.09] bg-white/[0.04] hover:bg-white/[0.07]'
                          )}
                        >
                          <div className="flex w-full items-center justify-between gap-1">
                            <span className="text-[12px] font-semibold text-[#F5F5F7]">{p.title}</span>
                            <span
                              className={cn(
                                'rounded px-1.5 py-0.5 text-[9px] font-semibold',
                                active ? 'bg-[#0A84FF] text-white' : 'bg-white/[0.1] text-white/60'
                              )}
                            >
                              {p.badge}
                            </span>
                          </div>
                          <p className="mt-1.5 text-[11px] leading-snug text-white/50">{p.desc}</p>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Image Presets (only when screenshots are selected) */}
              {hasImages && (
                <div className="space-y-2">
                  <label className="flex items-center gap-1.5 text-[12px] font-medium text-white/75">
                    <ImageIcon className="h-3.5 w-3.5 text-[#30D158]" />
                    截图预设{isMixed ? `（${imageItems.length} 张截图）` : ''}
                  </label>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {IMAGE_PRESETS.map((p) => {
                      const active = defaultImagePreset === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setDefaultImagePreset(p.id)}
                          className={cn(
                            'apple-pressable flex flex-col items-start rounded-[12px] border p-3 text-left',
                            active
                              ? 'border-[#0A84FF]/70 bg-[#0A84FF]/15 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]'
                              : 'border-white/[0.09] bg-white/[0.04] hover:bg-white/[0.07]'
                          )}
                        >
                          <div className="flex w-full items-center justify-between gap-1">
                            <span className="text-[12px] font-semibold text-[#F5F5F7]">{p.title}</span>
                            <span
                              className={cn(
                                'rounded px-1.5 py-0.5 text-[9px] font-semibold',
                                active ? 'bg-[#0A84FF] text-white' : 'bg-white/[0.1] text-white/60'
                              )}
                            >
                              {p.badge}
                            </span>
                          </div>
                          <p className="mt-1.5 text-[11px] leading-snug text-white/50">{p.desc}</p>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Naming template */}
              <div className="space-y-1.5">
                <label className="text-[12px] font-medium text-white/75">命名模板</label>
                <input
                  type="text"
                  value={namingTemplate}
                  onChange={(e) => setNamingTemplate(e.target.value)}
                  className="h-9 w-full rounded-[10px] border border-white/[0.1] bg-white/[0.06] px-3 font-mono text-[12px] text-[#F5F5F7] focus:border-[#0A84FF]/60 focus:outline-none"
                />
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {TEMPLATE_TOKENS.map((tok) => (
                    <button
                      key={tok}
                      type="button"
                      onClick={() => setNamingTemplate(`${namingTemplate}_${tok}`)}
                      className="apple-pressable rounded-[6px] border border-white/[0.09] bg-white/[0.05] px-2 py-0.5 font-mono text-[11px] text-white/70 hover:bg-white/[0.1] hover:text-white"
                    >
                      {tok}
                    </button>
                  ))}
                </div>
                <div className="space-y-0.5 pt-1 text-[11px] text-white/45">
                  {sampleVideo && (
                    <p>
                      视频预览：
                      <span className="font-mono text-white/75">
                        {resolveNamingTemplate(
                          namingTemplate,
                          sampleVideo,
                          0,
                          'mp4',
                          hasValidTrim(sampleVideo)
                        )}
                      </span>
                    </p>
                  )}
                  {sampleImage && (
                    <p>
                      截图预览：
                      <span className="font-mono text-white/75">
                        {resolveNamingTemplate(
                          namingTemplate,
                          sampleImage,
                          sampleVideo ? 1 : 0,
                          getImageTargetExtension(defaultImagePreset, sampleImage.extension)
                        )}
                      </span>
                    </p>
                  )}
                </div>
              </div>

              {/* Hardware encoder (only when videos are selected) */}
              {hasVideos && (
                <div className="space-y-1.5">
                  <label className="flex items-center gap-1.5 text-[12px] font-medium text-white/75">
                    <Sparkles className="h-3.5 w-3.5 text-[#0A84FF]" />
                    视频编码器
                  </label>
                  <select
                    value={selectedEncoderId}
                    onChange={(e) => setSelectedEncoderId(e.target.value)}
                    className="h-9 w-full rounded-[10px] border border-white/[0.1] bg-[#222228] px-3 text-[12px] text-[#F5F5F7] focus:border-[#0A84FF]/60 focus:outline-none"
                  >
                    {hardwareEncoders.map((enc) => (
                      <option key={enc.id} value={enc.id}>
                        {enc.name} {enc.recommended ? '（推荐）' : ''} {enc.supportsHdr ? '· 支持 HDR' : ''}
                      </option>
                    ))}
                  </select>
                  {defaultPreset === 'hdrMaster' && (
                    <p className="text-[11px] text-white/45">
                      已启用 <code className="text-white/70">hvc1</code> + 10-bit{' '}
                      <code className="text-white/70">main10</code> 兼容封装（BT.2020 / SMPTE ST 2084），保留原分辨率与帧率。
                    </p>
                  )}
                </div>
              )}

              {trimmedVideoItems.length > 0 && (
                <label className="flex cursor-pointer items-center gap-2.5 rounded-[11px] border border-white/[0.08] bg-white/[0.03] px-3.5 py-2.5 text-[12px] text-white/80 hover:bg-white/[0.06]">
                  <input
                    type="checkbox"
                    checked={clearTrimOnSuccess}
                    onChange={(e) => setClearTrimOnSuccess(e.target.checked)}
                    className="h-4 w-4 rounded accent-[#0A84FF]"
                  />
                  <span>导出成功后自动清除裁剪标记</span>
                  <span className="ml-auto text-[11px] text-white/40 tabular-nums">
                    {trimmedVideoItems.length} 个片段
                  </span>
                </label>
              )}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-end gap-2.5 border-t border-white/[0.08] px-5 py-3.5">
              <GlassButton variant="ghost" onClick={onClose}>
                取消
              </GlassButton>
              <GlassButton
                variant="primary"
                disabled={items.length === 0 || (diskCheck !== null && !diskCheck.sufficient)}
                onClick={() => void handleConfirm()}
              >
                {hasVideos ? `加入导出队列 (${items.length})` : `导出图片 (${imageItems.length})`}
              </GlassButton>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
