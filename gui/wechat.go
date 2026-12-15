package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// WeChat 4.x keeps chat media under
//
//	<base>/<account>/msg/attach/<chat hash>/<YYYY-MM>/Img/*.dat   images, per chat
//	<base>/<account>/msg/video/<YYYY-MM>/*.mp4|*.jpg              videos and covers
//	<base>/<account>/msg/file/<YYYY-MM>/*                         received files
//
// Only those three trees are ever listed or moved to Trash. Databases, config
// and caches next to them are never touched.

const wechatDirEnv = "MOLELAB_WECHAT_DIR"

var wechatMediaDirs = map[string]bool{"attach": true, "video": true, "file": true}

var chatHashPattern = regexp.MustCompile(`^[0-9a-f]{32}$`)

// wechatBase is the xwechat_files directory. MOLELAB_WECHAT_DIR points tests at
// a throwaway tree.
func wechatBase() (string, error) {
	if dir := os.Getenv(wechatDirEnv); dir != "" {
		return filepath.Clean(dir), nil
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(home, "Library/Containers/com.tencent.xinWeChat/Data/Documents/xwechat_files"), nil
}

// WeChatFile is one media file. Path is relative to the base directory.
type WeChatFile struct {
	Path    string `json:"path"`
	Size    int64  `json:"size"`
	MTime   int64  `json:"mtime"`
	Kind    string `json:"kind"`
	Ext     string `json:"ext"`
	Chat    string `json:"chat"`
	Account string `json:"account"`
}

// WeChatScanResult is a read-only listing of the media trees.
type WeChatScanResult struct {
	Base     string       `json:"base"`
	Accounts []string     `json:"accounts"`
	Files    []WeChatFile `json:"files"`
	Running  bool         `json:"running"`
	Unread   int          `json:"unread"`
	// Others are the folders next to the media trees. They are sized so the
	// total is honest, and are never listed file by file or offered for removal.
	Others []WeChatOther `json:"others"`
}

// WeChatOther is one folder this app measures but does not clean.
type WeChatOther struct {
	Name string `json:"name"`
	Size int64  `json:"size"`
	Note string `json:"note"`
}

var wechatOtherNotes = map[string]string{
	"db_storage": "聊天记录数据库",
	"cache":      "微信自身缓存",
	"business":   "表情与收藏",
	"config":     "账号配置",
	"resource":   "资源",
}

// dirSize sums regular files under root. Unreadable entries are counted.
func dirSize(ctx context.Context, root string, unread *int) int64 {
	var total int64
	filepath.WalkDir(root, func(_ string, d fs.DirEntry, err error) error {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if err != nil {
			*unread++
			if d != nil && d.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		if d.Type().IsRegular() {
			if info, err := d.Info(); err == nil {
				total += info.Size()
			}
		}
		return nil
	})
	return total
}

// measureWeChatOthers sizes everything in an account folder that the media
// scan does not cover: the account's other folders, and msg/ subfolders other
// than attach, video and file.
func measureWeChatOthers(ctx context.Context, base string, accounts []string, unread *int) []WeChatOther {
	sizes := map[string]int64{}
	add := func(dir, label string, skip map[string]bool) {
		entries, err := os.ReadDir(dir)
		if err != nil {
			return
		}
		for _, e := range entries {
			if skip[e.Name()] {
				continue
			}
			full := filepath.Join(dir, e.Name())
			if e.IsDir() {
				sizes[label+e.Name()] += dirSize(ctx, full, unread)
			} else if info, err := e.Info(); err == nil && info.Mode().IsRegular() {
				sizes[label+e.Name()] += info.Size()
			}
		}
	}
	for _, account := range accounts {
		add(filepath.Join(base, account), "", map[string]bool{"msg": true})
		add(filepath.Join(base, account, "msg"), "msg/", wechatMediaDirs)
	}
	others := []WeChatOther{}
	for name, size := range sizes {
		if size > 0 {
			others = append(others, WeChatOther{Name: name, Size: size, Note: wechatOtherNotes[name]})
		}
	}
	sort.Slice(others, func(i, j int) bool { return others[i].Size > others[j].Size })
	return others
}

func classifyWeChatFile(top, ext string) string {
	switch top {
	case "attach":
		switch ext {
		case "dat":
			return "image"
		case "mp4", "mov":
			return "video"
		}
		return "other"
	case "video":
		switch ext {
		case "mp4", "mov":
			return "video"
		case "jpg", "jpeg", "png":
			return "cover"
		}
		return "other"
	case "file":
		return "file"
	}
	return "other"
}

func wechatAccounts(base string) ([]string, error) {
	entries, err := os.ReadDir(base)
	if err != nil {
		return nil, err
	}
	var accounts []string
	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		if info, err := os.Stat(filepath.Join(base, e.Name(), "msg")); err == nil && info.IsDir() {
			accounts = append(accounts, e.Name())
		}
	}
	return accounts, nil
}

func scanWeChat(ctx context.Context, base string) (WeChatScanResult, error) {
	result := WeChatScanResult{Base: base, Files: []WeChatFile{}, Others: []WeChatOther{}}
	accounts, err := wechatAccounts(base)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return result, errors.New("没有找到微信 4.x 的存储目录：" + base)
		}
		if errors.Is(err, fs.ErrPermission) {
			return result, errors.New("没有权限读取微信目录。请在「系统设置 → 隐私与安全性」里允许 MoleLab 访问其他 App 的数据（或完全磁盘访问权限）后重试。")
		}
		return result, err
	}
	result.Accounts = accounts
	for _, account := range accounts {
		for top := range wechatMediaDirs {
			root := filepath.Join(base, account, "msg", top)
			walkErr := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
				if ctx.Err() != nil {
					return ctx.Err()
				}
				if err != nil {
					result.Unread++
					if d != nil && d.IsDir() {
						return fs.SkipDir
					}
					return nil
				}
				if !d.Type().IsRegular() {
					return nil // directories are walked; symlinks and specials are ignored
				}
				info, err := d.Info()
				if err != nil {
					result.Unread++
					return nil
				}
				rel, err := filepath.Rel(base, path)
				if err != nil {
					return nil
				}
				parts := strings.Split(rel, string(filepath.Separator))
				ext := strings.ToLower(strings.TrimPrefix(filepath.Ext(d.Name()), "."))
				file := WeChatFile{
					Path: rel, Size: info.Size(), MTime: info.ModTime().Unix(),
					Kind: classifyWeChatFile(top, ext), Ext: ext, Account: account,
				}
				if top == "attach" && len(parts) > 4 && chatHashPattern.MatchString(parts[3]) {
					file.Chat = parts[3]
				}
				result.Files = append(result.Files, file)
				return nil
			})
			if walkErr != nil && ctx.Err() != nil {
				return result, errors.New("已取消")
			}
		}
	}
	result.Others = measureWeChatOthers(ctx, base, accounts, &result.Unread)
	if ctx.Err() != nil {
		return result, errors.New("已取消")
	}
	return result, nil
}

