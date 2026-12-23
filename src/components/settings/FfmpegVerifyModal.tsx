import React from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AlertTriangle, CheckCircle2, Cpu } from 'lucide-react';
import { GlassButton } from '@/components/ui/GlassButton';
import { cn } from '@/lib/utils';
import type { FfmpegVerifyResult, HardwareEncoder } from '@/types/media';

interface FfmpegVerifyModalProps {
  result: FfmpegVerifyResult | null;
  onClose: () => void;
  onOpenSettings: () => void;
  onRetryDownload: () => void;
}

function formatEncoderChipLabel(enc: HardwareEncoder): string {
  if (enc.id.includes('nvenc')) return enc.codec === 'hevc' ? 'NVENC HEVC' : 'NVENC H.264';
  if (enc.id.includes('videotoolbox')) {
    return enc.codec === 'hevc' ? 'VideoToolbox HEVC' : 'VideoToolbox H.264';
  }
  if (enc.id.includes('qsv')) return enc.codec === 'hevc' ? 'QSV HEVC' : 'QSV H.264';
  if (enc.id.includes('amf')) return enc.codec === 'hevc' ? 'AMF HEVC' : 'AMF H.264';
  if (enc.id.includes('vaapi')) return 'VAAPI HEVC';
  return enc.id;
}

function extractShortVersion(versionLine?: string | null): string {
  if (!versionLine) return '未知版本';
  const match = versionLine.match(/ffmpeg version\s+([^\s]+)/i);
  if (match?.[1]) return `FFmpeg ${match[1]}`;
  return versionLine;
}

export const FfmpegVerifyModal: React.FC<FfmpegVerifyModalProps> = ({
  result,
  onClose,
  onOpenSettings,
  onRetryDownload,
}) => {
  return (
    <AnimatePresence>
      {result && (
        <motion.div
          key="ffmpeg-verify-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={result.success ? onClose : undefined}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/65 p-5 backdrop-blur-sm"
        >
          <motion.div
            key="ffmpeg-verify-modal"
            initial={{ opacity: 0, scale: 0.95, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 12 }}
            transition={{ type: 'spring', bounce: 0, duration: 0.3 }}
            onClick={(e) => e.stopPropagation()}
            className="apple-glass-card w-full max-w-md rounded-[20px] p-6"
          >
            {result.success ? (
              <div className="space-y-4">
                <div className="flex flex-col items-center text-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-full border border-[#30D158]/35 bg-[#30D158]/15">
                    <CheckCircle2 className="h-6 w-6 text-[#30D158]" />
                  </div>
                  <h3 className="mt-3 text-[16px] font-semibold tracking-[-0.015em] text-[#F5F5F7]">
                    FFmpeg 配置成功！
                  </h3>
                  <p className="mt-1 text-[12px] text-white/55">
                    已自动完成 FFmpeg / FFprobe 环境与硬件编码器校验
                  </p>
                </div>

                <div className="space-y-2 rounded-[12px] border border-white/[0.08] bg-white/[0.04] p-3.5 text-[12px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-white/50">识别版本</span>
                    <span className="font-mono font-medium text-[#F5F5F7] tabular-nums">
                      {extractShortVersion(result.ffmpegVersion)}
                    </span>
                  </div>
                  {result.ffmpegPath && (
                    <div className="truncate font-mono text-[10px] text-white/40" title={result.ffmpegPath}>
                      {result.ffmpegPath}
                    </div>
                  )}
                </div>

                {result.encoders.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-1.5 text-[11px] font-medium text-white/55">
                      <Cpu className="h-3.5 w-3.5 text-[#409CFF]" />
                      已就绪编码器
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {result.encoders.map((enc) => {
                        const isHardware = enc.vendor !== 'CPU';
                        return (
                          <span
                            key={enc.id}
                            className={cn(
                              'rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium',
                              isHardware || enc.recommended
                                ? 'border-[#0A84FF]/35 bg-[#0A84FF]/15 text-[#64B5FF]'
                                : 'border-white/[0.1] bg-white/[0.06] text-white/75'
                            )}
                          >
                            {formatEncoderChipLabel(enc)}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="pt-1">
                  <GlassButton variant="primary" className="w-full justify-center" onClick={onClose}>
                    开始使用
                  </GlassButton>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-col items-center text-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-full border border-[#FF6961]/35 bg-[#FF6961]/15">
                    <AlertTriangle className="h-6 w-6 text-[#FF6961]" />
                  </div>
                  <h3 className="mt-3 text-[16px] font-semibold tracking-[-0.015em] text-[#F5F5F7]">
                    FFmpeg 自动校验未通过
                  </h3>
                  <p className="mt-1 text-[12px] text-white/55">
                    重启后检测环境时遇到以下问题，请排查或重新下载
                  </p>
                </div>

                <div className="rounded-[12px] border border-[#FF6961]/25 bg-[#FF6961]/10 p-3.5 text-[12px] leading-relaxed text-[#FFB4B0]">
                  {result.errorSummary ?? '无法验证 FFmpeg 或 FFprobe 可执行文件。'}
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <GlassButton variant="secondary" onClick={onOpenSettings}>
                    前往偏好设置排查
                  </GlassButton>
                  <GlassButton variant="primary" onClick={onRetryDownload}>
                    重试下载
                  </GlassButton>
                </div>
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
