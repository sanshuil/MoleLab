package main

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
)

// ProcInfo is one running process.
type ProcInfo struct {
	PID       int     `json:"pid"`
	PPID      int     `json:"ppid"`
	UID       int     `json:"uid"`
	RSS       int64   `json:"rss"` // bytes
	CPU       float64 `json:"cpu"`
	Name      string  `json:"name"`
	Path      string  `json:"path"`
	Protected string  `json:"protected"` // reason it cannot be ended; empty when it can
}

const (
	reasonSelf    = "MoleLab 自身"
	reasonOwnTask = "MoleLab 正在运行的任务"
)

var errSafeModeProc = errors.New("安全模式开启中，不能结束进程")

var systemPathPrefixes = []string{"/System/", "/usr/libexec/", "/usr/sbin/", "/sbin/", "/Library/Apple/"}

// protectedReason says why a process must not be ended from the app. System
// apps under /System/Applications are ordinary apps and stay allowed.
func protectedReason(p ProcInfo, selfUID int, ownChain map[int]bool) string {
	switch {
	case p.PID <= 1:
		return "系统进程"
	case ownChain[p.PID]:
		return reasonSelf
	case p.UID != selfUID:
		return "系统或其他用户的进程"
	}
	if strings.HasPrefix(p.Path, "/System/Applications/") {
		return ""
	}
	for _, prefix := range systemPathPrefixes {
		if strings.HasPrefix(p.Path, prefix) {
			return "系统进程"
		}
	}
	return ""
}

func parsePS(out string) []ProcInfo {
	var procs []ProcInfo
	for _, line := range strings.Split(out, "\n") {
		fields := strings.Fields(line)
		if len(fields) < 6 {
			continue
		}
		pid, err1 := strconv.Atoi(fields[0])
		ppid, err2 := strconv.Atoi(fields[1])
		uid, err3 := strconv.Atoi(fields[2])
		rssKB, err4 := strconv.ParseInt(fields[3], 10, 64)
		cpu, err5 := strconv.ParseFloat(fields[4], 64)
		if err1 != nil || err2 != nil || err3 != nil || err4 != nil || err5 != nil {
			continue
		}
		// comm is the last column and may contain spaces.
		rest := line
		for i := 0; i < 5; i++ {
			rest = strings.TrimLeft(rest, " ")
			rest = rest[strings.IndexByte(rest, ' ')+1:]
		}
		path := strings.TrimSpace(rest)
		procs = append(procs, ProcInfo{
			PID: pid, PPID: ppid, UID: uid, RSS: rssKB * 1024, CPU: cpu,
			Name: filepath.Base(path), Path: path,
		})
	}
	return procs
}

func listProcesses() ([]ProcInfo, error) {
	out, err := exec.Command("/bin/ps", "-axo", "pid=,ppid=,uid=,rss=,pcpu=,comm=").Output()
	if err != nil {
		return nil, err
	}
	procs := parsePS(string(out))
	parent := map[int]int{}
	for _, p := range procs {
		parent[p.PID] = p.PPID
	}
	ownChain := map[int]bool{}
	for pid := os.Getpid(); pid > 1 && !ownChain[pid]; pid = parent[pid] {
		ownChain[pid] = true
	}
	// Tasks MoleLab started (a running mo session) end with their panel, not
	// from a process list.
	children := map[int][]int{}
	for _, p := range procs {
		children[p.PPID] = append(children[p.PPID], p.PID)
	}
	ownTasks := map[int]bool{}
	for queue := children[os.Getpid()]; len(queue) > 0; queue = queue[1:] {
		if pid := queue[0]; !ownTasks[pid] {
			ownTasks[pid] = true
			queue = append(queue, children[pid]...)
		}
	}
	selfUID := os.Getuid()
	for i := range procs {
		procs[i].Protected = protectedReason(procs[i], selfUID, ownChain)
		if procs[i].Protected == "" && ownTasks[procs[i].PID] {
			procs[i].Protected = reasonOwnTask
		}
	}
	return procs, nil
}

// ListProcesses returns the running processes. Read-only.
func (a *App) ListProcesses() ([]ProcInfo, error) {
	return listProcesses()
}

// gracefulQuit asks a GUI app to quit like the Dock does. It reports false
// when the pid is not a GUI app, and the caller falls back to SIGTERM.
var gracefulQuit func(pid int) bool

// sendSignal is syscall.Kill; tests replace it.
var sendSignal = syscall.Kill

// endProcess asks one process to quit, or kills it when force is set.
func endProcess(pid int, force bool) error {
	if force {
		return sendSignal(pid, syscall.SIGKILL)
	}
	if gracefulQuit != nil && gracefulQuit(pid) {
		return nil
	}
	return sendSignal(pid, syscall.SIGTERM)
}

// appKey names the app a process belongs to: the outermost-matched bundle
// name in its path ("/Applications/Foo.app/.../Foo Helper" is "Foo"), or the
// process name for processes outside an app bundle.
func appKey(p ProcInfo) string {
	if m := appBundle.FindStringSubmatch(p.Path); m != nil {
		return m[1]
	}
	return p.Name
}

// QuitProcess asks one of the user's own processes to quit (GUI apps through
// AppKit, others SIGTERM), or kills it when force is set. It refuses in safe
// mode, refuses protected processes, and checks that the PID still belongs to
// the process the person picked.
func (a *App) QuitProcess(pid int, name string, force bool) error {
	if a.effectiveDryRun(false) {
		return errSafeModeProc
	}
	procs, err := listProcesses()
	if err != nil {
		return err
	}
	for _, p := range procs {
		if p.PID != pid {
			continue
		}
		if p.Name != name {
			return fmt.Errorf("进程 %d 已经不是 %s 了，请刷新后重试", pid, name)
		}
		if p.Protected != "" {
			return fmt.Errorf("不能结束 %s：%s", name, p.Protected)
		}
		return endProcess(pid, force)
	}
	return fmt.Errorf("进程 %d 已经退出", pid)
}

// appQuitTargets picks what to signal to end one app: every unprotected
// process of it when forcing, otherwise only its top processes (those whose
// parent is not part of the same app), whose helpers then exit with them.
// Protected processes never appear, so a name shared with a system process
// cannot reach it.
func appQuitTargets(procs []ProcInfo, app string, force bool) []ProcInfo {
	in := map[int]bool{}
	var group []ProcInfo
	for _, p := range procs {
		if p.Protected == "" && appKey(p) == app {
			group = append(group, p)
			in[p.PID] = true
		}
	}
	if force {
		return group
	}
	var roots []ProcInfo
	for _, p := range group {
		if !in[p.PPID] {
			roots = append(roots, p)
		}
	}
	return roots
}

// QuitApp ends every process of one app as grouped on the process page and in
// the menu bar panel. It returns how many processes it signalled.
func (a *App) QuitApp(app string, force bool) (int, error) {
	if a.effectiveDryRun(false) {
		return 0, errSafeModeProc
	}
	if strings.TrimSpace(app) == "" {
		return 0, errors.New("没有指定应用")
	}
	procs, err := listProcesses()
	if err != nil {
		return 0, err
	}
	targets := appQuitTargets(procs, app, force)
	if len(targets) == 0 {
		return 0, fmt.Errorf("%s 没有可以结束的进程（可能已经退出，或属于系统）", app)
	}
	n := 0
	var firstErr error
	for _, p := range targets {
		if err := endProcess(p.PID, force); err != nil {
			if firstErr == nil && !errors.Is(err, syscall.ESRCH) {
				firstErr = err
			}
			continue
		}
		n++
	}
	return n, firstErr
}