// wechatRunning uses the same three probes as wechat_running in Mole's
// lib/clean/app_caches.sh, so helper processes also count as running.
var wechatRunning = func() bool {
	for _, args := range [][]string{
		{"-x", "WeChat"},
		{"-x", "WeChatAppEx"},
		{"-f", "/WeChat[.]app/Contents/MacOS/"},
	} {
		if exec.Command("/usr/bin/pgrep", args...).Run() == nil {
			return true
		}
	}
	return false
}

// moleWhitelist reads the paths the person told Mole to keep
// (~/.config/mole/whitelist). The WeChat cleaner keeps them too.
var moleWhitelist = func() []string {
	home, err := os.UserHomeDir()
	if err != nil {
		return nil
	}
	data, err := os.ReadFile(filepath.Join(home, ".config", "mole", "whitelist"))
	if err != nil {
		return nil
	}
	var patterns []string
	for _, line := range strings.Split(string(data), "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		if line == "~" || strings.HasPrefix(line, "~/") {
			line = home + line[1:]
		}
		patterns = append(patterns, line)
	}
	return patterns
}

// whitelisted reports whether a pattern covers the path or a folder above it.
// Case is folded, as on APFS; that can only keep more.
func whitelisted(path string, patterns []string) bool {
	path = strings.ToLower(filepath.Clean(path))
	for _, pattern := range patterns {
		pattern = strings.ToLower(strings.TrimSuffix(strings.TrimSuffix(pattern, "/*"), "/"))
		if pattern == "" {
			continue
		}
		for p := path; p != "/" && p != "."; p = filepath.Dir(p) {
			if p == pattern {
				return true
			}
			if ok, _ := filepath.Match(pattern, p); ok {
				return true
			}
		}
	}
	return false
}

