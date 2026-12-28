//go:build !windows

package main

import (
	"encoding/base64"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/creack/pty"
	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// termSession is one `mole` run inside a pseudo-terminal. Mole sees a real
// terminal, so its own confirmation prompts, sudo gate and Ctrl-C handling all
// apply; this app types nothing on the person's behalf.
type termSession struct {
	id   int
	cmd  *exec.Cmd
	file *os.File
	done chan struct{}
	// uninstall marks a real `mo uninstall` run; the removal watch stays quiet
	// about apps Mole itself just removed.
	uninstall bool
}

// TermInfo describes a started run.
type TermInfo struct {
	ID      int    `json:"id"`
	Command string `json:"command"`
	DryRun  bool   `json:"dryRun"`
}

// termDry is the effective dry-run for a terminal task. Safe mode and an
// explicit request turn cleanup tasks into previews; `mo update` has no
// preview mode and never deletes user files, so it always runs for real.
func (a *App) termDry(kind string, dryRun bool) bool {
	if kind == kindUpdate {
		return false
	}
	return a.effectiveDryRun(dryRun)
}

// TermStart runs one fixed Mole task in the embedded terminal. kind is clean,
// uninstall, optimize, purge or update; arg is the app name for uninstall. The
// run is a preview whenever dryRun is set or safe mode is on — except update,
// which has no preview and does not touch user files.
func (a *App) TermStart(kind, arg string, dryRun bool, cols, rows int) (TermInfo, error) {
	var info TermInfo
	if err := a.requireRoot(); err != nil {
		return info, err
	}
	if kind == kindUpdate && a.moleSource() == "checkout" {
		return info, errors.New("开发目录里的 Mole 请用 ./gui/sync-upstream.sh 或 git 更新")
	}
	dry := a.termDry(kind, dryRun)
	args, err := terminalArgs(kind, arg, dry)
	if err != nil {
		return info, err
	}
	if dry && !isDryRunArgs(args) {
		return info, errors.New("internal: preview run without --dry-run")
	}

	a.mu.Lock()
	defer a.mu.Unlock()
	if a.term != nil {
		select {
		case <-a.term.done:
		default:
			return info, errors.New("已有任务在运行，请先等待或停止它")
		}
	}

	cmd := exec.Command(filepath.Join(a.root, "mole"), args...)
	extra := []string{"TERM=xterm-256color", "COLORTERM=truecolor"}
	if dry {
		extra = append(extra, "MOLE_DRY_RUN=1")
	}
	cmd.Env = childEnv(extra...)
	if home, err := os.UserHomeDir(); err == nil {
		cmd.Dir = home
	}
	if cols < 20 {
		cols = 100
	}
	if rows < 5 {
		rows = 30
	}
	file, err := pty.StartWithSize(cmd, &pty.Winsize{Cols: uint16(cols), Rows: uint16(rows)})
	if err != nil {
		return info, err
	}
	a.termSeq++
	session := &termSession{id: a.termSeq, cmd: cmd, file: file, done: make(chan struct{}),
		uninstall: kind == kindUninstall && !dry}
	if session.uninstall {
		a.uninstallAt = time.Now()
	}
	a.term = session
	go a.pumpTerminal(session)

	info = TermInfo{ID: session.id, Command: "mo " + strings.Join(args, " "), DryRun: dry}
	return info, nil
}

func (a *App) pumpTerminal(s *termSession) {
	buf := make([]byte, 16*1024)
	for {
		n, err := s.file.Read(buf)
		if n > 0 && a.ctx != nil {
			runtime.EventsEmit(a.ctx, "term:data", map[string]any{
				"id":   s.id,
				"data": base64.StdEncoding.EncodeToString(buf[:n]),
			})
		}
		if err != nil {
			break
		}
	}
	code := 0
	if err := s.cmd.Wait(); err != nil {
		code = -1
		var exitErr *exec.ExitError
		if errors.As(err, &exitErr) {
			code = exitErr.ExitCode()
		}
	}
	_ = s.file.Close()
	if s.uninstall {
		a.mu.Lock()
		a.uninstallAt = time.Now()
		a.mu.Unlock()
		defer a.emitAppsChanged() // after term:exit, so the panel has closed its run
	}
	close(s.done)
	if a.ctx != nil {
		runtime.EventsEmit(a.ctx, "term:exit", map[string]any{"id": s.id, "code": code})
	}
}

func (a *App) session(id int) *termSession {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.term == nil || a.term.id != id {
		return nil
	}
	select {
	case <-a.term.done:
		return nil
	default:
		return a.term
	}
}

// TermWrite sends the person's keystrokes to the running task.
func (a *App) TermWrite(id int, data string) {
	if s := a.session(id); s != nil {
		_, _ = s.file.WriteString(data)
	}
}

// TermResize follows the terminal panel's size.
func (a *App) TermResize(id, cols, rows int) {
	if s := a.session(id); s != nil && cols > 0 && rows > 0 {
		_ = pty.Setsize(s.file, &pty.Winsize{Cols: uint16(cols), Rows: uint16(rows)})
	}
}

// TermStop interrupts the running task the way Ctrl-C would, so Mole runs its
// own cancellation path, then ends the process group if it does not exit.
func (a *App) TermStop(id int) {
	s := a.session(id)
	if s == nil {
		return
	}
	interruptSession(s)
}

func interruptSession(s *termSession) {
	_, _ = s.file.Write([]byte{0x03})
	go func() {
		select {
		case <-s.done:
			return
		case <-time.After(5 * time.Second):
		}
		if s.cmd.Process != nil {
			// pty.Start makes the child a session leader, so its pid names
			// the process group this app started and nothing else.
			_ = syscall.Kill(-s.cmd.Process.Pid, syscall.SIGTERM)
		}
	}()
}

func (a *App) stopTerminal() {
	a.mu.Lock()
	s := a.term
	a.mu.Unlock()
	if s == nil {
		return
	}
	select {
	case <-s.done:
	default:
		interruptSession(s)
	}
}
