package main

// App removal watch: when an app disappears from /Applications or
// ~/Applications (dragged to the Trash, deleted by another tool), MoleLab asks
// Mole which leftovers that app has and, if there are any, posts one system
// notification. Clicking it opens the list; nothing is removed until the person
// picks items and confirms, and then only into the Trash.
//
// Safety contract:
//   - Off by default; the person turns it on.
//   - Leftovers come only from Mole's own discovery and uninstall protection
//     policy (leftovers.sh). MoleLab adds no matching of its own.
//   - An app is reported only when it is gone for good: the same bundle id is
//     not installed anywhere else (updates replace the bundle, moves rename it),
//     and Mole did not just uninstall it itself.
//   - The Trash step rechecks everything at the sink: the app is still absent
//     and not running, Mole still offers each path, each path is a real
//     user-owned item under the home or the user's Darwin folders, and Mole's
//     whitelist does not keep it.

import (
	"bufio"
	"context"
	"crypto/rand"
	_ "embed"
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
	"sync"
	"time"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

//go:embed leftovers.sh
var leftoversScript string

// Leftover kinds, as leftovers.sh reports them.
const (
	kindCache    = "cache"    // A: cache or log
	kindOwn      = "own"      // O: data keyed by the app's own identifier
	kindPersonal = "personal" // P: matched by name, may be the person's own content
	kindSystem   = "system"   // S: needs an administrator, listed only
)

type LeftoverItem struct {
	Path     string `json:"path"`
	Kind     string `json:"kind"`
	Size     int64  `json:"size"` // -1 when not measured
	Selected bool   `json:"selected"`
}

type LeftoverReport struct {
	ID        string         `json:"id"`
	AppName   string         `json:"appName"`
	BundleID  string         `json:"bundleId"`
	AppPath   string         `json:"appPath"`
	TrashPath string         `json:"trashPath"`
	RemovedAt string         `json:"removedAt"`
	Items     []LeftoverItem `json:"items"`
	Total     int64          `json:"total"`
	Status    string         `json:"status"` // pending | done
	Result    *TrashResult   `json:"result,omitempty"`
}

type AppWatchState struct {
	Enabled bool `json:"enabled"`
	// Notify is false when macOS has not allowed MoleLab's notifications;
	// reports still appear on the Uninstall page.
	Notify    bool   `json:"notify"`
	Available bool   `json:"available"`
	Watching  int    `json:"watching"`
	Error     string `json:"error"`
}

type appEntry struct {
	Path     string `json:"path"`
	BundleID string `json:"bundleId"`
}

type plistCacheEntry struct {
	mod time.Time
	id  string
}

type pendingRemoval struct {
	entry appEntry
	at    time.Time
}

type appWatcher struct {
	app *App

	roots    []string
	interval time.Duration
	grace    time.Duration

	// Replaced in tests.
	bundleID       func(appPath string) string
	installedElse  func(bundleID string) bool
	probe          func(ctx context.Context, bundleID, name, appPath string) ([]LeftoverItem, error)
	recheck        func(ctx context.Context, bundleID, name, appPath string) ([]LeftoverItem, error)
	recentlyByMole func(appPath string) bool
	trashCopy      func(e appEntry) string
	notify         func(r *LeftoverReport)
	now            func() time.Time

	mu      sync.Mutex
	known   map[string]appEntry
	plists  map[string]plistCacheEntry
	pending map[string]pendingRemoval
	reports []*LeftoverReport
	cancel  context.CancelFunc
	running bool
}

func newAppWatcher(a *App) *appWatcher {
	home, _ := os.UserHomeDir()
	w := &appWatcher{
		app:      a,
		roots:    []string{"/Applications", filepath.Join(home, "Applications")},
		interval: 3 * time.Second,
		grace:    20 * time.Second,
		plists:   map[string]plistCacheEntry{},
		pending:  map[string]pendingRemoval{},
		now:      time.Now,
	}
	w.bundleID = readBundleID
	w.installedElse = spotlightHasApp
	w.recentlyByMole = moleUninstalledRecently
	w.trashCopy = findTrashCopy
	w.probe = a.probeLeftovers
	w.recheck = a.runLeftovers
	w.notify = a.notifyLeftovers
	w.reports = loadReports()
	return w
}

func reportsPath() (string, error) {
	dir, err := settingsDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "leftover-reports.json"), nil
}

