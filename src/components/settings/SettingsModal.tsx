import React, { useRef, useState } from 'react';
import { getVersion } from '@tauri-apps/api/app';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  Bug,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Cloud,
  Cpu,
  Database,
  Download,
  ExternalLink,
  FolderOpen,
  Github,
  Info,
  KeyRound,
  Package,
  RefreshCw,
  RotateCw,
  Trash2,
  X,
} from 'lucide-react';
import { GlassButton } from '@/components/ui/GlassButton';
import { cn, formatFileSize, isTauriRuntime } from '@/lib/utils';
import { tauriApi } from '@/services/tauriApi';
import { useMediaStore } from '@/stores/useMediaStore';
import { useSettingsStore } from '@/stores/useSettingsStore';

export type SettingsTab = 'general' | 'ffmpeg' | 'psn' | 'cache' | 'about';

const GITHUB_REPO_URL = 'https://github.com/KevinKshw/PlayVault';

const MIT_LICENSE_TEXT = `MIT License

Copyright (c) 2026 KevinKshw

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;

const THIRD_PARTY_DEPS = [
  { name: 'Tauri', license: 'MIT / Apache-2.0', desc: '跨平台桌面应用框架' },
  { name: 'React', license: 'MIT', desc: '用户界面库' },
  { name: 'FFmpeg', license: 'LGPL / GPL', desc: '音视频编解码与处理' },
  { name: 'SQLite', license: 'Public Domain', desc: '本地媒体库索引' },
];

interface SettingsModalProps {
  open: boolean;
  initialTab?: SettingsTab;
  onClose: () => void;
}

const TABS: Array<{ id: SettingsTab; label: string; icon: React.FC<{ className?: string }> }> = [
  { id: 'general', label: '通用与输出', icon: FolderOpen },
  { id: 'ffmpeg', label: 'FFmpeg 与硬件编码', icon: Cpu },
  { id: 'psn', label: 'PSN 云端', icon: Cloud },
  { id: 'cache', label: '缓存与索引', icon: Database },
  { id: 'about', label: '关于', icon: Info },
];

function extractNpssoToken(raw: string): string {
  const trimmed = raw.trim();
  const jsonMatch = trimmed.match(/"npsso"\s*:\s*"([^"]+)"/i);
  if (jsonMatch?.[1]) {
    return jsonMatch[1].trim();
  }
  return trimmed.replace(/^["'`]+|["'`]+$/g, '').trim();
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  initialTab = 'general',
  onClose,
}) => {
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [npssoInput, setNpssoInput] = useState('');
  const [psnError, setPsnError] = useState<string | null>(null);
  const [appVersion, setAppVersion] = useState('0.1.0');
  const [showLicense, setShowLicense] = useState(false);
  const [relaunchCountdown, setRelaunchCountdown] = useState(2);
  const [relaunchError, setRelaunchError] = useState<string | null>(null);
  const hasTriggeredRelaunchRef = useRef(false);

  React.useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);

  React.useEffect(() => {
    if (!isTauriRuntime()) return;
    let active = true;
    getVersion()
      .then((ver) => {
        if (active && ver) setAppVersion(ver);
      })
      .catch(() => {
        // Keep fallback version
      });
    return () => {
      active = false;
    };
  }, []);

  const {
    outputDir,
    namingTemplate,
    maxConcurrency,
    customFfmpegPath,
    ffmpegStatus,
    hardwareEncoders,
    psnStatus,
    cacheStats,
    isProbing,
    isConnectingPsn,
    ffmpegDownload,
    setOutputDir,
    setNamingTemplate,
    setMaxConcurrency,
    setCustomFfmpegPath,
    probeEnvironment,
    clearCache,
    savePsnNpsso,
    disconnectPsn,
    startFfmpegDownload,
  } = useSettingsStore();

  const isDownloadingFfmpeg =
    ffmpegDownload.stage === 'downloading' ||
    ffmpegDownload.stage === 'extracting' ||
    ffmpegDownload.stage === 'configuring' ||
    ffmpegDownload.stage === 'completed';

  const triggerRelaunch = React.useCallback(async () => {
    if (hasTriggeredRelaunchRef.current) return;
    hasTriggeredRelaunchRef.current = true;
    setRelaunchError(null);
    try {
      await tauriApi.relaunchApp();
    } catch {
      hasTriggeredRelaunchRef.current = false;
      setRelaunchError('自动重启失败，请手动关闭并重新打开 PlayVault 以完成校验。');
    }
  }, []);

  React.useEffect(() => {
    if (ffmpegDownload.stage !== 'completed') {
      hasTriggeredRelaunchRef.current = false;
      setRelaunchCountdown(2);
      setRelaunchError(null);
      return;
    }

    setRelaunchCountdown(2);
    const interval = window.setInterval(() => {
      setRelaunchCountdown((prev) => {
        if (prev <= 1) {
          window.clearInterval(interval);
          void triggerRelaunch();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => window.clearInterval(interval);
  }, [ffmpegDownload.stage, triggerRelaunch]);

  const handleSaveNpsso = async () => {
    setPsnError(null);
    const cleaned = extractNpssoToken(npssoInput);
    try {
      await savePsnNpsso(cleaned);
      setNpssoInput('');
    } catch (err) {
      setPsnError(typeof err === 'string' ? err : err instanceof Error ? err.message : '保存失败');
    }
  };

  const handlePasteNpsso = async () => {
    setPsnError(null);
    try {
      const text = await navigator.clipboard.readText();
      const extracted = extractNpssoToken(text);
      if (!extracted) {
        setPsnError('剪贴板为空，请先复制 64 位 NPSSO 字符串或 JSON。');
        return;
      }
      setNpssoInput(extracted);
    } catch {
      setPsnError('无法读取剪贴板，请直接使用 Ctrl+V / Cmd+V 粘贴。');
    }
  };

  const cleanedNpssoLength = extractNpssoToken(npssoInput).length;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="settings-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-5 backdrop-blur-sm"
        >
          <motion.div
            key="settings-modal"
            initial={{ opacity: 0, scale: 0.95, y: 14 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 14 }}
            transition={{ type: 'spring', bounce: 0, duration: 0.3 }}
            onClick={(e) => e.stopPropagation()}
            className="apple-glass-card flex h-[600px] max-h-[88vh] w-full max-w-3xl overflow-hidden rounded-[20px]"
          >
            {/* Left tab rail */}
            <nav className="flex w-[196px] shrink-0 flex-col border-r border-white/[0.08] bg-white/[0.02] p-3">
              <div className="px-2 pb-3 pt-1 text-[13px] font-semibold text-[#F5F5F7]">
                偏好设置
              </div>
              <div className="flex-1 space-y-0.5">
                {TABS.map((t) => {
                  const Icon = t.icon;
                  const active = tab === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTab(t.id)}
                      className={cn(
                        'apple-pressable flex w-full items-center gap-2 rounded-[9px] px-2.5 py-2 text-left text-[12px]',
                        active
                          ? 'bg-[#0A84FF]/22 font-medium text-white'
                          : 'text-white/65 hover:bg-white/[0.06] hover:text-white'
                      )}
                    >
                      <Icon className={cn('h-4 w-4 shrink-0', active ? 'text-[#409CFF]' : 'text-white/45')} />
                      <span className="truncate">{t.label}</span>
                    </button>
                  );
                })}
              </div>
              <div className="mt-auto border-t border-white/[0.06] px-2 pt-3">
                <div className="text-[12px] font-semibold tracking-[-0.01em] text-white/75">
                  PlayVault · 游影库
                </div>
                <div className="mt-0.5 text-[10px] text-white/35 tabular-nums">v{appVersion}</div>
              </div>
            </nav>

            {/* Right panel */}
            <div className="flex min-w-0 flex-1 flex-col">
              <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-3">
                <h2 className="text-[14px] font-semibold text-[#F5F5F7]">
                  {TABS.find((t) => t.id === tab)?.label}
                </h2>
                <GlassButton variant="ghost" size="icon" onClick={onClose}>
                  <X className="h-4 w-4" />
                </GlassButton>
              </div>

              <div className="apple-scroll flex-1 space-y-5 overflow-y-auto p-5 pb-8 text-[13px]">
                {tab === 'general' && (
                  <>
                    <div className="space-y-1.5">
                      <label className="text-[12px] font-medium text-white/75">默认输出目录</label>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={outputDir}
                          onChange={(e) => setOutputDir(e.target.value)}
                          className="h-9 flex-1 rounded-[10px] border border-white/[0.1] bg-white/[0.06] px-3 text-[12px] text-[#F5F5F7] focus:border-[#0A84FF]/60 focus:outline-none"
                        />
                        <GlassButton
                          variant="secondary"
                          onClick={async () => {
                            const p = await tauriApi.pickFolder('选择默认导出目录');
                            if (p) setOutputDir(p);
                          }}
                        >
                          浏览
                        </GlassButton>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-[12px] font-medium text-white/75">默认命名模板</label>
                      <input
                        type="text"
                        value={namingTemplate}
                        onChange={(e) => setNamingTemplate(e.target.value)}
                        className="h-9 w-full rounded-[10px] border border-white/[0.1] bg-white/[0.06] px-3 font-mono text-[12px] text-[#F5F5F7] focus:border-[#0A84FF]/60 focus:outline-none"
                      />
                      <p className="text-[11px] text-white/40">
                        可用变量：<code className="text-white/65">{'{game} {date} {time} {index} {res} {orig}'}</code>
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <label className="text-[12px] font-medium text-white/75">并发转码任务数</label>
                        <span className="text-[12px] font-semibold text-[#409CFF] tabular-nums">
                          {maxConcurrency} 路并发
                        </span>
                      </div>
                      <input
                        type="range"
                        min={1}
                        max={4}
                        value={maxConcurrency}
                        onChange={(e) => setMaxConcurrency(Number(e.target.value))}
                        className="w-full accent-[#0A84FF]"
                      />
                    </div>
                  </>
                )}

                {tab === 'ffmpeg' && (
                  <>
                    <div
                      className={cn(
                        'rounded-[14px] border p-4',
                        ffmpegStatus?.available
                          ? 'border-[#30D158]/30 bg-[#30D158]/10'
                          : 'border-[#FFD60A]/30 bg-[#FFD60A]/10'
                      )}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-[13px] font-semibold text-white">
                            <CheckCircle2
                              className={cn(
                                'h-4 w-4 shrink-0',
                                ffmpegStatus?.available ? 'text-[#30D158]' : 'text-[#FFD60A]'
                              )}
                            />
                            {ffmpegStatus?.available ? 'FFmpeg 与 FFprobe 已就绪' : '未检测到 FFmpeg'}
                          </div>
                          <p className="mt-1 truncate text-[11px] text-white/65">
                            {ffmpegStatus?.version ?? ffmpegStatus?.installHint}
                          </p>
                        </div>
                        <GlassButton
                          variant="secondary"
                          size="sm"
                          disabled={isProbing || isDownloadingFfmpeg}
                          onClick={() => void probeEnvironment()}
                        >
                          <RefreshCw className={cn('h-3.5 w-3.5', isProbing && 'animate-spin')} />
                          重新探测
                        </GlassButton>
                      </div>

                      {!ffmpegStatus?.available && ffmpegDownload.stage === 'idle' && (
                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          <GlassButton
                            variant="primary"
                            size="sm"
                            disabled={isDownloadingFfmpeg}
                            onClick={() => void startFfmpegDownload()}
                          >
                            <Download className="h-3.5 w-3.5" />
                            一键下载并配置
                          </GlassButton>
                          {ffmpegStatus?.downloadUrl && (
                            <GlassButton
                              variant="secondary"
                              size="sm"
                              onClick={() => void tauriApi.openExternalUrl(ffmpegStatus.downloadUrl)}
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                              前往下载 FFmpeg
                            </GlassButton>
                          )}
                        </div>
                      )}

                      <AnimatePresence initial={false}>
                        {ffmpegDownload.stage !== 'idle' && (
                          <motion.div
                            key="ffmpeg-download-panel"
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: 'auto' }}
                            exit={{ opacity: 0, height: 0 }}
                            transition={{ duration: 0.22, ease: 'easeOut' }}
                            className="overflow-hidden"
                          >
                            <div className="mt-3 space-y-2.5 rounded-[11px] border border-white/[0.08] bg-black/25 p-3">
                              {(ffmpegDownload.stage === 'downloading' ||
                                ffmpegDownload.stage === 'extracting' ||
                                ffmpegDownload.stage === 'configuring') && (
                                <>
                                  <div className="flex items-center justify-between gap-2 text-[12px]">
                                    <span className="truncate font-medium text-white/90 tabular-nums">
                                      {ffmpegDownload.stage === 'downloading'
                                        ? `正在下载 FFmpeg... (${Math.round(ffmpegDownload.progress)}%)`
                                        : '正在解压并安装...'}
                                    </span>
                                    {ffmpegDownload.stage === 'downloading' &&
                                      ffmpegDownload.downloadedBytes > 0 && (
                                        <span className="shrink-0 font-mono text-[10px] text-white/50 tabular-nums">
                                          {formatFileSize(ffmpegDownload.downloadedBytes)}
                                          {ffmpegDownload.totalBytes
                                            ? ` / ${formatFileSize(ffmpegDownload.totalBytes)}`
                                            : ''}
                                        </span>
                                      )}
                                  </div>
                                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.1]">
                                    <div
                                      className="h-full origin-left rounded-full bg-[#0A84FF] transition-transform duration-200 ease-out"
                                      style={{
                                        transform: `scaleX(${Math.max(
                                          0.03,
                                          Math.min(1, ffmpegDownload.progress / 100)
                                        )})`,
                                      }}
                                    />
                                  </div>
                                </>
                              )}

                              {ffmpegDownload.stage === 'completed' && (
                                <div className="space-y-2">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex min-w-0 items-center gap-2 text-[12px] font-medium text-[#30D158]">
                                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                                      <span className="truncate">
                                        FFmpeg 已安装，正在重启以完成环境校验...
                                      </span>
                                    </div>
                                    <div className="flex shrink-0 items-center gap-2">
                                      <span className="font-mono text-[11px] text-white/55 tabular-nums">
                                        {relaunchCountdown}s
                                      </span>
                                      <GlassButton
                                        variant="primary"
                                        size="sm"
                                        onClick={() => void triggerRelaunch()}
                                      >
                                        <RotateCw className="h-3.5 w-3.5" />
                                        立即重启
                                      </GlassButton>
                                    </div>
                                  </div>
                                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.1]">
                                    <div
                                      className="h-full origin-left rounded-full bg-[#30D158]"
                                      style={{ transform: 'scaleX(1)' }}
                                    />
                                  </div>
                                  {relaunchError && (
                                    <p className="text-[11px] text-[#FFD60A]">{relaunchError}</p>
                                  )}
                                </div>
                              )}

                              {ffmpegDownload.stage === 'error' && (
                                <div className="space-y-2.5">
                                  <div className="flex items-start gap-2 text-[12px] leading-relaxed text-[#FFB4B0]">
                                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#FF6961]" />
                                    <span>
                                      {ffmpegDownload.error ?? '下载失败，请检查网络连接或稍后重试。'}
                                    </span>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-2">
                                    <GlassButton
                                      variant="primary"
                                      size="sm"
                                      onClick={() => void startFfmpegDownload()}
                                    >
                                      <RefreshCw className="h-3.5 w-3.5" />
                                      重试
                                    </GlassButton>
                                    {ffmpegStatus?.downloadUrl && (
                                      <GlassButton
                                        variant="secondary"
                                        size="sm"
                                        onClick={() =>
                                          void tauriApi.openExternalUrl(ffmpegStatus.downloadUrl)
                                        }
                                      >
                                        <ExternalLink className="h-3.5 w-3.5" />
                                        前往下载 FFmpeg
                                      </GlassButton>
                                    )}
                                  </div>
                                </div>
                              )}
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-[12px] font-medium text-white/75">自定义 FFmpeg 路径（可选）</label>
                      <input
                        type="text"
                        value={customFfmpegPath}
                        onChange={(e) => setCustomFfmpegPath(e.target.value)}
                        placeholder="留空则使用系统 PATH 中的 ffmpeg"
                        className="h-9 w-full rounded-[10px] border border-white/[0.1] bg-white/[0.06] px-3 font-mono text-[12px] text-[#F5F5F7] placeholder:text-white/30 focus:border-[#0A84FF]/60 focus:outline-none"
                      />
                    </div>

                    <div className="space-y-2">
                      <div className="text-[12px] font-medium text-white/75">已探测到的编码器</div>
                      <div className="space-y-1.5">
                        {hardwareEncoders.map((enc) => (
                          <div
                            key={enc.id}
                            className="flex items-center justify-between rounded-[10px] border border-white/[0.08] bg-white/[0.04] px-3 py-2"
                          >
                            <div>
                              <div className="flex items-center gap-2 text-[12px] font-medium text-[#F5F5F7]">
                                {enc.name}
                                {enc.recommended && (
                                  <span className="rounded bg-[#0A84FF]/25 px-1.5 py-0.5 text-[9px] font-semibold text-[#64B5FF]">
                                    推荐
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 font-mono text-[10px] text-white/40">
                                {enc.id} · {enc.vendor}
                              </div>
                            </div>
                            <span className="text-[11px] text-white/55">
                              {enc.supportsHdr ? '支持 HDR10' : 'SDR'}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </>
                )}

                {tab === 'psn' && (
                  <div className="space-y-4">
                    <div
                      className={cn(
                        'rounded-[14px] border p-4',
                        psnStatus?.connected
                          ? 'border-[#30D158]/30 bg-[#30D158]/10'
                          : 'border-white/[0.1] bg-white/[0.04]'
                      )}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2 text-[13px] font-semibold text-[#F5F5F7]">
                          {psnStatus?.connected ? (
                            <CheckCircle2 className="h-4 w-4 text-[#30D158]" />
                          ) : (
                            <KeyRound className="h-4 w-4 text-[#0A84FF]" />
                          )}
                          {psnStatus?.connected
                            ? `已连接：${psnStatus.onlineId ?? psnStatus.accountId ?? 'PSN 账号'}`
                            : 'PSN 云端账号连接'}
                        </div>
                        {(psnStatus?.connected || psnStatus?.tokenStoredInKeychain) && (
                          <GlassButton
                            variant="primary"
                            size="sm"
                            onClick={() => {
                              onClose();
                              void useMediaStore.getState().scanPsnCloud();
                            }}
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                            同步云端媒体库
                          </GlassButton>
                        )}
                      </div>
                      <p className="mt-1.5 text-[12px] leading-relaxed text-white/62">
                        {psnStatus?.statusMessage}
                      </p>
                      {psnStatus?.lastSyncedAt && (
                        <p className="mt-1 text-[11px] text-white/40 tabular-nums">
                          上次同步：{new Date(psnStatus.lastSyncedAt).toLocaleString()}
                        </p>
                      )}
                    </div>

                    {/* 3-step NPSSO guide card */}
                    <div className="rounded-xl border border-white/10 bg-white/5 p-4 space-y-3">
                      <div className="text-[12px] font-semibold tracking-[-0.01em] text-[#F5F5F7]">
                        快速获取 64 位 NPSSO（3 步）
                      </div>
                      <ol className="space-y-2.5 text-[12px] leading-relaxed text-white/70">
                        <li className="flex items-start gap-2.5">
                          <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white/10 text-[11px] font-semibold text-white/90 tabular-nums">
                            1
                          </span>
                          <div className="flex-1 space-y-1.5">
                            <p>在系统浏览器中打开 PlayStation 官网并登录你的 PSN 账号。</p>
                            <GlassButton
                              variant="secondary"
                              size="sm"
                              onClick={() => void tauriApi.openExternalUrl('https://www.playstation.com/')}
                            >
                              打开 PlayStation 官网 ↗
                            </GlassButton>
                          </div>
                        </li>
                        <li className="flex items-start gap-2.5">
                          <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white/10 text-[11px] font-semibold text-white/90 tabular-nums">
                            2
                          </span>
                          <div className="flex-1 space-y-1.5">
                            <p>
                              登录成功后，在<strong className="font-medium text-white/90">同一个浏览器</strong>中打开索尼凭证接口页面。
                            </p>
                            <GlassButton
                              variant="secondary"
                              size="sm"
                              onClick={() =>
                                void tauriApi.openExternalUrl('https://ca.account.sony.com/api/v1/ssocookie')
                              }
                            >
                              获取 NPSSO 凭证 ↗
                            </GlassButton>
                          </div>
                        </li>
                        <li className="flex items-start gap-2.5">
                          <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white/10 text-[11px] font-semibold text-white/90 tabular-nums">
                            3
                          </span>
                          <div className="flex-1">
                            <p>
                              复制页面中{' '}
                              <code className="rounded bg-white/[0.08] px-1.5 py-0.5 font-mono text-[11px] text-white/85">
                                {`{"npsso":"..."}`}
                              </code>{' '}
                              引号里的 <strong className="font-medium text-white/90">64 位字符串</strong>（不含引号），粘贴到下方输入框并点击「安全写入钥匙串」。
                            </p>
                          </div>
                        </li>
                      </ol>
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-[12px] font-medium text-white/75">NPSSO Token</label>
                      <div className="flex items-center gap-2">
                        <input
                          type="password"
                          value={npssoInput}
                          onChange={(e) => {
                            setPsnError(null);
                            setNpssoInput(e.target.value);
                          }}
                          onPaste={(e) => {
                            const pasted = e.clipboardData.getData('text');
                            const extracted = extractNpssoToken(pasted);
                            if (extracted !== pasted) {
                              e.preventDefault();
                              setPsnError(null);
                              setNpssoInput(extracted);
                            }
                          }}
                          placeholder="粘贴从 PlayStation 登录会话获取的 64 位 NPSSO（支持自动提取 JSON）"
                          className="h-9 flex-1 rounded-[10px] border border-white/[0.1] bg-white/[0.06] px-3 font-mono text-[12px] text-[#F5F5F7] placeholder:text-white/30 focus:border-[#0A84FF]/60 focus:outline-none"
                        />
                        <GlassButton
                          variant="secondary"
                          className="h-9 shrink-0 px-3 text-[12px]"
                          onClick={() => void handlePasteNpsso()}
                        >
                          <ClipboardPaste className="h-3.5 w-3.5" />
                          粘贴
                        </GlassButton>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <div className="min-w-0">
                          {psnError && <p className="text-[11px] text-[#FF6961]">{psnError}</p>}
                        </div>
                        <span
                          className={cn(
                            'inline-flex shrink-0 items-center gap-1 text-[11px] font-medium tabular-nums',
                            cleanedNpssoLength === 64
                              ? 'text-[#30D158]'
                              : cleanedNpssoLength > 64
                              ? 'text-[#FFD60A]'
                              : 'text-white/45'
                          )}
                        >
                          {cleanedNpssoLength === 64 && (
                            <CheckCircle2 className="h-3.5 w-3.5 text-[#30D158]" />
                          )}
                          {cleanedNpssoLength} / 64 位
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2.5">
                      <GlassButton
                        variant="primary"
                        disabled={cleanedNpssoLength < 16 || isConnectingPsn}
                        onClick={() => void handleSaveNpsso()}
                      >
                        {isConnectingPsn ? '正在连接索尼认证服务器…' : '连接并写入钥匙串'}
                      </GlassButton>
                      {psnStatus?.tokenStoredInKeychain && (
                        <GlassButton
                          variant="danger"
                          disabled={isConnectingPsn}
                          onClick={() => void disconnectPsn()}
                        >
                          清除凭证
                        </GlassButton>
                      )}
                    </div>

                    <p className="text-[11px] leading-relaxed text-white/35">
                      提示：请在同一浏览器中依次打开以上两个链接；NPSSO 等同于临时登录凭证，切勿分享给他人。
                    </p>
                  </div>
                )}

                {tab === 'cache' && (
                  <div className="space-y-4">
                    <div className="grid grid-cols-3 gap-3">
                      {[
                        { label: '已索引媒体指纹', value: cacheStats?.cachedMediaCount ?? 0 },
                        { label: '已导出 MP4 记录', value: cacheStats?.exportedCount ?? 0 },
                        { label: '缩略图缓存', value: cacheStats?.thumbnailCount ?? 0 },
                      ].map((stat) => (
                        <div
                          key={stat.label}
                          className="rounded-[12px] border border-white/[0.08] bg-white/[0.04] p-3.5"
                        >
                          <div className="text-[20px] font-semibold text-[#F5F5F7] tabular-nums">
                            {stat.value}
                          </div>
                          <div className="mt-0.5 text-[11px] text-white/45">{stat.label}</div>
                        </div>
                      ))}
                    </div>

                    <div className="rounded-[12px] border border-white/[0.08] bg-white/[0.03] px-3.5 py-2.5">
                      <div className="text-[11px] text-white/45">SQLite 数据库路径</div>
                      <div className="mt-0.5 truncate font-mono text-[11px] text-white/75">
                        {cacheStats?.dbPath ?? '初始化中…'}
                      </div>
                    </div>

                    <GlassButton variant="danger" onClick={() => void clearCache()}>
                      <Trash2 className="h-4 w-4" />
                      清空缓存与导出记录
                    </GlassButton>
                  </div>
                )}

                {tab === 'about' && (
                  <div className="space-y-4">
                    {/* 1. Brand & dynamic version */}
                    <div className="flex items-center gap-4 rounded-[16px] border border-white/[0.1] bg-white/[0.04] p-4">
                      <img
                        src="/app-icon.png"
                        alt="PlayVault"
                        className="h-14 w-14 shrink-0 rounded-[14px] object-contain shadow-[0_10px_28px_rgba(16,80,220,0.35)]"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-[18px] font-semibold leading-tight tracking-[-0.02em] text-[#F5F5F7]">
                            PlayVault
                          </h3>
                          <span className="rounded-full border border-[#0A84FF]/35 bg-[#0A84FF]/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#64B5FF] tabular-nums">
                            v{appVersion}
                          </span>
                        </div>
                        <p className="mt-1 text-[12px] text-white/55">
                          游影库 · 主机游戏媒体库
                        </p>
                      </div>
                    </div>

                    {/* 2. Quick external links */}
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      {[
                        { label: 'GitHub 主页', url: GITHUB_REPO_URL, icon: Github },
                        { label: '提交反馈 / Bug', url: `${GITHUB_REPO_URL}/issues`, icon: Bug },
                        { label: '下载 / 发布页', url: `${GITHUB_REPO_URL}/releases`, icon: Package },
                      ].map((link) => {
                        const Icon = link.icon;
                        return (
                          <button
                            key={link.label}
                            type="button"
                            onClick={() => void tauriApi.openExternalUrl(link.url)}
                            className="apple-pressable flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/5 px-3.5 py-2.5 text-left text-[12px] font-medium text-white/85 hover:bg-white/[0.09] hover:text-white"
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <Icon className="h-3.5 w-3.5 shrink-0 text-[#409CFF]" />
                              <span className="truncate">{link.label}</span>
                            </span>
                            <ExternalLink className="h-3 w-3 shrink-0 text-white/40" />
                          </button>
                        );
                      })}
                    </div>

                    {/* 3. Open-source license & third-party credits */}
                    <div className="space-y-3 rounded-xl border border-white/10 bg-white/5 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2 text-[13px] font-semibold text-[#F5F5F7]">
                            <span>开源协议</span>
                            <span className="rounded-[6px] border border-white/10 bg-white/[0.08] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white/80">
                              MIT License
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] leading-relaxed text-white/50">
                            应用本体以 MIT 协议开源，不随安装包内置 GPL 版 FFmpeg，音视频处理按需调用本机 FFmpeg。
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <GlassButton
                            variant="ghost"
                            size="sm"
                            onClick={() => setShowLicense((v) => !v)}
                          >
                            {showLicense ? (
                              <ChevronUp className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5" />
                            )}
                            {showLicense ? '收起协议' : '展开协议'}
                          </GlassButton>
                          <GlassButton
                            variant="secondary"
                            size="sm"
                            onClick={() =>
                              void tauriApi.openExternalUrl(`${GITHUB_REPO_URL}/blob/main/LICENSE`)
                            }
                          >
                            LICENSE
                            <ExternalLink className="h-3 w-3" />
                          </GlassButton>
                        </div>
                      </div>

                      <AnimatePresence initial={false}>
                        {showLicense && (
                          <motion.pre
                            key="mit-license-text"
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: 'auto' }}
                            exit={{ opacity: 0, height: 0 }}
                            transition={{ duration: 0.2, ease: 'easeOut' }}
                            className="apple-scroll max-h-36 overflow-y-auto whitespace-pre-wrap rounded-[10px] border border-white/[0.08] bg-black/35 p-3 font-mono text-[10px] leading-relaxed text-white/60"
                          >
                            {MIT_LICENSE_TEXT}
                          </motion.pre>
                        )}
                      </AnimatePresence>

                      <div className="border-t border-white/[0.08] pt-3">
                        <div className="mb-2 text-[11px] font-semibold text-white/55">
                          核心开源依赖致谢
                        </div>
                        <div className="space-y-1.5">
                          {THIRD_PARTY_DEPS.map((dep) => (
                            <div
                              key={dep.name}
                              className="flex items-center justify-between gap-2 rounded-[8px] bg-white/[0.03] px-2.5 py-1.5 text-[12px]"
                            >
                              <div className="min-w-0">
                                <span className="font-medium text-white/90">{dep.name}</span>
                                <span className="ml-2 text-[11px] text-white/45">— {dep.desc}</span>
                              </div>
                              <span className="shrink-0 font-mono text-[10px] text-white/50">
                                {dep.license}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* 4. Disclaimer */}
                    <p className="px-1 text-[11px] leading-relaxed text-white/35">
                      本软件为第三方开源工具，与 Sony Interactive Entertainment 或 PlayStation 没有任何隶属、赞助或合作关系。所有游戏截图与录屏的版权均归其原作者及对应游戏发行商所有。
                    </p>
                  </div>
                )}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
