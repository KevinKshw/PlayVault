# PlayVault · 游影库

![PlayVault 游影库](docs/images/hero-banner.png)

**PlayVault（游影库）** 是一款极简、跨平台的桌面端主机游戏媒体库与 **4K HDR WebM → MP4** 转码工具，基于 **Tauri v2 + React 18 + TypeScript + Rust** 构建，采用类似 macOS Photos / Apple Dark Mode 的分层毛玻璃界面与流畅物理动效。

---

## 核心功能

![PlayVault 核心功能一览](docs/images/features-overview.png)

- **USB / 本地 `PS5/CREATE` 自动识别**：插上 U 盘或选择本地文件夹即可自动识别目录结构、按游戏分类、解析截图尺寸与视频规格、标记 `≤15s` 奖杯短片段，并通过快速 SHA-256 指纹自动去重。
- **丝滑预览与 Scrubbing 交互**：网格视图极简无干扰，视频卡片支持鼠标左右滑动 **Scrubbing 帧预览**；内置 macOS Quick Look 风格预览窗，支持 `Space` 开关预览、`← / →` 切换、`Cmd/Ctrl + A` 全选、`Esc` 退出。
- **硬件加速 4K HDR10 / SDR 导出**：
  - 自动探测系统可用的硬件编码器（NVIDIA NVENC、Apple VideoToolbox、Intel QSV、AMD AMF、VAAPI）及 `x264` / `x265`。
  - **HDR10 母带模式**：保留 BT.2020 / PQ 色域与原分辨率帧率，强制写入 `-tag:v hvc1`、10-bit `main10` 与 `-movflags +faststart`，避免播放器有声音无画面。
  - **SDR 高兼容 / 1080p 轻量分享**：自动 Tone-Map 转换至 BT.709。
  - **导出前磁盘空间预检 + 导出后 `ffprobe` 自动校验**（含 ±16px 宏块对齐容差与单任务失败隔离重试）。
- **截图批量导出预设**：底部操作栏随选中类型自动切换文案（`导出图片` / `导出为 MP4` / `批量导出`），支持 **原图无损归档**（直接复制，无需 FFmpeg）、**无损 PNG**、**社交平台 JPG（~88%）**、**高压缩 WebP（85%）**。
- **PSN 云端 14 天媒体库同步**：通过 64 位 NPSSO Token 换取 OAuth2 令牌并同步 PS App 云端自动上传的截图与 ≤3 分钟录屏；采用 **系统钥匙串存储 32 字节主密钥 + AES-256-GCM 加密本地凭证文件**，避免 Windows 凭据管理器长度限制并保障凭证安全。
- **视频时长裁剪（Trim）与批量导出**：内置 QuickTime / macOS Photos 风格双滑块裁剪时间轴（支持关键帧缩略图预览、区间试播、`Space` 播放/暂停），裁剪草稿自动持久化到 SQLite，并在卡片上显示 `✂ MM:SS` 角标；支持「已裁剪」筛选与「导出全部已裁剪」批量输出为 MP4（自动附加 `_trim` 后缀，可选导出后清除标记）。
- **SQLite 本地缓存**：缓存媒体指纹、解析元数据、缩略图/雪碧图、裁剪草稿与导出历史，大幅加快二次扫描速度。

---

## 环境依赖与 FFmpeg 说明

运行 **视频转码** 与 **图片格式转换**（PNG/JPG/WebP）需要本机安装 **FFmpeg 与 FFprobe**（仅使用「原图无损归档」复制截图时不依赖 FFmpeg）。应用内置 **「一键下载并配置 FFmpeg」**（偏好设置 → FFmpeg 与硬件编码），可自动下载解压至应用数据目录并重启完成校验；也可手动安装：

- **Windows**（推荐）：
  ```powershell
  winget install Gyan.FFmpeg
  ```
  或前往 [gyan.dev/ffmpeg/builds](https://www.gyan.dev/ffmpeg/builds/) 下载后在应用内「偏好设置 → FFmpeg 与硬件编码」中指定 `ffmpeg.exe` 路径。
- **macOS**：
  ```bash
  brew install ffmpeg
  ```
- **Linux**：
  ```bash
  sudo apt install ffmpeg
  ```

---

## 本地开发与构建

前置环境：Node.js 20+、Rust stable 工具链、Tauri v2 系统依赖。

```bash
# 安装前端依赖
npm install

# 启动桌面端开发模式
npm run tauri dev

# 类型检查与前端构建
npx tsc --noEmit
npm run build

# 后端检查与单元测试
cargo check --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml
```

### 自动打包发布（GitHub Actions）

项目已内置 [.github/workflows/release.yml](.github/workflows/release.yml)。推送 `v*` 版本标签时会自动构建 Windows（`.msi` / `.exe`）与 macOS（Apple Silicon / Intel `.dmg`）安装包并创建 GitHub Release 草稿：

```bash
git tag v0.1.0
git push origin v0.1.0
```

---

## Windows SmartScreen 安全提示说明

开源发布的 Windows 安装包暂未购买商业代码签名证书。首次运行时 Windows Defender SmartScreen 可能会弹出「Windows 已保护你的电脑」提示，这是未签名开源桌面应用的正常现象：

1. 点击提示窗口中的 **「更多信息」**；
2. 点击 **「仍要运行」** 即可正常安装和启动。

---

## 免责声明

- **PlayVault（游影库）** 是一款独立的第三方开源工具，**与 Sony Interactive Entertainment Inc. 或 PlayStation 无任何官方关联、授权、赞助或背书关系**。
- 文中提及的 PlayStation、PS5、PSN 等名称均为其各自所有者的注册商标。
- PSN 云端同步功能调用非官方社区整理的 Web/App 接口，仅在你的本地设备与索尼官方认证/媒体服务器之间直接通信，不会上传至任何第三方服务器；**NPSSO Token 等同于临时登录凭证，请妥善保管，切勿分享给他人**。
- 因索尼接口调整或服务条款变更导致云端同步功能失效时，本地 USB 与文件夹管理/转码功能仍可正常使用。

---

## 开源协议

本项目本体采用 [MIT License](LICENSE) 开源（不随安装包内置 GPL 版 FFmpeg，音视频转码按需调用本机安装的 FFmpeg）。