// loadReports reads the reports kept from earlier runs, so a notification
// clicked after MoleLab restarted still opens its list.
func loadReports() []*LeftoverReport {
	path, err := reportsPath()
	if err != nil {
		return nil
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	var list []*LeftoverReport
	if json.Unmarshal(data, &list) != nil {
		return nil
	}
	out := list[:0]
	for _, r := range list {
		if r != nil && r.ID != "" && bundleIDPattern.MatchString(r.BundleID) {
			out = append(out, r)
		}
	}
	if len(out) > 20 {
		out = out[:20]
	}
	return out
}

// saveReports writes the reports; callers hold w.mu.
func (w *appWatcher) saveReportsLocked() {
	path, err := reportsPath()
	if err != nil {
		return
	}
	data, err := json.Marshal(w.reports)
	if err != nil {
		return
	}
	if os.MkdirAll(filepath.Dir(path), 0o755) == nil {
		_ = writeFileAtomic(path, data)
	}
}

// ---- settings ----

type molelabSettings struct {
	AppWatch    bool `json:"appWatch"`
	HideMenuBar bool `json:"hideMenuBar,omitempty"`
}

var settingsMu sync.Mutex

// updateSettings changes one setting and keeps the others as stored.
func updateSettings(change func(*molelabSettings)) error {
	settingsMu.Lock()
	defer settingsMu.Unlock()
	s := loadSettings()
	change(&s)
	return saveSettings(s)
}

func settingsDir() (string, error) {
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "MoleLab"), nil
}

func loadSettings() molelabSettings {
	var s molelabSettings
	if dir, err := settingsDir(); err == nil {
		if data, err := os.ReadFile(filepath.Join(dir, "settings.json")); err == nil {
			_ = json.Unmarshal(data, &s)
		}
	}
	return s
}

func saveSettings(s molelabSettings) error {
	dir, err := settingsDir()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	data, _ := json.MarshalIndent(s, "", "  ")
	return writeFileAtomic(filepath.Join(dir, "settings.json"), data)
}

func writeFileAtomic(path string, data []byte) error {
	tmp, err := os.CreateTemp(filepath.Dir(path), ".tmp-*")
	if err != nil {
		return err
	}
	name := tmp.Name()
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		os.Remove(name) // our own temp file
		return err
	}
	if err := tmp.Close(); err != nil {
		os.Remove(name) // our own temp file
		return err
	}
	if err := os.Chmod(name, 0o600); err != nil {
		os.Remove(name) // our own temp file
		return err
	}
	return os.Rename(name, path)
}

func snapshotPath() (string, error) {
	dir, err := settingsDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "apps-snapshot.json"), nil
}

// ---- scanning ----

// scan lists the app bundles in the roots and one folder level below them
// (/Applications/Utilities, vendor folders). ok is false when a root that
// exists could not be read, so a read error never looks like every app gone.
func (w *appWatcher) scan() (map[string]appEntry, bool) {
	apps := map[string]appEntry{}
	for _, root := range w.roots {
		entries, err := os.ReadDir(root)
		if err != nil {
			if errors.Is(err, fs.ErrNotExist) {
				continue
			}
			return nil, false
		}
		for _, e := range entries {
			name := e.Name()
			if strings.HasPrefix(name, ".") || e.Type()&fs.ModeSymlink != 0 || !e.IsDir() {
				continue
			}
			full := filepath.Join(root, name)
			if strings.HasSuffix(strings.ToLower(name), ".app") {
				w.addApp(apps, full)
				continue
			}
			sub, err := os.ReadDir(full)
			if err != nil {
				continue
			}
			for _, s := range sub {
				if strings.HasPrefix(s.Name(), ".") || s.Type()&fs.ModeSymlink != 0 || !s.IsDir() ||
					!strings.HasSuffix(strings.ToLower(s.Name()), ".app") {
					continue
				}
				w.addApp(apps, filepath.Join(full, s.Name()))
			}
		}
	}
	return apps, true
}

func (w *appWatcher) addApp(apps map[string]appEntry, path string) {
	plist := filepath.Join(path, "Contents", "Info.plist")
	info, err := os.Stat(plist)
	if err != nil {
		apps[path] = appEntry{Path: path}
		return
	}
	w.mu.Lock()
	cached, ok := w.plists[path]
	w.mu.Unlock()
	if ok && cached.mod.Equal(info.ModTime()) {
		apps[path] = appEntry{Path: path, BundleID: cached.id}
		return
	}
	id := w.bundleID(path)
	w.mu.Lock()
	w.plists[path] = plistCacheEntry{mod: info.ModTime(), id: id}
	w.mu.Unlock()
	apps[path] = appEntry{Path: path, BundleID: id}
}