// WeChatScan lists the WeChat media files. Read-only.
// WeChatAccess reports whether MoleLab can read the WeChat container, so the
// page can guide the user before attempting a full scan. It reads one directory
// entry and never writes. macOS blocks reading another app's container until the
// user grants Full Disk Access; that permission cannot be requested with a
// prompt, so the only recourse is to point the user at System Settings.
type WeChatAccess struct {
	Base      string `json:"base"`
	Granted   bool   `json:"granted"`
	Installed bool   `json:"installed"`
	Reason    string `json:"reason"`
}

func (a *App) WeChatAccess() WeChatAccess {
	base, err := wechatBase()
	if err != nil {
		return WeChatAccess{Reason: err.Error()}
	}
	res := WeChatAccess{Base: base}
	switch _, err := os.ReadDir(base); {
	case err == nil:
		res.Granted, res.Installed = true, true
	case errors.Is(err, fs.ErrPermission):
		// EPERM from a container we may not read: the path is there behind the
		// TCC wall, the user just has not granted Full Disk Access yet.
		res.Installed = true
		res.Reason = "没有权限读取微信目录。请在「系统设置 → 隐私与安全性 → 完全磁盘访问权限」里允许 MoleLab，然后重新打开 MoleLab。"
	case errors.Is(err, fs.ErrNotExist):
		res.Reason = "没有找到微信 4.x 的存储目录，请确认已安装并登录微信 4.x。"
	default:
		res.Reason = err.Error()
	}
	return res
}

// OpenPrivacySettings opens the Full Disk Access pane in System Settings. The
// user must add MoleLab there and relaunch; Full Disk Access takes effect only
// after a restart and can never be granted by the app itself.
func (a *App) OpenPrivacySettings() error {
	return exec.Command("/usr/bin/open",
		"x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles").Start()
}

func (a *App) WeChatScan() (WeChatScanResult, error) {
	base, err := wechatBase()
	if err != nil {
		return WeChatScanResult{}, err
	}
	ctx, done := a.startJob("wechat-scan", 10*time.Minute)
	defer done()
	result, err := scanWeChat(ctx, base)
	result.Running = wechatRunning()
	return result, err
}

// DupGroup is a set of byte-identical files.
type DupGroup struct {
	Hash  string   `json:"hash"`
	Size  int64    `json:"size"`
	Paths []string `json:"paths"`
}

