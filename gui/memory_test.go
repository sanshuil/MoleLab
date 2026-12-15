package main

import (
	"testing"
	"time"
)

func TestParseVMStatCountsAppWiredAndCompressed(t *testing.T) {
	out := `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                                   100.
Pages wired down:                             30.
Pages purgeable:                              10.
"Translation faults":                    999.
Anonymous pages:                             110.
Pages occupied by compressor:                 20.
`
	if got, want := parseVMStat(out), int64((110-10+30+20)*16384); got != want {
		t.Fatalf("used = %d, want %d", got, want)
	}
	if parseVMStat("garbage") != 0 {
		t.Fatal("unparseable output must read as 0")
	}
}

func TestParseElapsed(t *testing.T) {
	cases := map[string]time.Duration{
		"05:07":      5*time.Minute + 7*time.Second,
		"01:02:03":   time.Hour + 2*time.Minute + 3*time.Second,
		"2-00:00:01": 48*time.Hour + time.Second,
		"not-a-time": 0,
	}
	for in, want := range cases {
		if got := parseElapsed(in); got != want {
			t.Errorf("parseElapsed(%q) = %v, want %v", in, got, want)
		}
	}
}

func TestBuildMemItemsOffersOnlyStrandedDevProcesses(t *testing.T) {
	procs := []ProcInfo{
		{PID: 10, PPID: 500, Name: "node", Path: "/opt/homebrew/bin/node", RSS: 900},                // cwd deleted
		{PID: 11, PPID: 1, Name: "python3.12", Path: "/usr/local/bin/python3.12", RSS: 800},         // orphaned + idle
		{PID: 12, PPID: 1, Name: "node", Path: "/opt/homebrew/bin/node", RSS: 700},                  // launchd job
		{PID: 13, PPID: 1, Name: "node", Path: "/opt/homebrew/bin/node", RSS: 600, CPU: 30},         // busy
		{PID: 14, PPID: 1, Name: "node", Path: "/opt/homebrew/bin/node", RSS: 500},                  // young
		{PID: 15, PPID: 600, Name: "node", Path: "/opt/homebrew/bin/node", RSS: 400},                // has a live parent
		{PID: 16, PPID: 1, Name: "node", Path: "/Applications/X.app/Contents/MacOS/node", RSS: 300}, // part of an app
		{PID: 17, PPID: 1, Name: "ruby", Path: "/usr/bin/ruby", RSS: 250, Protected: "系统进程"},        // protected
		{PID: 18, PPID: 1, Name: "Google Chrome", Path: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", RSS: 5000},
		{PID: 19, PPID: 18, Name: "Google Chrome Helper", Path: "/Applications/Google Chrome.app/Contents/Frameworks/H.app/Contents/MacOS/Google Chrome Helper", RSS: 1000},
		{PID: 20, PPID: 1, Name: "WindowServer", Path: "/System/Library/WindowServer", RSS: 4000, Protected: "系统进程"},
		{PID: 21, PPID: 1, Name: "molelab", Path: "/x/molelab", RSS: 9000, Protected: "MoleLab 自身"},
	}
	probe := memProbe{
		launchd: func() map[int]bool { return map[int]bool{12: true} },
		cwd: func(pid int) string {
			if pid == 10 {
				return "/tmp/gone-project"
			}
			return "/tmp/live"
		},
		elapsed: func(pids []int) map[int]time.Duration {
			age := map[int]time.Duration{}
			for _, pid := range pids {
				age[pid] = 3 * time.Hour
			}
			age[14] = 10 * time.Minute
			return age
		},
		exists: func(path string) bool { return path != "/tmp/gone-project" },
	}
	cleanable, apps, system := buildMemItems(procs, probe)

	if len(cleanable) != 2 || cleanable[0].Procs[0].PID != 10 || cleanable[1].Procs[0].PID != 11 {
		t.Fatalf("cleanable = %+v, want pids 10 and 11 only", cleanable)
	}
	if cleanable[0].Reason != reasonGone || cleanable[1].Reason != reasonIdle {
		t.Fatalf("reasons = %q, %q", cleanable[0].Reason, cleanable[1].Reason)
	}
	if len(apps) == 0 || apps[0].Name != "Google Chrome" || apps[0].Count != 2 || apps[0].RSS != 6000 {
		t.Fatalf("apps[0] = %+v, want Google Chrome grouped", apps)
	}
	if len(system) != 2 || system[0].Name != "WindowServer" {
		t.Fatalf("system = %+v, want WindowServer first and MoleLab left out", system)
	}

	// A failed launchd lookup means nothing can be shown as cleanable.
	probe.launchd = func() map[int]bool { return nil }
	if cleanable, _, _ := buildMemItems(procs, probe); len(cleanable) != 0 {
		t.Fatalf("cleanable with unknown launchd jobs = %+v, want none", cleanable)
	}
}

func TestEndCleanableRefusesInSafeMode(t *testing.T) {
	a := NewApp()
	if n, err := a.endCleanable([]MemProc{{PID: 999999, Name: "node"}}); err != errSafeModeProc || n != 0 {
		t.Fatalf("endCleanable in safe mode = %d, %v", n, err)
	}
}
