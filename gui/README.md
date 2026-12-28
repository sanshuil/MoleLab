# MoleLab GUI (macOS)

Mole 的桌面界面，Wails（Go + React）。界面本身不删除任何文件：所有改动都由仓库里的 `mole` 脚本完成，界面只负责调用和展示。

## 下载安装

- 下载：[MoleLab-macos-universal.zip](https://github.com/sanshuil/MoleLab/releases/latest/download/MoleLab-macos-universal.zip)（[全部版本](https://github.com/sanshuil/MoleLab/releases) · [介绍页](https://sanshuil.github.io/MoleLab/)）
- 要求 macOS 12 及以上，Apple Silicon 与 Intel 通用。包里已内置 Mole，不需要另装；如果电脑上通过 Homebrew 装了版本不低于内置的 Mole，会优先使用它（见「跟随上游 Mole 更新」）。
- 解压后把 `MoleLab.app` 拖进「应用程序」。应用没有经过 Apple 公证，首次打开请右键选择「打开」，或执行 `xattr -dr com.apple.quarantine /Applications/MoleLab.app`。
- 使用微信文件页前，在「系统设置 → 隐私与安全性 → 完全磁盘访问权限」里允许 MoleLab。
- 校验下载：把 `.sha256` 文件下载到同一目录，执行 `shasum -a 256 -c MoleLab-macos-universal.zip.sha256`。

下面的内容面向从源码构建和参与开发的人。

## 页面

| 页面 | 调用 | 是否改动文件 |
|---|---|---|
| 系统状态 | `bin/status-go --json` | 否 |
| 磁盘分析 | `bin/analyze-go --json <路径>` | 否，没有删除按钮，只能「在 Finder 中显示」 |
| 清理 | 预览：`mole clean --dry-run`；执行：终端里 `mole clean` | 预览否；执行是 |
| 卸载应用 | 列表：`mole uninstall --list`；终端里 `mole uninstall [--dry-run] <名称>` | 预览否；执行是 |
| 卸载残留提醒 | 监视 `/Applications` 和 `~/Applications`，应用被拖进废纸篓后用 Mole 的卸载规则（`leftovers.sh`）按 Bundle ID 查找残留并发通知；默认关闭，在「卸载应用」页打开 | 查找否；确认后「移到废纸篓」是 |
| 维护 | 终端里 `mole optimize` / `mole purge`（可加 `--dry-run`） | 预览否；执行是 |
| 操作历史 | `mole history --json` | 否 |
| 微信文件 | 应用自己扫描 `xwechat_files/<账号>/msg/{attach,video,file}` | 扫描、筛选、查重否；「移到废纸篓」是 |
| 进程与内存 | `ps`；退出走 AppKit `terminate`（无窗口的进程用 SIGTERM），强制结束用 SIGKILL | 列表否；「退出 / 强制结束」是 |

## 安全设计

- **安全模式每次启动都是开的**。开着时所有命令强制带 `--dry-run` 和 `MOLE_DRY_RUN=1`，「执行」按钮不可点。唯一的例外是「更新 Mole」：`mo update` 没有预览模式，也只替换 Mole 自己、不碰用户文件，所以不受安全模式拦截（仍要经过一次确认，Mole 自己还会让你确认）。
- 设置环境变量 `MOLELAB_FORCE_DRY_RUN=1` 启动后，安全模式无法在界面里关闭。测试时请用它。
- 真实执行需要三步：关闭安全模式（弹窗确认）→ 点执行（再弹窗确认）→ 在内嵌终端里回答 Mole 自己的确认和 sudo 提示。界面不会替你按任何键。
- 不经过终端的调用（管道）只有只读命令和 `clean --dry-run`。`mole clean` 在没有终端时会不经确认直接清理，所以代码里禁止不带 `--dry-run` 走管道（`isDryRunArgs` 守卫 + 单元测试）。
- 命令参数是固定的 argv，不拼 shell；应用名称会校验，不能以 `-` 开头。

## 微信文件与进程

- 微信文件页只列出并只允许处理 `msg/attach`、`msg/video`、`msg/file` 下的普通文件。每个路径在移动前都重新校验（`resolveWeChatTarget`）：数据库、配置、符号链接、`..` 一律拒绝，一个不合格就整批拒绝。
- 删除只有「移到废纸篓」（系统 API，可恢复），没有直接删除。安全模式下按钮只做校验和统计。微信运行时拒绝真实删除。记录按 Mole 的格式写进 `~/Library/Logs/mole/operations.log` 和 `deletions.log`，在「操作历史」（`mo history`）里显示为 `wechat` 会话。
- 微信的联系人库是加密的，聊天只能显示编号；可以手动命名，名称存在 `~/Library/Application Support/MoleLab/wechat-aliases.json`。只有图片按聊天分目录。
- 进程页不能结束系统进程、其他用户的进程、MoleLab 自身和它正在运行的任务；安全模式下不能结束任何进程。
- 进程页按应用合并（同一个 `.app` 的辅助进程归到一起），可展开、排序。右键或「⋯」：退出、强制结束、退出整个应用、在 Finder 中显示、只看该应用、复制 PID / 路径；选中后 ⌫ 退出，⌥⌫ 强制结束，都要再确认。
- 「退出」先像程序坞那样请应用正常退出（`NSRunningApplication terminate`），不是应用的进程才发 SIGTERM。按应用退出（`QuitApp`）只处理该应用未受保护的进程，执行前重新读取进程列表核对 PID 与名称。
- 首次扫描微信目录时 macOS 可能弹出「访问其他 App 的数据」的授权。

## 运行

```bash
# 仓库根目录，先编译 Mole 自带的两个 Go 程序
make build

# 编译界面（需要 Go、Node、pnpm、Wails CLI v2）
cd gui
go install github.com/wailsapp/wails/v2/cmd/wails@v2.17.2
"$(go env GOPATH)/bin/wails" build

# 以只预览模式启动
MOLELAB_FORCE_DRY_RUN=1 ./build/bin/molelab.app/Contents/MacOS/molelab
```

使用的 Mole 按这个顺序确定：`MOLELAB_ROOT` 指定的目录；打包版里，`MoleLab.app/Contents/Resources/mole`（但 Homebrew 装的 Mole 版本不低于内置时优先用 Homebrew 的）；从可执行文件和当前目录向上查找含 `mole` 与 `lib/core/base.sh` 的目录；最后回退到 Homebrew 的 Mole。

开发：`wails dev`（同样建议加 `MOLELAB_FORCE_DRY_RUN=1`）。测试：`go vet . && go test .`。

## 菜单栏与外观

- 启动后菜单栏会出现一个内存图标和占用百分比（每 15 秒刷新）。点开是一个面板：已用内存、「可清理」的闲置开发进程、占用最高的应用、系统关键进程。
- 「可清理」的判定很窄：不属于任何应用、不是 launchd 任务的脚本进程（node、python、bun、deno、ruby、php），并且工作目录已被删除，或者已脱离终端、运行超过 1 小时且空闲。拿不准的一律不列。
- 默认不勾选任何一项；结束要点两次确认，发送的是普通退出信号。安全模式开启时面板只能看，不能结束进程。
- 「占用最高的应用」可在内存 / CPU 之间切换。点一行打开主窗口的进程页并只显示该应用；右键或「⋯」可退出、强制结束（再点一次确认，5 秒后自动取消）。
- 顶部有清理、磁盘、卸载、状态的快捷入口；有待处理的卸载残留时「卸载」显示角标。
- 关闭主窗口后 MoleLab 留在菜单栏；用 ⌘Q 或面板里的「退出」退出。设置 `MOLELAB_NO_MENUBAR=1` 可以不显示菜单栏图标。
- 外观支持浅色和深色，默认跟随系统，可在侧边栏底部切换。

## 跟随上游 Mole 更新

GUI 不复制 Mole 的清理逻辑，清理、卸载、维护、分析、状态、历史都是直接调用这份检出里的 Mole，所以把 Mole 更新到新版本，GUI 的扫描范围和保护规则就跟着更新。

打包版默认用 `Contents/Resources/mole` 里内置的 Mole；如果电脑上通过 Homebrew 装了 Mole（`/opt/homebrew/opt/mole/libexec` 或 `/usr/local/opt/mole/libexec`），且版本不低于内置的，就优先用 Homebrew 那份。这样在终端运行 `mo update` 或 `brew upgrade mole` 更新 Mole 之后，重启 MoleLab 就生效，不需要等新的 MoleLab 版本。Homebrew 版本比内置旧时仍然用内置的，避免反向降级。

设置页「检查更新」发现上游 Mole 有新版时，会给一个「在终端更新 Mole」按钮，在内嵌终端里运行 `mo update`。Homebrew 装的会走 `brew upgrade mole`；内置的由 Mole 自己的更新流程在 `MoleLab.app/Contents/Resources/mole` 里原地更新（`mo update` 把该目录当作 install 和 config 目录，lib、bin 和 Go 工具一起换）。原地更新会改到 app 包里的文件，`codesign --verify` 会因为资源封印失效而报错；但包在首次打开时已经去掉 quarantine，实测不影响启动。源码检出里运行时用的是开发目录，不显示这个按钮，请用 `sync-upstream.sh`。

```bash
./gui/sync-upstream.sh           # 只看上游多了哪些提交，不改任何东西
./gui/sync-upstream.sh --apply   # 合并上游、重新编译 Mole 的 Go 工具、跑 GUI 测试
```

GUI 里少数几处照抄了 Mole 的规则（微信运行检测、操作日志格式、清理预览清单格式、白名单路径）。`TestMirroredMoleRulesStillMatchUpstream` 和 `TestWeChatTrashIsListedByMoleHistory` 会在上游改动这些规则时失败，提醒同步修改。

## 发布与介绍页

- 介绍页：`gui/site/index.html`，推送到 `main` 后由 `.github/workflows/gui-pages.yml` 部署到 GitHub Pages。
- 发布：推送 `gui-v<x.y.z>` 标签，`.github/workflows/gui-release.yml` 会在 macOS runner 上构建通用版并创建 Release。标签前缀是 `gui-v`，不会触发 Mole CLI 自己的 `V*` 发布流程。

```bash
git tag gui-v0.1.0 && git push origin gui-v0.1.0     # 发布
./gui/build-release.sh 0.1.0                         # 本地打同样的包，不发布
```

GitHub 的 macOS runner 排不上队时（任务一直 `queued` 或被取消，提示 "not acquired by Runner"），可以在本机打包后手动发布，效果相同；工作流之后再跑到时只会覆盖同名文件：

```bash
./gui/build-release.sh 0.1.0
gh release create gui-v0.1.0 --verify-tag --latest --title "MoleLab 0.1.0" \
  gui/build/bin/MoleLab-macos-universal.zip gui/build/bin/MoleLab-macos-universal.zip.sha256
```

构建带 `-trimpath`，发布的二进制里不含构建机器的目录路径。

发布包把 Mole（`mole`、`lib/`、`bin/`）放在 `MoleLab.app/Contents/Resources/mole`，所以下载后不需要另装 Mole。应用只有 ad-hoc 签名，没有公证。