func hashFile(ctx context.Context, path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	buf := make([]byte, 1<<20)
	for {
		if ctx.Err() != nil {
			return "", ctx.Err()
		}
		n, err := f.Read(buf)
		h.Write(buf[:n])
		if err == io.EOF {
			break
		}
		if err != nil {
			return "", err
		}
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

// findDuplicates groups files with identical content: same size first, then
// SHA-256 of the whole file. Files that cannot be read are left out, so an
// unreadable file is never reported as a duplicate.
func findDuplicates(ctx context.Context, base string, files []WeChatFile, minSize int64, progress func(done, total int)) ([]DupGroup, error) {
	if minSize < 1 {
		minSize = 1
	}
	bySize := map[int64][]string{}
	for _, f := range files {
		if f.Size >= minSize {
			bySize[f.Size] = append(bySize[f.Size], f.Path)
		}
	}
	total := 0
	for _, paths := range bySize {
		if len(paths) > 1 {
			total += len(paths)
		}
	}
	done := 0
	groups := []DupGroup{}
	for size, paths := range bySize {
		if len(paths) < 2 {
			continue
		}
		byHash := map[string][]string{}
		for _, rel := range paths {
			sum, err := hashFile(ctx, filepath.Join(base, rel))
			if ctx.Err() != nil {
				return nil, errors.New("已取消")
			}
			done++
			if progress != nil && (done%50 == 0 || done == total) {
				progress(done, total)
			}
			if err != nil {
				continue
			}
			byHash[sum] = append(byHash[sum], rel)
		}
		for sum, same := range byHash {
			if len(same) > 1 {
				sort.Strings(same)
				groups = append(groups, DupGroup{Hash: sum, Size: size, Paths: same})
			}
		}
	}
	sort.Slice(groups, func(i, j int) bool {
		wi := groups[i].Size * int64(len(groups[i].Paths)-1)
		wj := groups[j].Size * int64(len(groups[j].Paths)-1)
		if wi != wj {
			return wi > wj
		}
		return groups[i].Hash < groups[j].Hash
	})
	return groups, nil
}

// WeChatDuplicates finds byte-identical media files. Read-only.
func (a *App) WeChatDuplicates(minSize int64) ([]DupGroup, error) {
	base, err := wechatBase()
	if err != nil {
		return nil, err
	}
	ctx, done := a.startJob("wechat-dups", 30*time.Minute)
	defer done()
	scan, err := scanWeChat(ctx, base)
	if err != nil {
		return nil, err
	}
	return findDuplicates(ctx, base, scan.Files, minSize, func(d, t int) {
		if a.ctx != nil {
			runtime.EventsEmit(a.ctx, "wechat:dups", map[string]int{"done": d, "total": t})
		}
	})
}

// resolveWeChatTarget turns a relative path from the frontend into an absolute
// one, or refuses. It accepts only regular files inside
// <base>/<account>/msg/{attach,video,file}/, and checks the resolved location
// so a symlink cannot lead outside the base.
func resolveWeChatTarget(base, rel string) (string, os.FileInfo, error) {
	if rel == "" || filepath.IsAbs(rel) || strings.ContainsRune(rel, 0) {
		return "", nil, fmt.Errorf("路径不合法：%q", rel)
	}
	parts := strings.Split(rel, string(filepath.Separator))
	if len(parts) < 5 || parts[1] != "msg" || !wechatMediaDirs[parts[2]] {
		return "", nil, fmt.Errorf("不在微信媒体目录内：%s", rel)
	}
	for _, p := range parts {
		if p == "" || p == "." || p == ".." {
			return "", nil, fmt.Errorf("路径不合法：%s", rel)
		}
	}
	abs := filepath.Join(base, rel)
	info, err := os.Lstat(abs)
	if err != nil {
		return "", nil, fmt.Errorf("文件不存在：%s", rel)
	}
	if !info.Mode().IsRegular() {
		return "", nil, fmt.Errorf("不是普通文件：%s", rel)
	}
	realBase, err := filepath.EvalSymlinks(base)
	if err != nil {
		return "", nil, err
	}
	realPath, err := filepath.EvalSymlinks(abs)
	if err != nil {
		return "", nil, err
	}
	allowed := filepath.Join(realBase, parts[0], "msg", parts[2]) + string(filepath.Separator)
	if !strings.HasPrefix(realPath, allowed) {
		return "", nil, fmt.Errorf("路径解析后离开了微信媒体目录：%s", rel)
	}
	return realPath, info, nil
}

// TrashResult reports what a Trash request did, or would do in safe mode.
type TrashResult struct {
	DryRun bool     `json:"dryRun"`
	Count  int      `json:"count"`
	Bytes  int64    `json:"bytes"`
	Failed []string `json:"failed"`
	// Kept counts picked files that Mole's whitelist protects; they stay.
	Kept int `json:"kept"`
	// LogFailed is set when Mole's operation log could not be written.
	LogFailed bool `json:"logFailed"`
}

// trashFile is replaced in tests; the real one asks macOS to move the file to
// the Trash (recoverable), never unlinks.
var trashFile = moveToTrash

// WeChatTrash moves the given media files to the Trash. In safe mode it only
// validates and totals them. Every path is validated before anything moves; one
// bad path refuses the whole request.
func (a *App) WeChatTrash(rels []string) (TrashResult, error) {
	result := TrashResult{Failed: []string{}}
	base, err := wechatBase()
	if err != nil {
		return result, err
	}
	if len(rels) == 0 {
		return result, errors.New("没有选中文件")
	}
	type target struct {
		rel, abs string
		size     int64
	}
	seen := map[string]bool{}
	keep := moleWhitelist()
	var targets []target
	for _, rel := range rels {
		abs, info, err := resolveWeChatTarget(base, rel)
		if err != nil {
			return result, err
		}
		if seen[abs] {
			continue
		}
		seen[abs] = true
		if whitelisted(abs, keep) || whitelisted(filepath.Join(base, rel), keep) {
			result.Kept++
			continue
		}
		targets = append(targets, target{rel, abs, info.Size()})
	}
	result.DryRun = a.effectiveDryRun(false)
	if result.DryRun {
		for _, t := range targets {
			result.Count++
			result.Bytes += t.size
		}
		return result, nil
	}
	if wechatRunning() {
		return result, errors.New("微信正在运行。请先退出微信再清理，避免它正在读写这些文件。")
	}
	if len(targets) == 0 {
		return result, nil
	}
	audit := newTrashAudit("wechat")
	audit.begin()
	for _, t := range targets {
		err := trashFile(t.abs)
		audit.record(t.abs, t.size, err)
		if err != nil {
			result.Failed = append(result.Failed, t.rel)
			continue
		}
		result.Count++
		result.Bytes += t.size
	}
	audit.end()
	result.LogFailed = audit.err != nil
	return result, nil
}

// Chat names: WeChat's contact database is encrypted, so chats are shown by
// their folder hash and the person can name them. The names live in MoleLab's
// own file, never in WeChat's data.

func aliasFile() (string, error) {
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "MoleLab", "wechat-aliases.json"), nil
}

// WeChatAliases returns the saved chat names, keyed by chat hash.
func (a *App) WeChatAliases() map[string]string {
	aliases := map[string]string{}
	path, err := aliasFile()
	if err != nil {
		return aliases
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return aliases
	}
	_ = json.Unmarshal(data, &aliases)
	return aliases
}

// SetWeChatAlias names a chat; an empty name removes it.
func (a *App) SetWeChatAlias(chat, name string) error {
	if !chatHashPattern.MatchString(chat) {
		return errors.New("聊天编号不合法")
	}
	name = strings.TrimSpace(name)
	if len([]rune(name)) > 60 {
		return errors.New("名称太长")
	}
	path, err := aliasFile()
	if err != nil {
		return err
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	aliases := map[string]string{}
	if data, err := os.ReadFile(path); err == nil {
		_ = json.Unmarshal(data, &aliases)
	}
	if name == "" {
		delete(aliases, chat)
	} else {
		aliases[chat] = name
	}
	data, err := json.MarshalIndent(aliases, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	return os.WriteFile(path, data, 0o600)
}

// RevealWeChatFile shows one media file in Finder.
func (a *App) RevealWeChatFile(rel string) error {
	base, err := wechatBase()
	if err != nil {
		return err
	}
	abs, _, err := resolveWeChatTarget(base, rel)
	if err != nil {
		return err
	}
	return exec.Command("/usr/bin/open", "-R", abs).Run()
}

// PreviewWeChatFile opens one media file in Quick Look. WeChat stores chat
// images encrypted (.dat), so those cannot be previewed.
func (a *App) PreviewWeChatFile(rel string) error {
	base, err := wechatBase()
	if err != nil {
		return err
	}
	abs, _, err := resolveWeChatTarget(base, rel)
	if err != nil {
		return err
	}
	if strings.EqualFold(filepath.Ext(abs), ".dat") {
		return errors.New("微信把聊天图片加密保存为 .dat，无法预览")
	}
	cmd := exec.Command("/usr/bin/qlmanage", "-p", abs)
	if err := cmd.Start(); err != nil {
		return err
	}
	go func() { _ = cmd.Wait() }()
	return nil
}
