package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

// MemProc identifies one process the menu bar panel may ask to end.
type MemProc struct {
	PID  int    `json:"pid"`
	Name string `json:"name"`
}

// MemItem is one row of the menu bar panel.
type MemItem struct {
	Name   string    `json:"name"`
	Reason string    `json:"reason"`
	RSS    int64     `json:"rss"`
	CPU    float64   `json:"cpu"`
	Count  int       `json:"count"`
	Procs  []MemProc `json:"procs"`
}

// MemSnapshot is everything the menu bar panel shows.
type MemSnapshot struct {
	Total     int64     `json:"total"`
	Used      int64     `json:"used"`
	SafeMode  bool      `json:"safeMode"`
	Forced    bool      `json:"forced"`
	Cleanable []MemItem `json:"cleanable"`
	Apps      []MemItem `json:"apps"`
	AppsCPU   []MemItem `json:"appsCpu"`
	Leftovers int       `json:"leftovers"` // pending removal reports
	System    []MemItem `json:"system"`
	Ended     int       `json:"ended"`
	Error     string    `json:"error"`
}

var (
	vmPageSize = regexp.MustCompile(`page size of (\d+) bytes`)
	vmLine     = regexp.MustCompile(`(?m)^"?([A-Za-z -]+)"?:\s+(\d+)\.`)
	appBundle  = regexp.MustCompile(`/([^/]+)\.app/`)
)

// parseVMStat returns memory in use the way Activity Monitor counts it:
// app memory (anonymous minus purgeable) + wired + compressed.
func parseVMStat(out string) int64 {
	m := vmPageSize.FindStringSubmatch(out)
	if m == nil {
		return 0
	}
	page, _ := strconv.ParseInt(m[1], 10, 64)
	v := map[string]int64{}
	for _, l := range vmLine.FindAllStringSubmatch(out, -1) {
		n, _ := strconv.ParseInt(l[2], 10, 64)
		v[l[1]] = n
	}
	used := v["Anonymous pages"] - v["Pages purgeable"] + v["Pages wired down"] + v["Pages occupied by compressor"]
	if used < 0 {
		return 0
	}
	return used * page
}

// memoryUsage reads total and used memory. Read-only.
func memoryUsage() (total, used int64) {
	if out, err := exec.Command("/usr/sbin/sysctl", "-n", "hw.memsize").Output(); err == nil {
		total, _ = strconv.ParseInt(strings.TrimSpace(string(out)), 10, 64)
	}
	if out, err := exec.Command("/usr/bin/vm_stat").Output(); err == nil {
		used = parseVMStat(string(out))
	}
	return total, used
}

// memProbe holds the read-only lookups the classifier needs, so tests can fake them.
type memProbe struct {
	launchd func() map[int]bool                    // PIDs launchd manages as jobs
	cwd     func(pid int) string                   // working directory, "" when unknown
	elapsed func(pids []int) map[int]time.Duration // time since start
	exists  func(path string) bool
}

func isDevRuntime(p ProcInfo) bool {
	if strings.Contains(p.Path, ".app/") {
		return false
	}
	name := strings.ToLower(p.Name)
	switch name {
	case "node", "bun", "deno", "ruby", "php":
		return true
	}
	return strings.HasPrefix(name, "python")
}

const (
	idleAfter   = time.Hour
	idleCPU     = 0.5
	maxProbed   = 40
	maxAppRows  = 5
	maxSysRows  = 3
	reasonGone  = "原工作目录已删除"
	reasonIdle  = "已脱离终端，运行超过 1 小时且空闲"
	reasonNoEnd = "结束会影响系统，不能清理"
)

// buildMemItems sorts processes into the three panel sections.
//
// "Cleanable" is deliberately narrow: a script runtime (node, python, …) that
// is not part of an app, is not a launchd job, and either had its working
// directory deleted or was orphaned from its terminal and has sat idle for
// over an hour. Anything unknown stays out of the list.
func buildMemItems(procs []ProcInfo, pr memProbe) (cleanable, apps, system []MemItem) {
	var cand []ProcInfo
	for _, p := range procs {
		if p.Protected == "" && isDevRuntime(p) {
			cand = append(cand, p)
		}
	}
	sort.Slice(cand, func(i, j int) bool { return cand[i].RSS > cand[j].RSS })
	if len(cand) > maxProbed {
		cand = cand[:maxProbed]
	}
	picked := map[int]bool{}
	if len(cand) > 0 {
		jobs := pr.launchd()
		pids := make([]int, len(cand))
		for i, p := range cand {
			pids[i] = p.PID
		}
		age := pr.elapsed(pids)
		for _, p := range cand {
			// A nil job list means the launchd lookup failed: treat every
			// candidate as possibly managed and offer none.
			if jobs == nil || jobs[p.PID] {
				continue
			}
			dir := pr.cwd(p.PID)
			reason := ""
			switch {
			case dir != "" && dir != "/" && !pr.exists(dir):
				reason = reasonGone
			case p.PPID == 1 && age[p.PID] >= idleAfter && p.CPU < idleCPU:
				reason = reasonIdle
			default:
				continue
			}
			name := p.Name
			if dir != "" && dir != "/" {
				name += " · " + filepath.Base(dir)
			}
			picked[p.PID] = true
			cleanable = append(cleanable, MemItem{
				Name: name, Reason: reason, RSS: p.RSS, CPU: p.CPU, Count: 1,
				Procs: []MemProc{{PID: p.PID, Name: p.Name}},
			})
		}
	}

	for _, p := range procs {
		if !picked[p.PID] && p.Protected != "" && p.Protected != reasonSelf && p.Protected != reasonOwnTask {
			system = append(system, MemItem{Name: p.Name, Reason: reasonNoEnd, RSS: p.RSS, CPU: p.CPU, Count: 1})
		}
	}
	apps = groupApps(procs, picked)
	sort.Slice(apps, func(i, j int) bool { return apps[i].RSS > apps[j].RSS })
	sort.Slice(system, func(i, j int) bool { return system[i].RSS > system[j].RSS })
	if len(apps) > maxAppRows {
		apps = apps[:maxAppRows]
	}
	if len(system) > maxSysRows {
		system = system[:maxSysRows]
	}
	return cleanable, apps, system
}