var bundleIDPattern = regexp.MustCompile(`^[A-Za-z0-9][-A-Za-z0-9]*(\.[A-Za-z0-9][-A-Za-z0-9]*)+$`)

func readBundleID(appPath string) string {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, "/usr/bin/plutil", "-extract", "CFBundleIdentifier", "raw", "-o", "-",
		filepath.Join(appPath, "Contents", "Info.plist")).Output()
	if err != nil {
		return ""
	}
	id := strings.TrimSpace(string(out))
	if !bundleIDPattern.MatchString(id) {
		return ""
	}
	return id
}

// spotlightHasApp reports whether an app bundle with this id is still on any
// indexed volume, outside the Trash. A mounted installer image counts too:
// that only means no notification, the safe direction.
func spotlightHasApp(bundleID string) bool {
	if !bundleIDPattern.MatchString(bundleID) {
		return true
	}
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, "/usr/bin/mdfind",
		fmt.Sprintf("kMDItemCFBundleIdentifier == '%s'", bundleID)).Output()
	if err != nil {
		// Unknown counts as still installed.
		return true
	}
	return hasOtherInstall(string(out), os.Getenv("HOME"))
}

func hasOtherInstall(mdfindOut, home string) bool {
	for _, line := range strings.Split(mdfindOut, "\n") {
		line = strings.TrimSpace(line)
		if line == "" || !strings.HasSuffix(strings.ToLower(line), ".app") {
			continue
		}
		if home != "" && (strings.HasPrefix(line, home+"/.Trash/") || line == home+"/.Trash") {
			continue
		}
		if strings.HasPrefix(line, "/.Trashes/") || strings.Contains(line, "/.Trashes/") {
			continue
		}
		// A helper inside another bundle is not an install of this app.
		if strings.Contains(strings.ToLower(filepath.Dir(line)), ".app/") ||
			strings.HasSuffix(strings.ToLower(filepath.Dir(line)), ".app") {
			continue
		}
		return true
	}
	return false
}

// moleUninstalledRecently reports whether Mole's operation log shows this app
// removed in the last 15 minutes: `mo uninstall` already offered its leftovers,
// and what it kept was the person's choice.
func moleUninstalledRecently(appPath string) bool {
	path, ok := moleLogFile("operations.log")
	if !ok {
		return false
	}
	return logMentionsRecent(path, appPath, time.Now(), 15*time.Minute)
}

func logMentionsRecent(logPath, appPath string, now time.Time, window time.Duration) bool {
	f, err := os.Open(logPath)
	if err != nil {
		return false
	}
	defer f.Close()
	const tailBytes = 512 * 1024
	if st, err := f.Stat(); err == nil && st.Size() > tailBytes {
		_, _ = f.Seek(st.Size()-tailBytes, io.SeekStart)
	}
	needle := " " + escapeLogValue(appPath)
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 64*1024), 1024*1024)
	for sc.Scan() {
		line := sc.Text()
		if !strings.HasPrefix(line, "[") || !strings.Contains(line, "] [uninstall") {
			continue
		}
		idx := strings.Index(line, needle)
		if idx < 0 {
			continue
		}
		rest := line[idx+len(needle):]
		// Rows end with the path or "path (detail)"; anything else is a longer
		// path that only starts with this one (paths may contain spaces).
		if rest != "" && !strings.HasPrefix(rest, " (") {
			continue
		}
		end := strings.Index(line, "]")
		if end < 0 {
			continue
		}
		ts, err := time.ParseInLocation("2006-01-02 15:04:05", line[1:end], time.Local)
		if err != nil {
			continue
		}
		if now.Sub(ts) <= window && ts.Sub(now) < time.Minute {
			return true
		}
	}
	return false
}

