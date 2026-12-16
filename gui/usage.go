package main

import (
	"context"
	"encoding/base64"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

// cocoaEpoch is 2001-01-01 in Unix seconds; Core Data stores dates from it.
const cocoaEpoch = 978307200

// AppUsage is what the uninstall list knows about one app's use.
type AppUsage struct {
	// LastUsed is the newest of the sources below, in Unix seconds; 0 means
	// no source has a record.
	LastUsed int64 `json:"lastUsed"`
	// Running is true while the app is open; it counts as in use now.
	Running bool `json:"running"`
	// WeekSeconds is foreground time in the last 7 days from Screen Time.
	WeekSeconds int64 `json:"weekSeconds"`
	// Source names where LastUsed came from: running, screentime, spotlight.
	Source string `json:"source"`
}

// AppsUsageResult carries per-app usage plus whether Screen Time was read.
type AppsUsageResult struct {
	Apps map[string]AppUsage `json:"apps"`
	// ScreenTime is false when the usage database could not be read, which
	// usually means MoleLab lacks Full Disk Access.
	ScreenTime bool `json:"screenTime"`
	// Since is the oldest Screen Time record, in Unix seconds; foreground
	// history only reaches back this far.
	Since int64 `json:"since"`
}

type screenTimeApp struct {
	lastEnd     int64
	weekSeconds int64
}

// AppsUsage reports when each app bundle was last used. It merges three
// read-only sources and keeps the newest: the running apps, the Screen Time
// foreground log (about the last two weeks), and Spotlight's last-opened date
// (older history, but stale for apps that stay open or relaunch themselves).
func (a *App) AppsUsage(paths []string) AppsUsageResult {
	paths = appBundlePaths(paths)
	res := AppsUsageResult{Apps: map[string]AppUsage{}}
	if len(paths) == 0 {
		return res
	}
	now := time.Now().Unix()
	var (
		wg      sync.WaitGroup
		spot    map[string]int64
		st      map[string]screenTimeApp
		since   int64
		stErr   error
		running map[string]bool
		ids     = map[string]string{}
	)
	wg.Add(2)
	go func() { defer wg.Done(); spot = spotlightLastUsed(paths) }()
	go func() { defer wg.Done(); st, since, stErr = readScreenTime(now) }()
	running = runningAppPaths()
	for _, p := range paths {
		ids[p] = appBundleID(p)
	}
	wg.Wait()
	res.ScreenTime = stErr == nil
	res.Since = since
	for _, p := range paths {
		res.Apps[p] = mergeUsage(spot[p], st[strings.ToLower(ids[p])], running[p])
	}
	return res
}

func mergeUsage(spotlight int64, st screenTimeApp, running bool) AppUsage {
	u := AppUsage{WeekSeconds: st.weekSeconds}
	if spotlight > 0 {
		u.LastUsed, u.Source = spotlight, "spotlight"
	}
	if st.lastEnd > u.LastUsed {
		u.LastUsed, u.Source = st.lastEnd, "screentime"
	}
	if running {
		u.Running, u.Source = true, "running"
	}
	return u
}

func knowledgeDBPath() string {
	home, _ := os.UserHomeDir()
	return filepath.Join(home, "Library", "Application Support", "Knowledge", "knowledgeC.db")
}

// readScreenTime reads the /app/usage stream of the Screen Time database
// through the system sqlite3 in read-only mode. It never writes the database.
func readScreenTime(now int64) (map[string]screenTimeApp, int64, error) {
	weekStart := now - 7*86400 - cocoaEpoch
	q := "SELECT '#', CAST(MIN(ZSTARTDATE) AS INTEGER) FROM ZOBJECT WHERE ZSTREAMNAME='/app/usage';" +
		"SELECT ZVALUESTRING, CAST(MAX(ZENDDATE) AS INTEGER)," +
		" CAST(SUM(CASE WHEN ZENDDATE > " + strconv.FormatInt(weekStart, 10) +
		" THEN ZENDDATE - MAX(ZSTARTDATE, " + strconv.FormatInt(weekStart, 10) + ") ELSE 0 END) AS INTEGER)" +
		" FROM ZOBJECT WHERE ZSTREAMNAME='/app/usage' AND ZVALUESTRING IS NOT NULL GROUP BY ZVALUESTRING;"
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	uri := "file:" + knowledgeDBPath() + "?mode=ro"
	out, err := capture(ctx, childEnv(), "/usr/bin/sqlite3", "-readonly", "-separator", "|", uri, q)
	if err != nil {
		return nil, 0, err
	}
	apps, since := parseScreenTime(string(out))
	return apps, since, nil
}

func parseScreenTime(out string) (map[string]screenTimeApp, int64) {
	apps := map[string]screenTimeApp{}
	var since int64
	for _, line := range strings.Split(out, "\n") {
		f := strings.Split(strings.TrimSpace(line), "|")
		if len(f) == 2 && f[0] == "#" {
			if v, err := strconv.ParseInt(f[1], 10, 64); err == nil && v > 0 {
				since = v + cocoaEpoch
			}
			continue
		}
		if len(f) != 3 || f[0] == "" {
			continue
		}
		end, err1 := strconv.ParseInt(f[1], 10, 64)
		week, err2 := strconv.ParseInt(f[2], 10, 64)
		if err1 != nil || end <= 0 {
			continue
		}
		if err2 != nil || week < 0 {
			week = 0
		}
		apps[strings.ToLower(f[0])] = screenTimeApp{lastEnd: end + cocoaEpoch, weekSeconds: week}
	}
	return apps, since
}

type iconEntry struct {
	mtime time.Time
	data  string
}

var (
	iconMu    sync.Mutex
	iconCache = map[string]iconEntry{}
)

// AppIcons returns each bundle's Finder icon as a PNG data URL. Icons are
// cached until the bundle changes on disk.
func (a *App) AppIcons(paths []string) map[string]string {
	out := map[string]string{}
	for _, p := range appBundlePaths(paths) {
		info, err := os.Stat(p)
		if err != nil {
			continue
		}
		iconMu.Lock()
		e, ok := iconCache[p]
		iconMu.Unlock()
		if !ok || !e.mtime.Equal(info.ModTime()) {
			png := appIconPNG(p, 64)
			if len(png) == 0 {
				continue
			}
			e = iconEntry{mtime: info.ModTime(), data: "data:image/png;base64," + base64.StdEncoding.EncodeToString(png)}
			iconMu.Lock()
			iconCache[p] = e
			iconMu.Unlock()
		}
		out[p] = e.data
	}
	return out
}
