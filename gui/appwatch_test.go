package main

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// All tests here work in t.TempDir(); nothing outside it is read for writing.

func makeApp(t *testing.T, dir, name string) string {
	t.Helper()
	app := filepath.Join(dir, name+".app")
	if err := os.MkdirAll(filepath.Join(app, "Contents"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(app, "Contents", "Info.plist"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	return app
}

type fakeClock struct{ t time.Time }

func (c *fakeClock) now() time.Time { return c.t }

func testWatcher(t *testing.T, roots []string, ids map[string]string) (*appWatcher, *fakeClock, *[]*LeftoverReport, *int) {
	t.Helper()
	t.Setenv("HOME", t.TempDir()) // snapshots go to the temp home
	clock := &fakeClock{t: time.Date(2026, 12, 15, 10, 0, 0, 0, time.Local)}
	var notified []*LeftoverReport
	probes := 0
	w := &appWatcher{
		roots:    roots,
		interval: time.Second,
		grace:    20 * time.Second,
		plists:   map[string]plistCacheEntry{},
		pending:  map[string]pendingRemoval{},
		now:      clock.now,
		bundleID: func(p string) string { return ids[filepath.Base(p)] },
		installedElse: func(string) bool {
			return false
		},
		recentlyByMole: func(string) bool { return false },
		trashCopy:      func(appEntry) string { return "" },
		probe: func(_ context.Context, id, name, _ string) ([]LeftoverItem, error) {
			probes++
			return []LeftoverItem{
				{Path: "/Users/x/Library/Caches/" + id, Kind: kindCache, Selected: true, Size: 100},
				{Path: "/Users/x/Library/Application Support/" + name, Kind: kindPersonal, Size: 50},
			}, nil
		},
		notify: func(r *LeftoverReport) { notified = append(notified, r) },
	}
	return w, clock, &notified, &probes
}

func TestAppWatchReportsRemovalAfterGrace(t *testing.T) {
	root := t.TempDir()
	app := makeApp(t, root, "Foo")
	makeApp(t, root, "Bar")
	w, clock, notified, _ := testWatcher(t, []string{root}, map[string]string{"Foo.app": "com.example.foo", "Bar.app": "com.example.bar"})
	ctx := context.Background()

	w.step(ctx) // baseline
	if len(w.known) != 2 {
		t.Fatalf("baseline = %d apps, want 2", len(w.known))
	}
	if err := os.RemoveAll(app); err != nil { // our own temp fixture
		t.Fatal(err)
	}
	w.step(ctx)
	if len(*notified) != 0 {
		t.Fatal("reported before the grace period")
	}
	clock.t = clock.t.Add(25 * time.Second)
	w.step(ctx)
	if len(*notified) != 1 {
		t.Fatalf("notified %d times, want 1", len(*notified))
	}
	r := (*notified)[0]
	if r.AppName != "Foo" || r.BundleID != "com.example.foo" || r.Total != 100 || r.Status != "pending" {
		t.Fatalf("report = %+v", r)
	}
	clock.t = clock.t.Add(time.Minute)
	w.step(ctx)
	if len(*notified) != 1 {
		t.Fatal("the same removal was reported twice")
	}
}

// A report must outlive a restart: the notification can be clicked after
// MoleLab quit and came back, and the list it names has to still open.
func TestLeftoverReportsSurviveRestart(t *testing.T) {
	root := t.TempDir()
	app := makeApp(t, root, "Foo")
	w, clock, notified, _ := testWatcher(t, []string{root}, map[string]string{"Foo.app": "com.example.foo"})
	ctx := context.Background()
	w.step(ctx)
	os.RemoveAll(app) // our own temp fixture
	w.step(ctx)
	clock.t = clock.t.Add(25 * time.Second)
	w.step(ctx)
	if len(*notified) != 1 {
		t.Fatalf("notified %d times, want 1", len(*notified))
	}
	id := (*notified)[0].ID

	loaded := loadReports()
	if len(loaded) != 1 || loaded[0].ID != id || loaded[0].Status != "pending" || len(loaded[0].Items) != 2 {
		t.Fatalf("reloaded = %+v", loaded)
	}

	// A dismissed report stays gone after the next restart.
	a := &App{}
	a.watcher = &appWatcher{reports: loaded}
	a.DismissLeftovers(id)
	if got := loadReports(); len(got) != 0 {
		t.Fatalf("after dismiss reloaded %d reports, want 0", len(got))
	}
}

func TestLoadReportsDropsMalformedEntries(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	path, err := reportsPath()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	data := `[null,{"id":"","bundleId":"com.example.a"},{"id":"x1","bundleId":"bad id;rm"},{"id":"ok","bundleId":"com.example.ok","status":"pending"}]`
	if err := os.WriteFile(path, []byte(data), 0o600); err != nil {
		t.Fatal(err)
	}
	got := loadReports()
	if len(got) != 1 || got[0].ID != "ok" {
		t.Fatalf("loaded = %+v", got)
	}
}

func TestAppWatchStaysQuietForUpdatesMovesAndMoleUninstalls(t *testing.T) {
	ctx := context.Background()

	t.Run("replaced by a new copy at another path", func(t *testing.T) {
		root := t.TempDir()
		app := makeApp(t, root, "Foo")
		w, clock, notified, probes := testWatcher(t, []string{root}, map[string]string{"Foo.app": "com.example.foo", "Foo 2.app": "com.example.foo"})
		w.step(ctx)
		os.RemoveAll(app) // our own temp fixture
		makeApp(t, root, "Foo 2")
		w.step(ctx)
		clock.t = clock.t.Add(25 * time.Second)
		w.step(ctx)
		if len(*notified) != 0 || *probes != 0 {
			t.Fatalf("notified=%d probes=%d, want none", len(*notified), *probes)
		}
	})

	t.Run("back at the same path within the grace period", func(t *testing.T) {
		root := t.TempDir()
		app := makeApp(t, root, "Foo")
		w, clock, notified, _ := testWatcher(t, []string{root}, map[string]string{"Foo.app": "com.example.foo"})
		w.step(ctx)
		os.RemoveAll(app) // our own temp fixture
		w.step(ctx)
		makeApp(t, root, "Foo")
		clock.t = clock.t.Add(25 * time.Second)
		w.step(ctx)
		if len(*notified) != 0 {
			t.Fatal("an app that came back was reported")
		}
	})

	for name, tweak := range map[string]func(w *appWatcher){
		"installed elsewhere":     func(w *appWatcher) { w.installedElse = func(string) bool { return true } },
		"removed by mo uninstall": func(w *appWatcher) { w.recentlyByMole = func(string) bool { return true } },
		"only system-level leftovers": func(w *appWatcher) {
			w.probe = func(context.Context, string, string, string) ([]LeftoverItem, error) {
				return []LeftoverItem{{Path: "/Library/Foo", Kind: kindSystem}}, nil
			}
		},
		"nothing left": func(w *appWatcher) {
			w.probe = func(context.Context, string, string, string) ([]LeftoverItem, error) { return nil, nil }
		},
	} {
		t.Run(name, func(t *testing.T) {
			root := t.TempDir()
			app := makeApp(t, root, "Foo")
			w, clock, notified, _ := testWatcher(t, []string{root}, map[string]string{"Foo.app": "com.example.foo"})
			tweak(w)
			w.step(ctx)
			os.RemoveAll(app) // our own temp fixture
			w.step(ctx)
			clock.t = clock.t.Add(25 * time.Second)
			w.step(ctx)
			if len(*notified) != 0 {
				t.Fatal("reported")
			}
		})
	}
}

func TestAppWatchUnreadableRootIsNotARemoval(t *testing.T) {
	root := t.TempDir()
	makeApp(t, root, "Foo")
	w, clock, notified, _ := testWatcher(t, []string{root}, map[string]string{"Foo.app": "com.example.foo"})
	ctx := context.Background()
	w.step(ctx)
	if err := os.Chmod(root, 0o000); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.Chmod(root, 0o755) })
	w.step(ctx)
	clock.t = clock.t.Add(25 * time.Second)
	w.step(ctx)
	if len(*notified) != 0 || len(w.pending) != 0 {
		t.Fatal("an unreadable folder was read as every app removed")
	}
}

func TestAppWatchScanSkipsSymlinksAndReadsOneLevelDown(t *testing.T) {
	root := t.TempDir()
	makeApp(t, root, "Top")
	makeApp(t, filepath.Join(root, "Utilities"), "Nested")
	makeApp(t, filepath.Join(root, "Vendor", "Deeper"), "TooDeep")
	other := t.TempDir()
	target := makeApp(t, other, "Linked")
	if err := os.Symlink(target, filepath.Join(root, "Linked.app")); err != nil {
		t.Fatal(err)
	}
	w, _, _, _ := testWatcher(t, []string{root, filepath.Join(root, "missing")}, map[string]string{})
	apps, ok := w.scan()
	if !ok {
		t.Fatal("scan failed")
	}
	var names []string
	for p := range apps {
		names = append(names, filepath.Base(p))
	}
	got := strings.Join(names, ",")
	if len(apps) != 2 || !strings.Contains(got, "Top.app") || !strings.Contains(got, "Nested.app") {
		t.Fatalf("scan = %v", got)
	}
}

func TestParseLeftovers(t *testing.T) {
	items := parseLeftovers("A\t/u/Library/Caches/x\nO\t/u/Library/Preferences/x.plist\nP\t/u/Library/Application Support/X\nS\t/Library/X\nZ\t/odd\nA\trelative\nA\t/u/Library/Caches/x\n")
	if len(items) != 4 {
		t.Fatalf("items = %+v", items)
	}
	want := []struct {
		kind string
		sel  bool
	}{{kindCache, true}, {kindOwn, true}, {kindPersonal, false}, {kindSystem, false}}
	for i, w := range want {
		if items[i].Kind != w.kind || items[i].Selected != w.sel || items[i].Size != -1 {
			t.Fatalf("item %d = %+v", i, items[i])
		}
	}
	if parseLeftovers("A\t/u/x\nPROTECTED\n") != nil || parseLeftovers("TIMEOUT\n") != nil {
		t.Fatal("PROTECTED or TIMEOUT must offer nothing")
	}
}

func TestHasOtherInstall(t *testing.T) {
	home := "/Users/x"
	cases := map[string]bool{
		"":                                  false,
		"/Users/x/.Trash/Foo.app\n":         false,
		"/Volumes/D/.Trashes/501/Foo.app\n": false,
		"/Applications/Big.app/Contents/Foo.app\n":    false,
		"/Applications/Big.app/Foo.app\n":             false,
		"/Applications/Foo.app\n":                     true,
		"/Users/x/.Trash/Foo.app\n/Volumes/I/Foo.app": true,
	}
	for out, want := range cases {
		if got := hasOtherInstall(out, home); got != want {
			t.Errorf("hasOtherInstall(%q) = %v, want %v", out, got, want)
		}
	}
}

func TestLogMentionsRecent(t *testing.T) {
	dir := t.TempDir()
	log := filepath.Join(dir, "operations.log")
	now := time.Date(2026, 12, 15, 12, 0, 0, 0, time.Local)
	lines := []string{
		"[2026-12-15 11:50:00] [uninstall run=1] REMOVED /Applications/Foo Bar.app (12MB)",
		"[2026-12-15 11:00:00] [uninstall run=0] REMOVED /Applications/Old.app",
		"[2026-12-15 11:55:00] [clean run=2] REMOVED /Applications/Cleaned.app",
		"[2026-12-15 11:58:00] [uninstall run=3] REMOVED /Applications/Foo Bar.app Extra/x",
	}
	if err := os.WriteFile(log, []byte(strings.Join(lines, "\n")+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if !logMentionsRecent(log, "/Applications/Foo Bar.app", now, 15*time.Minute) {
		t.Error("recent uninstall not found")
	}
	if logMentionsRecent(log, "/Applications/Old.app", now, 15*time.Minute) {
		t.Error("an uninstall an hour ago counted as recent")
	}
	if logMentionsRecent(log, "/Applications/Cleaned.app", now, 15*time.Minute) {
		t.Error("a non-uninstall session counted")
	}
	if logMentionsRecent(log, "/Applications/Foo", now, 15*time.Minute) {
		t.Error("a path prefix matched a longer path")
	}
}

// sinkFixture builds a report whose leftovers live in a temp home.
func sinkFixture(t *testing.T) (*App, *appWatcher, *LeftoverReport, string, *[]string) {
	t.Helper()
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("MOLE_DELETE_LOG", filepath.Join(home, "deletions.log"))
	cache := filepath.Join(home, "Library", "Caches", "com.example.foo")
	prefs := filepath.Join(home, "Library", "Preferences", "com.example.foo.plist")
	support := filepath.Join(home, "Library", "Application Support", "Foo")
	for _, d := range []string{cache, support, filepath.Dir(prefs)} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(prefs, []byte("p"), 0o600); err != nil {
		t.Fatal(err)
	}
	a := NewApp()
	w, _, _, _ := testWatcher(t, []string{t.TempDir()}, map[string]string{})
	t.Setenv("HOME", home) // testWatcher moved HOME; keep the fixture home
	a.watcher = w
	items := []LeftoverItem{
		{Path: cache, Kind: kindCache, Selected: true, Size: 10},
		{Path: prefs, Kind: kindOwn, Selected: true, Size: 1},
		{Path: support, Kind: kindPersonal, Size: 5},
		{Path: "/Library/Foo", Kind: kindSystem},
	}
	w.recheck = func(context.Context, string, string, string) ([]LeftoverItem, error) { return items, nil }
	r := &LeftoverReport{ID: "r1", AppName: "Foo", BundleID: "com.example.foo", AppPath: "/Applications/Foo.app", Items: items, Status: "pending"}
	w.reports = []*LeftoverReport{r}

	var moved []string
	oldTrash, oldRun, oldWL := trashFile, appProcessRunning, moleWhitelist
	trashFile = func(p string) error { moved = append(moved, p); return nil }
	appProcessRunning = func(...string) bool { return false }
	moleWhitelist = func() []string { return nil }
	t.Cleanup(func() { trashFile, appProcessRunning, moleWhitelist = oldTrash, oldRun, oldWL })
	return a, w, r, home, &moved
}

func TestTrashLeftoversSafeModeMovesNothing(t *testing.T) {
	a, _, r, _, moved := sinkFixture(t)
	res, err := a.TrashLeftovers(r.ID, []string{r.Items[0].Path, r.Items[1].Path})
	if err != nil {
		t.Fatal(err)
	}
	if !res.DryRun || res.Count != 2 || res.Bytes != 11 || len(*moved) != 0 || r.Status != "pending" {
		t.Fatalf("res=%+v moved=%v status=%s", res, *moved, r.Status)
	}
}

func TestTrashLeftoversRefusesPathsOutsideTheReport(t *testing.T) {
	a, _, r, home, moved := sinkFixture(t)
	a.safeMode = false
	for _, p := range []string{"/Library/Foo", filepath.Join(home, "Documents"), ""} {
		if _, err := a.TrashLeftovers(r.ID, []string{p}); err == nil {
			t.Errorf("%q accepted", p)
		}
	}
	if len(*moved) != 0 {
		t.Fatalf("moved %v", *moved)
	}
}

func TestTrashLeftoversMovesOnlyWhatMoleStillOffers(t *testing.T) {
	if os.Getenv(forceDryRunEnv) == "1" {
		t.Skip("safe mode is forced on")
	}
	a, w, r, _, moved := sinkFixture(t)
	a.safeMode = false
	// Mole no longer offers the preferences file.
	w.recheck = func(context.Context, string, string, string) ([]LeftoverItem, error) {
		return []LeftoverItem{r.Items[0], r.Items[2]}, nil
	}
	res, err := a.TrashLeftovers(r.ID, []string{r.Items[0].Path, r.Items[1].Path})
	if err != nil {
		t.Fatal(err)
	}
	if res.DryRun || res.Count != 1 || res.Kept != 1 || len(*moved) != 1 || (*moved)[0] != r.Items[0].Path {
		t.Fatalf("res=%+v moved=%v", res, *moved)
	}
	if r.Status != "done" {
		t.Fatalf("status = %s", r.Status)
	}
	if _, err := a.TrashLeftovers(r.ID, []string{r.Items[0].Path}); err == nil {
		t.Fatal("a finished report ran again")
	}
}

func TestTrashLeftoversStopsWhenTheAppIsBackOrRunning(t *testing.T) {
	if os.Getenv(forceDryRunEnv) == "1" {
		t.Skip("safe mode is forced on")
	}
	a, w, r, _, moved := sinkFixture(t)
	a.safeMode = false
	w.installedElse = func(string) bool { return true }
	if _, err := a.TrashLeftovers(r.ID, []string{r.Items[0].Path}); err == nil {
		t.Fatal("trashed while the app is installed again")
	}
	w.installedElse = func(string) bool { return false }
	appProcessRunning = func(...string) bool { return true }
	if _, err := a.TrashLeftovers(r.ID, []string{r.Items[0].Path}); err == nil {
		t.Fatal("trashed while the app runs")
	}
	if len(*moved) != 0 || r.Status != "pending" {
		t.Fatalf("moved=%v status=%s", *moved, r.Status)
	}
}

func TestTrashLeftoversRefusesASymlinkedParent(t *testing.T) {
	if os.Getenv(forceDryRunEnv) == "1" {
		t.Skip("safe mode is forced on")
	}
	a, w, r, home, moved := sinkFixture(t)
	a.safeMode = false
	elsewhere := t.TempDir()
	if err := os.MkdirAll(filepath.Join(elsewhere, "com.example.foo"), 0o755); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(home, "Library", "Linked")
	if err := os.Symlink(elsewhere, link); err != nil {
		t.Fatal(err)
	}
	item := LeftoverItem{Path: filepath.Join(link, "com.example.foo"), Kind: kindCache, Selected: true}
	r.Items = append(r.Items, item)
	w.recheck = func(context.Context, string, string, string) ([]LeftoverItem, error) { return r.Items, nil }
	res, err := a.TrashLeftovers(r.ID, []string{item.Path})
	if err != nil {
		t.Fatal(err)
	}
	if len(*moved) != 0 || len(res.Failed) != 1 {
		t.Fatalf("res=%+v moved=%v", res, *moved)
	}
}

// Runs the real leftovers.sh with Mole's real libraries against a temp home.
// Read-only: the script lists paths and writes nothing outside Mole's temp.
func TestLeftoversScriptClassifiesWithMoleRules(t *testing.T) {
	root, err := filepath.Abs("..")
	if err != nil || !isMoleRoot(root) {
		t.Skip("Mole checkout not found")
	}
	home := t.TempDir()
	mk := func(rel string, dir bool) string {
		p := filepath.Join(home, rel)
		if dir {
			if err := os.MkdirAll(p, 0o755); err != nil {
				t.Fatal(err)
			}
		} else {
			if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(p, []byte("x"), 0o600); err != nil {
				t.Fatal(err)
			}
		}
		return p
	}
	cache := mk("Library/Caches/dev.molelab.probetest", true)
	prefs := mk("Library/Preferences/dev.molelab.probetest.plist", false)
	support := mk("Library/Application Support/Probetestapp", true)
	unrelated := mk("Library/Application Support/SomethingElse", true)

	cmd := exec.Command("/bin/bash", "-c", leftoversScript, "leftovers.sh", root, "dev.molelab.probetest", "Probetestapp", "")
	cmd.Env = append(childEnv(), "HOME="+home, "MO_NO_OPLOG=1")
	out, err := cmd.Output()
	if err != nil {
		t.Fatalf("script: %v\n%s", err, out)
	}
	got := map[string]string{}
	for _, it := range parseLeftovers(string(out)) {
		got[it.Path] = it.Kind
	}
	if got[cache] != kindCache || got[prefs] != kindOwn || got[support] != kindPersonal {
		t.Fatalf("classification = %v\nraw:\n%s", got, out)
	}
	if _, ok := got[unrelated]; ok {
		t.Fatal("an unrelated folder was offered")
	}

	cmd = exec.Command("/bin/bash", "-c", leftoversScript, "leftovers.sh", root, "com.apple.Safari", "Safari", "")
	cmd.Env = append(childEnv(), "HOME="+home)
	out, _ = cmd.Output()
	if strings.TrimSpace(string(out)) != "PROTECTED" {
		t.Fatalf("Apple app not protected: %q", out)
	}
}

func TestParseLastUsed(t *testing.T) {
	cases := map[string]int64{
		"2023-05-17 01:51:39 +0000":     1684288299,
		"2023-05-17 01:51:39 +0000\x00": 1684288299,
		"(null)":                        0,
		"":                              0,
		"1980-01-01 00:00:00 +0000":     0, // Spotlight's "never opened"
		"garbage":                       0,
	}
	for in, want := range cases {
		if got := parseLastUsed(in); got != want {
			t.Errorf("parseLastUsed(%q) = %d, want %d", in, got, want)
		}
	}
}

func TestAppsUsageSkipsNonBundles(t *testing.T) {
	dir := t.TempDir()
	got := (&App{}).AppsUsage([]string{"relative.app", dir, dir + "/../x.app", dir + "/Missing.app"})
	if len(got.Apps) != 0 {
		t.Fatalf("got %v, want nothing probed", got.Apps)
	}
	if icons := (&App{}).AppIcons([]string{"relative.app", dir}); len(icons) != 0 {
		t.Fatalf("icons for non-bundles: %v", icons)
	}
}

func TestParseScreenTime(t *testing.T) {
	out := "#|787000000\n" +
		"com.google.Chrome|819000000|28800\n" +
		"com.tencent.xinWeChat|818900000|0\n" +
		"broken|x|1\n" +
		"|819000000|5\n"
	apps, since := parseScreenTime(out)
	if since != 787000000+cocoaEpoch {
		t.Fatalf("since = %d", since)
	}
	if len(apps) != 2 {
		t.Fatalf("apps = %v", apps)
	}
	c := apps["com.google.chrome"]
	if c.lastEnd != 819000000+cocoaEpoch || c.weekSeconds != 28800 {
		t.Fatalf("chrome = %+v", c)
	}
}

func TestMergeUsage(t *testing.T) {
	// Chrome on this machine: Spotlight said 2025, Screen Time said today.
	u := mergeUsage(1757396260, screenTimeApp{lastEnd: 1797393905, weekSeconds: 100}, false)
	if u.LastUsed != 1797393905 || u.Source != "screentime" || u.WeekSeconds != 100 {
		t.Fatalf("screen time newer: %+v", u)
	}
	u = mergeUsage(1797393905, screenTimeApp{lastEnd: 1757396260}, false)
	if u.LastUsed != 1797393905 || u.Source != "spotlight" {
		t.Fatalf("spotlight newer: %+v", u)
	}
	u = mergeUsage(0, screenTimeApp{}, true)
	if !u.Running || u.Source != "running" {
		t.Fatalf("running: %+v", u)
	}
	if u = mergeUsage(0, screenTimeApp{}, false); u.LastUsed != 0 || u.Source != "" {
		t.Fatalf("no record: %+v", u)
	}
}