// findTrashCopy finds the removed bundle in the Trash (Finder may have renamed
// it "Name 10.31.02.app"), so Mole can read its embedded ids. Empty when the
// Trash is emptied or unreadable.
func findTrashCopy(e appEntry) string {
	home, err := os.UserHomeDir()
	if err != nil {
		return ""
	}
	trash := filepath.Join(home, ".Trash")
	entries, err := os.ReadDir(trash)
	if err != nil {
		return ""
	}
	stem := strings.TrimSuffix(filepath.Base(e.Path), filepath.Ext(e.Path))
	best, bestTime := "", time.Time{}
	for _, ent := range entries {
		name := ent.Name()
		if !ent.IsDir() || ent.Type()&fs.ModeSymlink != 0 || !strings.HasSuffix(strings.ToLower(name), ".app") ||
			!strings.HasPrefix(name, stem) {
			continue
		}
		full := filepath.Join(trash, name)
		if readBundleID(full) != e.BundleID {
			continue
		}
		info, err := ent.Info()
		if err != nil {
			continue
		}
		if best == "" || info.ModTime().After(bestTime) {
			best, bestTime = full, info.ModTime()
		}
	}
	return best
}

// ---- lifecycle ----

func (w *appWatcher) start(parent context.Context) {
	w.mu.Lock()
	if w.running {
		w.mu.Unlock()
		return
	}
	ctx, cancel := context.WithCancel(parent)
	w.cancel = cancel
	w.running = true
	w.mu.Unlock()
	go w.loop(ctx)
}

func (w *appWatcher) stop() {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.cancel != nil {
		w.cancel()
	}
	w.cancel = nil
	w.running = false
	w.known = nil
	w.pending = map[string]pendingRemoval{}
}

func (w *appWatcher) watching() int {
	w.mu.Lock()
	defer w.mu.Unlock()
	return len(w.known)
}

