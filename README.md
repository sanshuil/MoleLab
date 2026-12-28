<!-- MoleLab：从这里到「上游 Mole README」分隔线是 MoleLab 自己的内容，
     分隔线之后是 tw93/Mole 的原始 README，未作修改。 -->
<div align="center">

# 🧹 MoleLab

**给 [Mole](https://github.com/tw93/Mole) 一个看得见的界面 · macOS 桌面应用 · 先预览，确认后才删除**

[![Release](https://img.shields.io/github/v/release/sanshuil/MoleLab?label=MoleLab&style=flat-square)](https://github.com/sanshuil/MoleLab/releases)
[![Downloads](https://img.shields.io/github/downloads/sanshuil/MoleLab/total?style=flat-square)](https://github.com/sanshuil/MoleLab/releases)
[![macOS](https://img.shields.io/badge/macOS-12%2B-lightgrey?style=flat-square&logo=apple)](https://github.com/sanshuil/MoleLab/releases)
[![Wails](https://img.shields.io/badge/Wails-2.17-red?style=flat-square)](https://wails.io)
[![License](https://img.shields.io/badge/license-GPL_v3-blue?style=flat-square)](LICENSE)

**[⬇ 下载 macOS 版](https://github.com/sanshuil/MoleLab/releases/latest/download/MoleLab-macos-universal.zip)** · [介绍页](https://sanshuil.github.io/MoleLab/) · [全部版本](https://github.com/sanshuil/MoleLab/releases) · [开发文档](gui/README.md)

<img src="gui/site/preview.png" alt="MoleLab 界面示意" width="760" />

<sub>界面示意图，文件均为虚构</sub>

</div>

> **English**: MoleLab is an unofficial macOS desktop app for [Mole](https://github.com/tw93/Mole). It bundles the Mole CLI and drives it from a window: status, disk analysis, cleanup, uninstall, a WeChat file cleaner, a process page with right-click quit, leftover reminders after you trash an app, and a menu bar panel. Safe mode is on at every launch, so everything is a preview until you turn it off. [Download](https://github.com/sanshuil/MoleLab/releases/latest/download/MoleLab-macos-universal.zip) (universal, macOS 12+, not notarized: right-click → Open on first launch).

## ✨ 关于本项目

MoleLab 是 [tw93/Mole](https://github.com/tw93/Mole) 的非官方 fork，在 [`gui/`](gui/) 里加了一个 macOS 图形应用。

应用**不重写清理逻辑**：扫描、清理、卸载、维护都由应用内置的 Mole 命令行完成，界面只负责调用和展示。所以 Mole 的保护规则、白名单和操作记录全部生效，Mole 更新后界面的扫描范围也跟着更新。

## 🎯 功能

| 页面 | 做什么 | 背后是 |
|---|---|---|
| 系统状态 | CPU、内存、磁盘、电池、网络和健康分 | `mo status --json` |
| 磁盘分析 | 逐层查看哪个目录占空间，只能「在 Finder 中显示」，没有删除按钮 | `mo analyze --json` |
| 清理 | 先列出会清理的每一项和大小，确认后才执行 | `mo clean --dry-run` → `mo clean` |
| 卸载应用 | 连同偏好设置、缓存等残留一起卸载，可先预览；把应用拖进废纸篓后可发通知提醒清理残留 | `mo uninstall` |
| 维护 | 系统维护任务、项目构建产物清理 | `mo optimize` / `mo purge` |
| 操作历史 | 每一次删除的时间、路径和大小 | `mo history --json` |
| 微信文件 | 按时间、会话、大小、类型筛选收到的图片、视频、文件，查找重复文件 | MoleLab 自己扫描，只移到废纸篓 |
| 进程与内存 | 按应用合并查看进程，右键退出、强制结束、在 Finder 中显示或复制 PID / 路径 | `ps` |

另外还有**菜单栏面板**：内存占用、按内存或 CPU 排列的应用（可直接退出，或点开在主窗口查看）、闲置的开发进程、常用页面快捷入口和卸载残留提醒；界面跟随系统的**浅色 / 深色模式**。

## 🛡️ 默认安全

清理工具最怕误删，所以 MoleLab 默认什么都不删。

- **每次启动都开着安全模式**：所有命令以 `--dry-run` 预览方式运行，「执行」按钮不可点
- **真正执行要三步**：关闭安全模式并确认 → 点执行再确认 → 在内嵌终端里回答 Mole 自己的提示。界面不会替你按任何键
- **删除可恢复**：微信文件只会移到废纸篓，没有直接删除；每次移动都写进 Mole 的操作记录，在「操作历史」里能查到
- **微信只碰媒体文件**：只处理 `msg/attach`、`msg/video`、`msg/file` 下的普通文件，聊天数据库和配置一律拒绝；微信运行时不允许删除
- **尊重 Mole 白名单**：`~/.config/mole/whitelist` 里的路径在微信清理中同样跳过

## 📥 安装

1. 下载 [`MoleLab-macos-universal.zip`](https://github.com/sanshuil/MoleLab/releases/latest/download/MoleLab-macos-universal.zip)。要求 macOS 12 及以上，Apple Silicon 与 Intel 通用；包里已内置 Mole，不需要另装（用 Homebrew 装了版本不低于内置的 Mole 时会优先用它，`mo update` / `brew upgrade mole` 后重启 MoleLab 即生效）。
2. 解压，把 `MoleLab.app` 拖进「应用程序」。
3. 应用没有经过 Apple 公证。首次打开请右键选择「**打开**」，或执行：

   ```bash
   xattr -dr com.apple.quarantine /Applications/MoleLab.app
   ```

4. 使用微信文件清理前，在「系统设置 → 隐私与安全性 → 完全磁盘访问权限」里允许 MoleLab。

不放心可以对照发布页里的 `.sha256` 文件校验（`shasum -a 256 -c MoleLab-macos-universal.zip.sha256`），或者从源码自行构建。

## 📦 技术栈

| 层 | 技术 | 职责 |
|---|---|---|
| 桌面壳 | Wails 2 | 窗口、菜单栏面板、内嵌终端 |
| 后端 | Go | 调用 Mole、微信文件扫描与校验、进程列表、操作记录 |
| 前端 | React 19 + TypeScript + Vite | 界面与交互 |
| 清理引擎 | Mole（Shell + Go） | 清理、卸载、维护、分析、状态、历史 |

## 🔧 从源码构建

需要 Go、Node、pnpm 和 Wails CLI v2。

```bash
make build                                   # 编译 Mole 自带的两个 Go 程序
go install github.com/wailsapp/wails/v2/cmd/wails@v2.17.2
cd gui && "$(go env GOPATH)/bin/wails" build
MOLELAB_FORCE_DRY_RUN=1 ./build/bin/molelab.app/Contents/MacOS/molelab   # 以只预览模式启动
```

打发布包、开发模式和各页面的实现细节见 [`gui/README.md`](gui/README.md)。

## 🔄 跟随上游 Mole 更新

```bash
./gui/sync-upstream.sh           # 只看上游多了哪些提交，不改任何东西
./gui/sync-upstream.sh --apply   # 合并上游、重新编译、跑 GUI 测试
```

## 🚀 发布

推送 `gui-v<x.y.z>` 标签后，GitHub Actions（[`gui-release.yml`](.github/workflows/gui-release.yml)）在 macOS runner 上构建通用版并发布到 [Releases](https://github.com/sanshuil/MoleLab/releases)。标签前缀是 `gui-v`，与 Mole 命令行自己的 `V*` 发布互不影响。

## 🙏 致谢与许可

MoleLab 建立在 [tw93](https://github.com/tw93) 的 [Mole](https://github.com/tw93/Mole) 之上，所有清理能力都来自 Mole。MoleLab 是非官方项目，与 Mole 及其作者没有隶属或背书关系；想要官方的原生应用，请看 [mole.fit](https://mole.fit/)。

Mole 和 MoleLab 均以 [GPL-3.0](LICENSE) 发布。

---

<p align="center"><sub>⬇ 以下是上游 Mole README · 本应用所基于的命令行工具</sub></p>

<p align="right"><b>macOS</b> · <a href="https://github.com/tw93/Mole/tree/windows#readme">Windows</a> · <a href="https://github.com/tw93/Mole/tree/linux#readme">Linux</a></p>

<div align="center">
  <h1>Mole</h1>
  <p><b>Deep clean, uninstall, optimize, analyze disk and monitor your Mac. Free open-source CLI, plus a Mac app.</b></p>
  <p>English · <a href="README_CN.md">中文</a> · <a href="README_TW.md">繁體</a> · <a href="README_JA.md">日本語</a> · <a href="README_KR.md">한국어</a> · <a href="README_DE.md">Deutsch</a> · <a href="README_FR.md">Français</a> · <a href="README_PL.md">Polski</a> · <a href="README_PT-BR.md">Português</a> · <a href="README_UA.md">Українська</a> · <a href="README_RU.md">Русский</a></p>
  <a href="https://github.com/tw93/mole/stargazers"><img src="https://img.shields.io/github/stars/tw93/mole?style=flat-square" alt="Stars"></a>
  <a href="https://github.com/tw93/mole/releases"><img src="https://img.shields.io/github/v/release/tw93/mole?label=version&style=flat-square" alt="Version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL_v3-blue.svg?style=flat-square" alt="License"></a>
  <a href="https://github.com/tw93/mole/commits"><img src="https://img.shields.io/github/commit-activity/m/tw93/mole?style=flat-square" alt="Commits"></a>
  <a href="https://x.com/HiTw93"><img src="https://img.shields.io/badge/follow-Tw93-red?style=flat-square&logo=x" alt="Twitter"></a>
  <a href="https://t.me/+9f9gf4ZrFSQ2OWVl"><img src="https://img.shields.io/badge/chat-Telegram-blueviolet?style=flat-square&logo=Telegram" alt="Telegram"></a>
</div>

<p align="center">
  <img src="./docs/img/big-mole.png" alt="Mole cleanup results" width="1000" />
</p>

> 💡 This repo is the free open-source CLI (`mo`), and `brew install mole` installs only the CLI. The native [Mole app for Mac and Windows](https://mole.fit/) has more features, is easier to use, and is a separate download.

## Features

- **All-in-one CLI toolkit**: Combines CleanMyMac, AppCleaner, DaisyDisk, and iStat Menus style workflows in one terminal command
- **Deep clean**: Removes caches, logs, leftovers, and orphaned app data to reclaim disk space
- **Smart uninstaller**: Removes apps together with LaunchAgents, preferences, and leftovers
- **Disk analyzer**: Visualizes disk usage with an interactive TUI, finds large files, and navigates directories
- **System maintenance**: Flushes DNS, refreshes QuickLook/icons, and optimizes system databases
- **Live monitoring**: Shows real-time CPU, memory, disk I/O, network traffic, and process stats

## Quick Start

Mole requires macOS 12 or newer and supports both Intel and Apple Silicon Macs. If Homebrew no longer supports your macOS version, use the script install instead.

**Install via Homebrew**

```bash
brew install mole
```

**Or via script**

```bash
curl -fsSL https://raw.githubusercontent.com/tw93/mole/main/install.sh | bash
```

**With an AI agent**

Tell your agent:

> Install Mole for me by reading https://raw.githubusercontent.com/tw93/Mole/main/llms.txt

Or install the skill yourself. With it, Claude Code, Codex, Cursor and other agents show every cleanup with `--dry-run` before anything is removed, and leave app uninstalls and administrator steps to you. Update with `npx skills update -g -y`.

```bash
npx skills add tw93/Mole -a claude-code codex cursor -g -y
```

As a host plugin: `/plugin marketplace add tw93/Mole` then `/plugin install mole@mole` in Claude Code, `codex plugin marketplace add tw93/Mole` then `codex plugin add mole@mole` in Codex, or `dsh plugin --profile <name> add dsh-mole` in DeepSeek Harness.

**Run**

```bash
mo                           # Interactive menu
mo clean                     # Deep cleanup + already-uninstalled app leftovers
mo uninstall                 # Remove installed apps + their leftovers
mo optimize                  # Refresh caches & services
mo analyze                   # Visual disk explorer (or 'mo analyse')
mo status                    # Live system health dashboard
mo purge                     # Clean project build artifacts
mo installer                 # Find and remove installer files
mo slim                      # Remove Intel code from universal apps

mo touchid                   # Configure Touch ID for sudo
mo completion                # Set up shell tab completion
mo update                    # Update Mole
mo update --nightly          # Update to latest unreleased main build, script install only
mo remove                    # Remove Mole from system
mo --help                    # Show help
mo --version                 # Show installed version
```

**Preview safely**

```bash
mo clean --dry-run
mo uninstall --dry-run
mo optimize --dry-run
mo purge --dry-run
mo installer --dry-run
mo slim --dry-run
mo history
mo history --json

mo clean --dry-run --debug   # Preview + detailed logs
mo optimize --whitelist      # Manage protected optimization rules
mo clean --whitelist         # Manage protected caches
mo purge --paths             # Configure project scan directories
mo analyze /Volumes          # Analyze external drives only
mo analyze /private/tmp      # Review user-owned temporary directories
```

<details>
<summary><strong>Other install options</strong></summary>

To install a specific release, pass any tag from the [releases page](https://github.com/tw93/mole/releases), with or without its leading `V`. To track the development branch instead, pass `main`:

```bash
curl -fsSL https://raw.githubusercontent.com/tw93/mole/main/install.sh | bash -s -- 1.75.0
curl -fsSL https://raw.githubusercontent.com/tw93/mole/main/install.sh | bash -s -- main
```

`main` installs unreleased code from the default branch, so expect rough edges. `latest` still works as a legacy alias for `main`; despite the name it does not install the newest stable release.

The script normally installs to `/usr/local/bin`, which may ask for an administrator password. Install into a user-owned directory if you want future `mo update` runs to stay password-free:

```bash
mkdir -p "$HOME/.local/bin"
curl -fsSL https://raw.githubusercontent.com/tw93/mole/main/install.sh | bash -s -- --prefix "$HOME/.local/bin"
export PATH="$HOME/.local/bin:$PATH"
```

Add the same `PATH` export to `~/.zshrc` or your shell profile for new terminals. Mole updates the installation you invoked, so it keeps using this directory. Commands that change system-owned files may still request administrator access.

**Nix**

On macOS, Nix users can install the flake from `main`, which contains unreleased changes:

```bash
nix profile install github:tw93/mole/main#mole
nix profile upgrade mole
nix profile remove mole
```

For a declarative installation, add `github:tw93/mole/main` as a flake input and use its `packages.${system}.mole` package. Update or remove Mole through Nix; `mo update` and `mo remove` leave Nix-managed installations unchanged.

</details>

**On Windows** ([Windows CLI](https://github.com/tw93/Mole/tree/windows#readme))

```powershell
iwr -useb https://raw.githubusercontent.com/tw93/Mole/windows/quick-install.ps1 | iex
```

**On Linux** ([Linux CLI](https://github.com/tw93/Mole/tree/linux#readme))

```bash
curl -fsSL https://raw.githubusercontent.com/tw93/Mole/linux/install.sh | bash
```

Mole is only distributed through Homebrew, this repository and [mole.fit](https://mole.fit/). `molemac.com`, `moleapp.net`, `molefit.com` and `macmole.fit` are not Mole, and the Windows app at `mole.bluecatbot.com` is a separate community project.

## Safety

Mole can remove files, so it validates paths, protects shared and system-owned locations, and asks for confirmation when an action needs it. When Mole cannot prove an item is safe to change, it skips or refuses it.

- `clean`, `uninstall`, `purge`, `installer`, `slim`, and `remove` can delete files, so review them with `--dry-run` first and add `--debug` when needed
- Run Mole without `sudo`; it requests administrator access only when needed
- `mo uninstall`, `mo analyze`, and `mo slim` route deletions to Trash by default after confirmation; `clean`, `purge`, and `installer` delete permanently. `mo uninstall --permanent` skips Trash
- Cleanup activity is recorded in `~/Library/Logs/mole/operations.log`; review it with `mo history` or disable it with `MO_NO_OPLOG=1`
- Protect caches with `mo clean --whitelist`, or maintenance items with `mo optimize --whitelist`
- If the whitelist file cannot be read, `clean`, `purge`, and `optimize` stop instead of running without it

Review [SECURITY.md](SECURITY.md) and [SECURITY_AUDIT.md](SECURITY_AUDIT.md) for reporting guidance, safety boundaries, and current limitations.

## Configuration

Mole runs without configuration. These environment variables adapt it to slow disks, stalled network or cloud mounts; raise a timeout only when Mole reports that a step timed out.

- `MOLE_TIMEOUT_QUICK_DETECT_SEC` (2): command-availability probes
- `MOLE_TIMEOUT_SHORT_QUERY_SEC` (3): lightweight queries such as `df` and `tmutil status`
- `MOLE_TIMEOUT_MEDIUM_PROBE_SEC` (5): probes that walk a directory tree or reach the network
- `MOLE_TIMEOUT_PKG_LIST_SEC` (10): package-manager listings such as `brew list`
- `MOLE_TIMEOUT_PKG_CLEANUP_SEC` (20): cache cleanups that walk the disk
- `MOLE_TIMEOUT_DISK_VERIFY_SEC` (30): filesystem verify and repair
- `MOLE_TIMEOUT_HINT_SCAN_SEC` (15): unbounded user-directory scans
- `MOLE_CLOUD_OFFICE_SECTION_BUDGET_SEC` (300): overall budget for the cloud and Office cleanup section

The number in parentheses is the default in seconds. For example, give the scans more time on a slow disk:

```bash
MOLE_TIMEOUT_HINT_SCAN_SEC=60 MOLE_TIMEOUT_MEDIUM_PROBE_SEC=15 mo clean
```

## Features in Detail

The examples below are shortened. Available items, sizes, and skip reasons depend on your Mac.

### Clean

`mo clean` reviews known-safe caches, logs, temporary files, developer artifacts, and leftovers from apps that are no longer installed. It empties `~/.Trash` by default; to keep it, select Trash in `mo clean --whitelist`, the same menu that protects caches you want to keep. Volume Trashes such as `/Volumes/*/.Trashes` are not emptied with it. Selections persist in `~/.config/mole/whitelist`. Before adding custom paths, open the menu and press Enter to save the selections, then append one path per line. An existing file replaces the optional defaults; built-in safety protections still apply.

```text
$ mo clean

Clean Your Mac

⚙ Apple Silicon | Free space: 219.0GB

➤ User essentials
  ✓ User app cache · 18 items, 2.4GB
  ✓ User app logs · 7 items, 12.8MB
  ✓ Trash · emptied, 9 items

➤ App caches
  ✓ App Store cache · 8 items, 248.5MB

➤ Browsers
  ✓ Safari cache · 24 items, 642.1MB
  ✓ Chrome cache · 31 items, 1.2GB

➤ Developer tools
  ✓ npm cache · cleaned
  ◎ pnpm cache · skipped (pnpm busy)

======================================================================
Cleanup complete
Removed: 4.5GB · 97 items
Free space: 223.5GB (+4.5GB)
======================================================================
```

### Uninstall

`mo uninstall` removes an installed app together with related files that Mole can tie back to that app. It keeps shared data when another installed copy still uses it. If the app is already gone, use `mo clean` to look for leftovers.

Data stored under the app's own identifier, such as its container, settings and web storage, is removed with the app; other personal data found by name is kept by default, and `mo uninstall --keep-data` keeps all of it. Press `D` in the removal preview to select individual data paths. `mo uninstall --with-data` starts with that data selected, except browser profiles and App Group containers; the preview lists it separately and `D` still lets you keep any path. After removal, references in shell, Hook, or MCP configuration are listed by file and line only; Mole does not edit those configurations.

```text
$ mo uninstall

Select Apps to Remove  1/3 selected

➤ ● Photoshop 2024                4.20GB | 2mo ago
  ○ IntelliJ IDEA                 2.80GB | 3d ago
  ○ Premiere Pro                  3.40GB | 2w ago

Files to be removed:

✓ Photoshop 2024, 4.20GB
  ✓ /Applications/Adobe Photoshop 2024/Adobe Photoshop 2024.app

Personal data to remove:
  ✓ ~/Library/Preferences/com.adobe.Photoshop.plist

Personal data kept:
  ~/Library/Application Support/Adobe/Adobe Photoshop 2024

D choose personal data

======================================================================
Uninstall complete
Removed 1 app · 4.20GB: Photoshop 2024
======================================================================
```

### Optimize

`mo optimize` runs bounded maintenance for supported Finder, network, database, and macOS services. Tasks that are unnecessary, unsafe at the moment, or unavailable are skipped with a reason. Use `mo optimize --whitelist` to exclude tasks or path patterns, such as a long-lived mounted disk image at `/Volumes/mail` that should not show up as a detach candidate.

```text
$ mo optimize

Optimize

⚙ System  18/32 GB RAM | 616/926 GB Disk | Uptime 6d

PERFORMANCE DIAGNOSIS
  ✓ No sustained high-CPU bottleneck detected

➤ Finder Cache Refresh
  ✓ QuickLook thumbnails refreshed
  ✓ Icon services cache rebuilt

➤ Network Cache Refresh
  ✓ DNS cache refreshed

➤ Database Optimization
  ◎ Close these apps before database optimization: Safari

➤ Disk Health
  ✓ Disk verify skipped

======================================================================
Optimization Complete
Applied 2 optimizations
13 unchanged | 3 skipped | 1 unavailable
======================================================================
```

### Analyze

`mo analyze` opens a terminal disk explorer. It supports arrow keys and Vim navigation, filtering, multi-selection, Finder preview, and confirmed moves to Trash. External drives are skipped from the default overview; inspect them with `mo analyze /Volumes` or a specific mount path. Use `mo analyze /private/tmp` to review user-owned temporary files without turning them into automatic cleanup targets. File-by-file scans count APFS clones that share all blocks once; fast folder estimates can still count shared blocks more than once.

A size ending in `+` contains measured bytes from a partial scan; `unknown` means the size could not be measured. Results cut short by temporary failures such as timeouts do not replace complete cached measurements, and a later refresh can recover the missing data. Folders macOS will not let the terminal read stay partial until access changes. The terminal list keeps the 30 largest entries, so an unreadable entry may fall outside that list; the total still indicates a partial scan. Directory JSON output includes all scanned entries.

`mo analyze --json /path` includes `scan_status` on the result and each entry: `complete`, `partial`, or `unavailable`. Numeric sizes contain measured bytes; a zero with `unavailable` does not mean an empty directory. Partial scans still exit successfully, so automation should inspect `scan_status`. Completeness applies within Mole's existing scan exclusions and does not promise an atomic filesystem snapshot.

```text
$ mo analyze

Analyze Disk  (302.1GB free)
Select a location to explore:

 ▶  1. ████████████████████████  47.9%  |  Home                       75.4GB
    2. ███████████               22.0%  |  User Library               34.6GB
    3. ███████                   14.2%  |  Applications               22.4GB
    4. █████                     10.7%  |  System Library             16.9GB
    5. ███                        5.2%  |  Old Downloads (90d+)       8.2GB  >3mo
```

### Status

`mo status` is a read-only dashboard for hardware, system pressure, disk activity, network traffic, power, and processes.

When the IPv4 default route uses a tunnel, network graphs use that interface’s rates to avoid counting the same traffic again on its physical carrier. JSON retains per-interface rates, including the routed tunnel; idle non-default tunnels stay hidden.

```text
$ mo status

Mole Status  Health ● 92  MacBook Pro · M4 Pro · 32GB · macOS 26

⚙ CPU                                    ▦ Memory
Total   ████████████░░░░░░░  45.2%       Used    ███████████░░░░░░░  58.4%
Load    0.82 / 1.05 / 1.23 (8 cores)     Total   18.7 / 32.0 GB
Core 1  ███████████████░░░░  78.3%       Free    ████████░░░░░░░░░░  41.6%
Core 2  ████████████░░░░░░░  62.1%       Avail   13.3 GB

▤ Disk                                   ⚡ Power
INTR    ██████░░░  620G used, 306G free  Level   ██████████████████  100%
Total   926G · APFS · 96G purgeable      Health  █████████████████░   96%
I/O     ▮▯▯▯▯ R 2.1 · ▮▮▮▯▯ W 18.3 MB/s  AC 96W · Healthy · 423 cycles · 31°C

⇅ Network                                ▶ Processes
Down    ▁▁█▂▁▁▁▁▁▁▁▁▇▆▅▂  0.54 MB/s      Zombies 3 · Chrome (4242) ×3
Up      ▄▄▄▃▃▃▄▆▆▇█▁▁▁▁▁  0.02 MB/s      Code       ▮▮▮▮▯  42.1%
Proxy   HTTP · 192.168.1.100             Chrome     ▮▮▮▯▯  28.3%
```

The health score combines CPU, memory, disk capacity, SMART status, I/O, thermals, battery state, and uptime, with color-coded ranges. Press `k` to toggle the cat, `c` to cycle the number of CPU cores shown, or `q` to quit; display preferences are saved.

<details>
<summary><strong>JSON, NDJSON, and process alerts</strong></summary>

- `mo analyze --json ~/Documents` returns a one-time disk report as JSON
- `mo status --json` returns a one-time status snapshot as JSON
- `mo status | jq '.health_score'` switches to JSON automatically when output is piped
- `mo status --watch --interval 2s` streams newline-delimited JSON from a warm collector
- `mo history --json` returns cleanup activity as JSON. Sessions include `run_id` (an opaque string, empty when no identity was logged) and `attribution`: `run` for identified runs, `command` for legacy command-based grouping, or `ambiguous` when legacy markers cannot distinguish interruption from overlapping runs. Recorded actions remain available; ambiguous counts cannot be assigned reliably to individual runs. An empty `ended_at` means no end marker was recorded
- `mo uninstall --list` returns installed apps as JSON with `name`, `bundle_id`, `source`, `uninstall_name`, `path` and `size`

```text
$ mo analyze --json ~/Documents
{
  "path": "/Users/you/Documents",
  "overview": false,
  "entries": [
    { "name": "Library", "path": "...", "size": 80939438080, "is_dir": true }
  ],
  "large_files": [
    { "name": "backup.zip", "path": "...", "size": 8796093022 }
  ],
  "total_size": 168393441280,
  "total_files": 42187
}

$ mo status --json
{
  "host": "MacBook-Pro",
  "health_score": 92,
  "cpu": { "usage": 45.2, "logical_cpu": 8 },
  "memory": { "total": 34359738368, "used": 20078972109, "used_percent": 58.4 },
  "disks": [],
  "process_collected_at": "2026-08-29T12:30:00Z",
  "process_stale": false,
  "zombie_count": 3,
  "zombie_parents": [
    { "pid": 4242, "name": "Google Chrome for Testing", "count": 3 }
  ],
  "zombie_parents_complete": true,
  "uptime": "3d 12h 45m"
}
```

Zombie diagnostics are read-only and do not affect the health score or terminate processes. Before
Mole has a successful process sample, `process_collected_at`, `process_stale`, `zombie_count`, and
`zombie_parents_complete` are omitted and `zombie_parents` is `null`. Later fast/watch snapshots
reuse the latest successful sample with its original `process_collected_at` and set
`process_stale: true`; a live process sample sets it to `false`. A count of `0` means Mole measured
no zombies. Parent summaries contain at most three known owners;
`zombie_parents_complete: false` means attribution was unavailable, incomplete, or truncated.

If one collector fails, `mo status --json` still prints the metrics that were collected, reports the
failure on stderr, and exits successfully, the same way `--watch` keeps streaming. It exits 1
when none of CPU, memory, disk, or process metrics are available, or when JSON output fails.

Status also supports read-only alerts for processes that stay above a CPU threshold. Use `--proc-cpu-threshold`, `--proc-cpu-window`, or `--proc-cpu-alerts=false` to tune or disable them.

</details>

### Purge

`mo purge` finds rebuildable project artifacts such as `node_modules`, `target`, `.build`, `build`, and `dist`. It groups artifacts by project and permanently deletes only the items you confirm. Artifacts with file activity in the last 7 days, or activity Mole cannot verify, are unselected by default. Mole uses `fd` when available and falls back to `find`, and protects directories containing deployment keypair files, nested Git repositories, or Git-tracked files. Non-interactive runs require `mo purge --yes`; use `mo purge --dry-run` to review the candidates first.

Use Page Up/Down or `h`/`l` to move a page, `[`/`]` to jump between projects, and `X` to skip a project and advance. `/` searches project paths and artifact names, `n` finds the next match without changing selections, and Enter opens the final path review. Reported space is an estimate; unmeasured artifacts and incomplete scans are identified explicitly.

<details>
<summary><strong>Purge example output</strong></summary>

```text
$ mo purge

Purge Project Artifacts

Select Artifacts to Purge
6.00GB, 2 selected

➤ ● ┌ ~/Projects/website        3.80GB | node_modules | 28d
  ○ └ ~/Projects/website         186MB | dist         | <1d
  ● ┌ ~/Projects/rust-app       2.20GB | target       | 2mo
  ○ └ ~/Projects/rust-app         22MB | dist         | <7d

======================================================================
Purge complete
Estimated space freed: 6.00GB | Items: 2 | Free: 223.5GB
======================================================================
```

</details>

<details>
<summary><strong>Custom Scan Paths</strong></summary>

Run `mo purge --paths` to configure scan directories, or edit `~/.config/mole/purge_paths` directly:

```shell
~/Documents/MyProjects
~/Work/ClientA
~/Work/ClientB
```

When custom paths are configured, Mole scans only those directories. Otherwise, it uses defaults like `~/Projects`, `~/GitHub`, `~/dev`, and supported agent worktree containers. Discovery does not save an incomplete result. Artifact scans reach six levels below each configured root; add a nearer root for deeper projects. Purge removes rebuildable artifacts inside worktrees, never the worktrees themselves.

</details>

### Installer

`mo installer` finds DMG, PKG, MPKG, ISO, XIP, and installer ZIP files in Downloads, Desktop, Homebrew caches, iCloud, Mail, Telegram, and other supported locations, and shows each item's size and source before removal. Discovery has a cumulative time limit: if a scan or metadata probe fails or times out, Mole discards the list and exits without selecting files. Corrupt and unreadable ZIP archives are skipped, symlinked scan roots are supported but symlinks beneath them are not followed, and selected files are checked again against their confirmed identity at the deletion boundary.

<details>
<summary><strong>Installer example output</strong></summary>

```text
$ mo installer

Select Installers to Remove, 3.83GB, 5 selected

➤ ● Photoshop_2024.dmg          1.20GB | Downloads
  ● IntelliJ_IDEA.dmg          850.6MB | Downloads
  ● Illustrator_Setup.pkg      920.4MB | Downloads
  ● PyCharm_Pro.dmg            640.5MB | Homebrew
  ● Acrobat_Reader.dmg         220.4MB | Downloads
  ○ AppCode_Legacy.zip         410.6MB | Downloads

======================================================================
Installers cleaned
Removed 5 installers, freed 3.83GB
======================================================================
```

</details>

### Slim

`mo slim` removes the Intel code that universal apps carry on Apple Silicon Macs. It lists the apps you own that are signed with a Developer ID, with the size of each app's Intel code, and changes only the apps you select. Each app is slimmed on a copy, touching only main executables and nested code that carries its own signature; the copy replaces the app only after it keeps its Apple Silicon code and passes code signing and Gatekeeper checks, and the original moves to the Trash. App Store apps, Apple apps, apps set to open using Rosetta, apps owned by another user, and running apps are left alone. It needs no developer tools, and an app update brings the Intel code back.

## Quick Launchers

<details>
<summary><strong>Raycast and Alfred setup</strong></summary>

Install five launchers for Clean, Uninstall, Optimize, Analyze, and Status:

```bash
curl -fsSL https://raw.githubusercontent.com/tw93/Mole/main/scripts/setup-quick-launchers.sh | bash
```

The script adds Raycast commands and, when Alfred preferences are present, matching Alfred workflows with the keywords `clean`, `uninstall`, `optimize`, `analyze`, and `status`.

Raycast needs one manual setup:

1. Open **Raycast Settings > Extensions > Script Commands**.
2. Add `~/Library/Application Support/Raycast/script-commands` as a script directory.
3. Run **Reload Script Directories** in Raycast.

The launchers auto-detect Terminal, iTerm2, Alacritty, kitty, WezTerm, Ghostty, Hyper, WindTerm, and Warp. Set `MO_LAUNCHER_APP=<name>` to choose one; you can also run Mole directly in [Kaku](https://github.com/tw93/Kaku).

</details>

## Community

Thanks to everyone who helped build Mole. Go follow them. ❤️

<a href="https://github.com/tw93/Mole/graphs/contributors">
  <img src="./CONTRIBUTORS.svg?v=2" alt="Mole contributors" width="1000" />
</a>

<br/><br/>
Real feedback from users who shared Mole on 𝕏.

<img src="./docs/img/mole-love.png" alt="Community feedback on Mole" width="1000" />

Watch the [Mole tutorial video](https://www.youtube.com/watch?v=UEe9-w4CcQ0) by PAPAYA 電腦教室.

## Support

- Getting [Mole for Mac](https://mole.fit) is the most direct way to support Mole's development
- If Mole helped you, give it a star, [share it](https://x.com/intent/tweet?url=https://github.com/tw93/Mole&text=Mole%20-%20Deep%20clean%20and%20optimize%20your%20Mac.), or open an issue or PR
- I have two cats, TangYuan and Coke, and if Mole makes your life a little easier, feel free to treat them to <a href="https://cats.tw93.fun?name=Mole" target="_blank">canned food 🥩</a>

These lovely people already did 🐱

<a href="https://cats.tw93.fun?name=Mole"><img src="https://raw.githubusercontent.com/tw93/sponsors/main/assets/sponsors.svg" alt="Mole supporters" width="1000" loading="lazy" /></a>

## License

Mole is open source under GPL-3.0; see [LICENSE](LICENSE). Any modified version you share must remain under the same license. If you fork Mole, please use a distinct name and credit Mole as the upstream source; see [TRADEMARK.md](TRADEMARK.md). [Mole for Mac](https://mole.fit) is a separate proprietary app, and Mole is here for the long run.
