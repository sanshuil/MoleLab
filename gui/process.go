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

var errSafeModeProc = errors.New("安全模式开启中，不能结束进程")

var systemPathPrefixes = []string{"/System/", "/usr/libexec/", "/usr/sbin/", "/sbin/", "/Library/Apple/"}

// protectedReason says why a process must not be ended from the app. System
// apps under /System/Applications are ordinary apps and stay allowed.
func protectedReason(p ProcInfo, selfUID int, ownChain map[int]bool) string {
	switch {
	case p.PID <= 1:
		return "系统进程"
	case ownChain[p.PID]:
		return "MoleLab 自身"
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
	selfUID := os.Getuid()
	for i := range procs {
		procs[i].Protected = protectedReason(procs[i], selfUID, ownChain)
	}
	return procs, nil
}

// ListProcesses returns the running processes. Read-only.
func (a *App) ListProcesses() ([]ProcInfo, error) {
	return listProcesses()
}

// QuitProcess asks one of the user's own processes to quit (SIGTERM), or kills
// it when force is set. It refuses in safe mode, refuses protected processes,
// and checks that the PID still belongs to the process the person picked.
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
		sig := syscall.SIGTERM
		if force {
			sig = syscall.SIGKILL
		}
		return syscall.Kill(pid, sig)
	}
	return fmt.Errorf("进程 %d 已经退出", pid)
}