func (w *appWatcher) loop(ctx context.Context) {
	// Start from the last saved list, so an app removed while MoleLab was not
	// running is still noticed; the first run ever starts from what is there.
	if saved := loadSnapshot(); saved != nil {
		w.mu.Lock()
		w.known = saved
		w.mu.Unlock()
	}
	tick := time.NewTicker(w.interval)
	defer tick.Stop()
	for {
		w.step(ctx)
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

// step runs one scan: records removals, then settles the ones past the grace
// period.
func (w *appWatcher) step(ctx context.Context) {
	cur, ok := w.scan()
	if !ok {
		return
	}
	now := w.now()
	w.mu.Lock()
	if w.known == nil {
		w.known = cur
		w.mu.Unlock()
		saveSnapshot(cur)
		if w.app != nil && w.app.ctx != nil {
			runtime.EventsEmit(w.app.ctx, "leftovers:changed") // the count is ready
		}
		return
	}
	changed := len(cur) != len(w.known)
	for path, e := range w.known {
		if _, still := cur[path]; still {
			continue
		}
		changed = true
		if e.BundleID == "" {
			continue
		}
		if _, queued := w.pending[path]; !queued {
			w.pending[path] = pendingRemoval{entry: e, at: now}
		}
	}
	for path := range cur {
		if _, was := w.known[path]; !was {
			changed = true
		}
	}
	w.known = cur
	var due []pendingRemoval
	for path, p := range w.pending {
		if _, back := cur[path]; back {
			delete(w.pending, path)
			continue
		}
		if now.Sub(p.at) >= w.grace {
			due = append(due, p)
			delete(w.pending, path)
		}
	}
	w.mu.Unlock()
	if changed {
		saveSnapshot(cur)
		if w.app != nil {
			w.app.emitAppsChanged()
		}
	}
	sort.Slice(due, func(i, j int) bool { return due[i].at.Before(due[j].at) })
	for _, p := range due {
		if ctx.Err() != nil {
			return
		}
		w.settle(ctx, p, cur)
	}
}

func sameBundleInstalled(cur map[string]appEntry, bundleID string) bool {
	for _, e := range cur {
		if strings.EqualFold(e.BundleID, bundleID) {
			return true
		}
	}
	return false
}

// settle decides whether a removal deserves a report and builds it.
func (w *appWatcher) settle(ctx context.Context, p pendingRemoval, cur map[string]appEntry) {
	e := p.entry
	if sameBundleInstalled(cur, e.BundleID) || w.installedElse(e.BundleID) || w.recentlyByMole(e.Path) {
		return
	}
	if w.app != nil && w.app.uninstallRecently() {
		return
	}
	w.mu.Lock()
	for _, r := range w.reports {
		if r.Status == "pending" && strings.EqualFold(r.BundleID, e.BundleID) {
			w.mu.Unlock()
			return
		}
	}
	w.mu.Unlock()
	trash := w.trashCopy(e)
	name := strings.TrimSuffix(filepath.Base(e.Path), filepath.Ext(e.Path))
	pctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	items, err := w.probe(pctx, e.BundleID, name, trash)
	if err != nil {
		return
	}
	offered := 0
	var total int64
	for _, it := range items {
		if it.Kind != kindSystem {
			offered++
			if it.Selected && it.Size > 0 {
				total += it.Size
			}
		}
	}
	if offered == 0 {
		return
	}
	r := &LeftoverReport{
		ID:        newReportID(),
		AppName:   name,
		BundleID:  e.BundleID,
		AppPath:   e.Path,
		TrashPath: trash,
		RemovedAt: p.at.Format("2006-01-02 15:04"),
		Items:     items,
		Total:     total,
		Status:    "pending",
	}
	w.mu.Lock()
	w.reports = append([]*LeftoverReport{r}, w.reports...)
	if len(w.reports) > 20 {
		w.reports = w.reports[:20]
	}
	w.saveReportsLocked()
	w.mu.Unlock()
	if w.notify != nil {
		w.notify(r)
	}
}

func newReportID() string {
	var b [6]byte
	_, _ = rand.Read(b[:])
	return hex.EncodeToString(b[:])
}

func loadSnapshot() map[string]appEntry {
	path, err := snapshotPath()
	if err != nil {
		return nil
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	var list []appEntry
	if json.Unmarshal(data, &list) != nil {
		return nil
	}
	m := map[string]appEntry{}
	for _, e := range list {
		if filepath.IsAbs(e.Path) {
			m[e.Path] = e
		}
	}
	return m
}

func saveSnapshot(apps map[string]appEntry) {
	path, err := snapshotPath()
	if err != nil {
		return
	}
	list := make([]appEntry, 0, len(apps))
	for _, e := range apps {
		list = append(list, e)
	}
	sort.Slice(list, func(i, j int) bool { return list[i].Path < list[j].Path })
	data, _ := json.Marshal(list)
	if os.MkdirAll(filepath.Dir(path), 0o755) == nil {
		_ = writeFileAtomic(path, data)
	}
}

// ---- probing ----

// parseLeftovers reads leftovers.sh output. PROTECTED and TIMEOUT yield no
// items: when Mole cannot answer, nothing is offered.
func parseLeftovers(out string) []LeftoverItem {
	var items []LeftoverItem
	seen := map[string]bool{}
	for _, line := range strings.Split(out, "\n") {
		if line == "PROTECTED" || line == "TIMEOUT" {
			return nil
		}
		tag, path, ok := strings.Cut(line, "\t")
		if !ok || !filepath.IsAbs(path) || seen[path] {
			continue
		}
		var kind string
		selected := false
		switch tag {
		case "A":
			kind, selected = kindCache, true
		case "O":
			kind, selected = kindOwn, true
		case "P":
			kind = kindPersonal
		case "S":
			kind = kindSystem
		default:
			continue
		}
		seen[path] = true
		items = append(items, LeftoverItem{Path: path, Kind: kind, Selected: selected, Size: -1})
	}
	return items
}

func (a *App) runLeftovers(ctx context.Context, bundleID, name, appPath string) ([]LeftoverItem, error) {
	if err := a.requireRoot(); err != nil {
		return nil, err
	}
	if !bundleIDPattern.MatchString(bundleID) {
		return nil, errors.New("invalid bundle id")
	}
	if err := validateAppName(name); err != nil {
		return nil, err
	}
	cmd := exec.CommandContext(ctx, "/bin/bash", "-c", leftoversScript, "leftovers.sh", a.root, bundleID, name, appPath)
	cmd.Env = childEnv()
	cmd.Stdin = nil
	out, err := cmd.Output()
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if err != nil {
		return nil, fmt.Errorf("leftover scan failed: %w", err)
	}
	return parseLeftovers(string(out)), nil
}

func (a *App) probeLeftovers(ctx context.Context, bundleID, name, appPath string) ([]LeftoverItem, error) {
	items, err := a.runLeftovers(ctx, bundleID, name, appPath)
	if err != nil {
		return nil, err
	}
	fda := hasFullDiskAccess()
	for i := range items {
		if items[i].Kind == kindSystem {
			continue
		}
		items[i].Size = measure(items[i].Path, fda, 3*time.Second)
	}
	return items, nil
}

// hasFullDiskAccess reads a file only Full Disk Access opens. It never prompts.
func hasFullDiskAccess() bool {
	f, err := os.Open("/Library/Application Support/com.apple.TCC/TCC.db")
	if err != nil {
		return false
	}
	f.Close()
	return true
}

// measure sums a leftover's size without following symlinks. Without Full
// Disk Access another app's container is left unmeasured: reading inside it
// raises macOS's "access data from other apps" prompt (Mole's rule too).
func measure(path string, fda bool, budget time.Duration) int64 {
	home, _ := os.UserHomeDir()
	if !fda {
		for _, root := range []string{"Library/Containers", "Library/Group Containers"} {
			prefix := filepath.Join(home, root) + "/"
			if strings.HasPrefix(path, prefix) {
				return -1
			}
		}
	}
	info, err := os.Lstat(path)
	if err != nil {
		return -1
	}
	if !info.IsDir() {
		return info.Size()
	}
	deadline := time.Now().Add(budget)
	var total int64
	timedOut := false
	_ = filepath.WalkDir(path, func(_ string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if time.Now().After(deadline) {
			timedOut = true
			return filepath.SkipAll
		}
		if d.Type().IsRegular() {
			if fi, err := d.Info(); err == nil {
				total += fi.Size()
			}
		}
		return nil
	})
	if timedOut {
		return -1
	}
	return total
}

// ---- notifications ----

const leftoverNotifyPrefix = "leftovers-"

func (a *App) initNotifications() bool {
	if a.ctx == nil {
		return false
	}
	a.notifyOnce.Do(func() {
		if err := runtime.InitializeNotifications(a.ctx); err != nil {
			return
		}
		a.notifyReady = true
		runtime.OnNotificationResponse(a.ctx, func(res runtime.NotificationResult) {
			if res.Error != nil {
				return
			}
			id := strings.TrimPrefix(res.Response.ID, leftoverNotifyPrefix)
			if id == res.Response.ID {
				return
			}
			runtime.Show(a.ctx) // brings the app forward when it was hidden
			runtime.WindowShow(a.ctx)
			runtime.WindowUnminimise(a.ctx)
			runtime.EventsEmit(a.ctx, "nav", "uninstall")
			runtime.EventsEmit(a.ctx, "leftovers:open", id)
		})
	})
	return a.notifyReady
}

func (a *App) notifyLeftovers(r *LeftoverReport) {
	if a.ctx == nil {
		return
	}
	runtime.EventsEmit(a.ctx, "leftovers:changed")
	if !a.initNotifications() {
		return
	}
	if ok, err := runtime.CheckNotificationAuthorization(a.ctx); err != nil || !ok {
		return
	}
	n := 0
	for _, it := range r.Items {
		if it.Kind != kindSystem {
			n++
		}
	}
	body := fmt.Sprintf("发现 %d 项残留文件", n)
	if r.Total > 0 {
		body += "，约 " + logSizeText(r.Total)
	}
	body += "。点按查看清单，确认后才会移到废纸篓。"
	_ = runtime.SendNotification(a.ctx, runtime.NotificationOptions{
		ID:       leftoverNotifyPrefix + r.ID,
		Title:    "“" + r.AppName + "” 已被移除",
		Body:     body,
		Subtitle: "",
	})
}

// ---- bound API ----

func (a *App) watcherInstance() *appWatcher {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.watcher == nil {
		a.watcher = newAppWatcher(a)
	}
	return a.watcher
}

func (a *App) startAppWatchIfEnabled() {
	if !loadSettings().AppWatch || a.ctx == nil {
		return
	}
	a.initNotifications()
	a.watcherInstance().start(a.ctx)
}

// GetAppWatch reports whether the removal watch is on and whether macOS lets
// MoleLab post notifications.
// It never waits on macOS: the permission comes from a cache that a
// background check refreshes, and a change is announced with leftovers:changed.
func (a *App) GetAppWatch() AppWatchState {
	s := AppWatchState{Enabled: loadSettings().AppWatch}
	if a.ctx != nil && a.initNotifications() {
		s.Available = true
		s.Notify = a.cachedNotifyAuth()
	}
	if s.Enabled {
		s.Watching = a.watcherInstance().watching()
	}
	return s
}

// cachedNotifyAuth returns the last known permission and starts a refresh.
// Unknown counts as allowed, so the page does not flash a false warning.
func (a *App) cachedNotifyAuth() bool {
	a.authMu.Lock()
	ok, known := a.authOK, a.authKnown
	a.authMu.Unlock()
	go a.refreshNotifyAuth(nil)
	return ok || !known
}

// refreshNotifyAuth asks macOS for the permission (after request, when set)
// and tells the page if the answer changed. One check runs at a time.
func (a *App) refreshNotifyAuth(request func() (bool, error)) {
	if a.ctx == nil {
		return
	}
	a.authMu.Lock()
	if a.authChecking && request == nil {
		a.authMu.Unlock()
		return
	}
	a.authChecking = true
	a.authMu.Unlock()
	if request != nil {
		_, _ = request()
	}
	ok, err := runtime.CheckNotificationAuthorization(a.ctx)
	a.authMu.Lock()
	a.authChecking = false
	changed := false
	if err == nil {
		changed = !a.authKnown || a.authOK != ok
		a.authKnown, a.authOK = true, ok
	}
	a.authMu.Unlock()
	if changed {
		runtime.EventsEmit(a.ctx, "leftovers:changed")
	}
}

// SetAppWatch turns the removal watch on or off and remembers the choice.
// Turning it on starts watching right away and asks macOS for notification
// permission in the background; the prompt can stay open for minutes.
func (a *App) SetAppWatch(on bool) (AppWatchState, error) {
	if on {
		if err := a.requireRoot(); err != nil {
			return a.GetAppWatch(), err
		}
	}
	if err := updateSettings(func(s *molelabSettings) { s.AppWatch = on }); err != nil {
		return a.GetAppWatch(), err
	}
	w := a.watcherInstance()
	if on {
		w.start(a.ctx)
		if a.ctx != nil && a.initNotifications() {
			ctx := a.ctx
			go a.refreshNotifyAuth(func() (bool, error) {
				return runtime.RequestNotificationAuthorization(ctx)
			})
		}
	} else {
		w.stop()
	}
	return a.GetAppWatch(), nil
}

// OpenNotificationSettings opens System Settings at Notifications.
func (a *App) OpenNotificationSettings() error {
	return exec.Command("/usr/bin/open", "x-apple.systempreferences:com.apple.Notifications-Settings.extension").Run()
}

// pendingLeftovers counts reports not yet handled, for the menu bar panel.
func (a *App) pendingLeftovers() int {
	a.mu.Lock()
	w := a.watcher
	a.mu.Unlock()
	if w == nil {
		return 0
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	n := 0
	for _, r := range w.reports {
		if r.Status == "pending" {
			n++
		}
	}
	return n
}

// LeftoverReports lists the removals found since MoleLab started, newest first.
func (a *App) LeftoverReports() []LeftoverReport {
	w := a.watcherInstance()
	w.mu.Lock()
	defer w.mu.Unlock()
	out := make([]LeftoverReport, 0, len(w.reports))
	for _, r := range w.reports {
		out = append(out, *r)
	}
	return out
}

// DismissLeftovers forgets a report. Nothing on disk changes.
func (a *App) DismissLeftovers(id string) {
	w := a.watcherInstance()
	w.mu.Lock()
	defer w.mu.Unlock()
	for i, r := range w.reports {
		if r.ID == id {
			w.reports = append(w.reports[:i], w.reports[i+1:]...)
			w.saveReportsLocked()
			break
		}
	}
}

func (w *appWatcher) report(id string) *LeftoverReport {
	w.mu.Lock()
	defer w.mu.Unlock()
	for _, r := range w.reports {
		if r.ID == id {
			return r
		}
	}
	return nil
}

// appProcessRunning reports whether a process runs from inside either bundle.
var appProcessRunning = func(bundles ...string) bool {
	out, err := exec.Command("/bin/ps", "-axo", "comm=").Output()
	if err != nil {
		return true // unknown counts as running
	}
	for _, line := range strings.Split(string(out), "\n") {
		line = strings.TrimSpace(line)
		for _, b := range bundles {
			if b != "" && strings.HasPrefix(line, b+"/") {
				return true
			}
		}
	}
	return false
}

// leftoverTargetOK checks that a path is a real item the user owns: under the
// home folder or the user's Darwin cache/temp folders, with no symlink in the
// folders above it.
func leftoverTargetOK(path string) error {
	if !filepath.IsAbs(path) || filepath.Clean(path) != path {
		return errors.New("路径不合法")
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	allowed := []string{home + "/"}
	for _, key := range []string{"DARWIN_USER_CACHE_DIR", "DARWIN_USER_TEMP_DIR"} {
		if out, err := exec.Command("/usr/bin/getconf", key).Output(); err == nil {
			dir := strings.TrimSuffix(strings.TrimSpace(string(out)), "/")
			if dir != "" {
				allowed = append(allowed, dir+"/", "/private"+dir+"/")
			}
		}
	}
	inside := false
	for _, prefix := range allowed {
		if strings.HasPrefix(path, prefix) && len(path) > len(prefix) {
			inside = true
			break
		}
	}
	if !inside {
		return errors.New("不在用户目录内")
	}
	if _, err := os.Lstat(path); err != nil {
		return err
	}
	parent := filepath.Dir(path)
	real, err := filepath.EvalSymlinks(parent)
	if err != nil {
		return err
	}
	if real != parent && real != "/private"+parent {
		return errors.New("上级目录是符号链接")
	}
	return nil
}

// TrashLeftovers moves the picked leftovers of one report to the Trash. In
// safe mode it only totals them.
func (a *App) TrashLeftovers(id string, paths []string) (TrashResult, error) {
	result := TrashResult{Failed: []string{}}
	w := a.watcherInstance()
	r := w.report(id)
	if r == nil {
		return result, errors.New("这条记录已不存在，请刷新")
	}
	if r.Status != "pending" {
		return result, errors.New("这条记录已处理过")
	}
	if len(paths) == 0 {
		return result, errors.New("没有选中任何项")
	}
	offered := map[string]LeftoverItem{}
	for _, it := range r.Items {
		if it.Kind != kindSystem {
			offered[it.Path] = it
		}
	}
	var picked []LeftoverItem
	seen := map[string]bool{}
	for _, p := range paths {
		it, ok := offered[p]
		if !ok {
			return result, errors.New("选中的路径不在清单里")
		}
		if !seen[p] {
			seen[p] = true
			picked = append(picked, it)
		}
	}

	result.DryRun = a.effectiveDryRun(false)
	if result.DryRun {
		for _, it := range picked {
			result.Count++
			result.Bytes += max(it.Size, 0)
		}
		return result, nil
	}

	// The app must still be gone: reinstalled or moved back means its data is live.
	if cur, ok := w.scan(); !ok || sameBundleInstalled(cur, r.BundleID) || w.installedElse(r.BundleID) {
		return result, fmt.Errorf("检测到 %s 仍然安装在这台 Mac 上，残留已保留。", r.AppName)
	}
	if appProcessRunning(r.AppPath, r.TrashPath) {
		return result, fmt.Errorf("%s 仍在运行。请先退出它，再清理残留。", r.AppName)
	}
	// Ask Mole again: only paths it still offers are moved.
	trash := r.TrashPath
	if trash != "" {
		if _, err := os.Stat(trash); err != nil {
			trash = ""
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	fresh, err := w.recheck(ctx, r.BundleID, r.AppName, trash)
	if err != nil {
		return result, errors.New("无法重新核对残留清单，已停止：" + err.Error())
	}
	still := map[string]bool{}
	for _, it := range fresh {
		if it.Kind != kindSystem {
			still[it.Path] = true
		}
	}
	keep := moleWhitelist()

	audit := newTrashAudit("uninstall-leftovers")
	audit.begin()
	for _, it := range picked {
		if !still[it.Path] || whitelisted(it.Path, keep) {
			result.Kept++
			continue
		}
		if err := leftoverTargetOK(it.Path); err != nil {
			if errors.Is(err, fs.ErrNotExist) {
				continue // already gone
			}
			result.Failed = append(result.Failed, it.Path)
			continue
		}
		err := trashFile(it.Path)
		audit.record(it.Path, max(it.Size, 0), err)
		if err != nil {
			result.Failed = append(result.Failed, it.Path)
			continue
		}
		result.Count++
		result.Bytes += max(it.Size, 0)
	}
	audit.end()
	result.LogFailed = audit.err != nil

	w.mu.Lock()
	r.Status = "done"
	res := result
	r.Result = &res
	w.saveReportsLocked()
	w.mu.Unlock()
	return result, nil
}