// parseLaunchdList reads the PID column of `launchctl list`.
func parseLaunchdList(out string) map[int]bool {
	jobs := map[int]bool{}
	for _, line := range strings.Split(out, "\n") {
		if f := strings.Fields(line); len(f) >= 3 {
			if pid, err := strconv.Atoi(f[0]); err == nil {
				jobs[pid] = true
			}
		}
	}
	return jobs
}

// parseElapsed reads ps "etime" values: [[dd-]hh:]mm:ss.
func parseElapsed(s string) time.Duration {
	days := 0
	if i := strings.IndexByte(s, '-'); i >= 0 {
		days, _ = strconv.Atoi(s[:i])
		s = s[i+1:]
	}
	total := 0
	for _, part := range strings.Split(s, ":") {
		n, err := strconv.Atoi(part)
		if err != nil {
			return 0
		}
		total = total*60 + n
	}
	return time.Duration(days)*24*time.Hour + time.Duration(total)*time.Second
}

// systemProbe is the real, read-only implementation of memProbe.
func systemProbe() memProbe {
	return memProbe{
		launchd: func() map[int]bool {
			out, err := exec.Command("/bin/launchctl", "list").Output()
			if err != nil {
				return nil
			}
			return parseLaunchdList(string(out))
		},
		cwd: func(pid int) string {
			out, _ := exec.Command("/usr/sbin/lsof", "-a", "-p", strconv.Itoa(pid), "-d", "cwd", "-Fn").Output()
			for _, line := range strings.Split(string(out), "\n") {
				if strings.HasPrefix(line, "n/") {
					return line[1:]
				}
			}
			return ""
		},
		elapsed: func(pids []int) map[int]time.Duration {
			ids := make([]string, len(pids))
			for i, pid := range pids {
				ids[i] = strconv.Itoa(pid)
			}
			out, _ := exec.Command("/bin/ps", "-o", "pid=,etime=", "-p", strings.Join(ids, ",")).Output()
			age := map[int]time.Duration{}
			for _, line := range strings.Split(string(out), "\n") {
				if f := strings.Fields(line); len(f) == 2 {
					if pid, err := strconv.Atoi(f[0]); err == nil {
						age[pid] = parseElapsed(f[1])
					}
				}
			}
			return age
		},
		exists: func(path string) bool {
			_, err := os.Stat(path)
			return !os.IsNotExist(err)
		},
	}
}

// memSnapshot gathers what the menu bar panel shows. Read-only.
// groupApps sums the unprotected processes per app, skipping the ones listed
// as cleanable. Names match QuitApp's grouping, so a row can be ended by name.
func groupApps(procs []ProcInfo, skip map[int]bool) []MemItem {
	byApp := map[string]*MemItem{}
	for _, p := range procs {
		if skip[p.PID] || p.Protected != "" {
			continue
		}
		name := appKey(p)
		it := byApp[name]
		if it == nil {
			it = &MemItem{Name: name}
			byApp[name] = it
		}
		it.RSS += p.RSS
		it.CPU += p.CPU
		it.Count++
	}
	out := make([]MemItem, 0, len(byApp))
	for _, it := range byApp {
		out = append(out, *it)
	}
	return out
}

func (a *App) memSnapshot() MemSnapshot {
	s := MemSnapshot{Forced: a.forced, SafeMode: a.effectiveDryRun(false)}
	s.Total, s.Used = memoryUsage()
	procs, err := listProcesses()
	if err != nil {
		s.Error = err.Error()
		return s
	}
	s.Cleanable, s.Apps, s.System = buildMemItems(procs, systemProbe())
	skip := map[int]bool{}
	for _, it := range s.Cleanable {
		for _, p := range it.Procs {
			skip[p.PID] = true
		}
	}
	s.AppsCPU = groupApps(procs, skip)
	sort.Slice(s.AppsCPU, func(i, j int) bool { return s.AppsCPU[i].CPU > s.AppsCPU[j].CPU })
	if len(s.AppsCPU) > maxAppRows {
		s.AppsCPU = s.AppsCPU[:maxAppRows]
	}
	s.Leftovers = a.pendingLeftovers()
	return s
}

// endCleanable ends the picked processes, but only ones the classifier still
// lists as cleanable right now. It returns how many were asked to quit.
func (a *App) endCleanable(picks []MemProc) (int, error) {
	if a.effectiveDryRun(false) {
		return 0, errSafeModeProc
	}
	procs, err := listProcesses()
	if err != nil {
		return 0, err
	}
	cleanable, _, _ := buildMemItems(procs, systemProbe())
	allowed := map[MemProc]bool{}
	for _, it := range cleanable {
		for _, p := range it.Procs {
			allowed[p] = true
		}
	}
	ended := 0
	var firstErr error
	for _, p := range picks {
		if !allowed[p] {
			continue
		}
		if err := a.QuitProcess(p.PID, p.Name, false); err != nil {
			if firstErr == nil {
				firstErr = err
			}
			continue
		}
		ended++
	}
	return ended, firstErr
}
