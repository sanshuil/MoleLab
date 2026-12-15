package main

import (
	"context"
	"errors"
	"os"
	"sync"
	"time"
)

// forceDryRunEnv pins safe mode on for the whole process. Development and
// test runs set it so no code path can start a real cleanup.
const forceDryRunEnv = "MOLELAB_FORCE_DRY_RUN"

// App is the backend bound to the frontend.
//
// Safety contract:
//   - Everything run through a pipe is read-only or a dry run (see
//     readOnlyArgs in commands.go). `mo clean` without a terminal and without
//     --dry-run cleans for real, so it is never run that way.
//   - A real run happens only inside the embedded terminal, where the person
//     confirms in Mole's own prompts, and only when safe mode is off.
type App struct {
	ctx  context.Context
	root string

	mu       sync.Mutex
	safeMode bool
	forced   bool
	term     *termSession
	termSeq  int

	jobMu sync.Mutex
	jobs  map[string]context.CancelFunc

	watcher     *appWatcher
	notifyOnce  sync.Once
	notifyReady bool
	uninstallAt time.Time

	// Last known notification permission. macOS can take seconds to answer,
	// so the UI reads this cache and a background check refreshes it.
	authMu       sync.Mutex
	authKnown    bool
	authOK       bool
	authChecking bool
}

// NewApp creates the backend with safe mode on.
func NewApp() *App {
	return &App{
		safeMode: true,
		forced:   os.Getenv(forceDryRunEnv) == "1",
		jobs:     map[string]context.CancelFunc{},
	}
}

func (a *App) startup(ctx context.Context) {
	a.ctx = ctx
	if root, err := findRoot(); err == nil {
		a.root = root
	}
	a.startMenuBar()
	a.startAppWatchIfEnabled()
}

func (a *App) shutdown(context.Context) {
	a.stopTerminal()
	a.cancelAllJobs()
	a.mu.Lock()
	w := a.watcher
	a.mu.Unlock()
	if w != nil {
		w.stop()
	}
}

// uninstallRecently reports whether a real `mo uninstall` runs in MoleLab's
// terminal or ended in the last five minutes.
func (a *App) uninstallRecently() bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.term != nil && a.term.uninstall {
		select {
		case <-a.term.done:
		default:
			return true
		}
	}
	return !a.uninstallAt.IsZero() && time.Since(a.uninstallAt) < 5*time.Minute
}

// Config is what the frontend needs to know about this session.
type Config struct {
	Root     string `json:"root"`
	Home     string `json:"home"`
	SafeMode bool   `json:"safeMode"`
	Forced   bool   `json:"forced"`
	Error    string `json:"error"`
}

// GetConfig reports the Mole checkout in use and the safe-mode state.
func (a *App) GetConfig() Config {
	a.mu.Lock()
	defer a.mu.Unlock()
	cfg := Config{Root: a.root, SafeMode: a.safeMode || a.forced, Forced: a.forced}
	cfg.Home, _ = os.UserHomeDir()
	if a.root == "" {
		cfg.Error = "找不到 Mole 源码目录（mole 脚本）。请设置环境变量 MOLELAB_ROOT。"
	}
	return cfg
}

// SetSafeMode turns preview-only mode on or off. It starts on at every launch
// and cannot be turned off when MOLELAB_FORCE_DRY_RUN=1.
func (a *App) SetSafeMode(on bool) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	if !on && a.forced {
		return errors.New("安全模式已被 " + forceDryRunEnv + "=1 锁定，无法关闭")
	}
	a.safeMode = on
	return nil
}

// effectiveDryRun is the single place that decides whether a terminal run is a
// preview: safe mode always wins over what the caller asked for.
func (a *App) effectiveDryRun(requested bool) bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	return requested || a.safeMode || a.forced
}
