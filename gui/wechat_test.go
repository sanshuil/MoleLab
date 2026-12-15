package main

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
)

const testChat = "0123456789abcdef0123456789abcdef"

// fakeWeChat builds a throwaway xwechat_files tree and points the app at it.
func fakeWeChat(t *testing.T) string {
	t.Helper()
	base := filepath.Join(t.TempDir(), "xwechat_files")
	t.Setenv(wechatDirEnv, base)
	t.Setenv("HOME", t.TempDir())
	write := func(rel, content string) {
		path := filepath.Join(base, rel)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write("wxid_a/msg/attach/"+testChat+"/2026-10/Img/one.dat", "same-content")
	write("wxid_a/msg/attach/"+testChat+"/2026-11/Img/two.dat", "same-content")
	write("wxid_a/msg/attach/"+testChat+"/2026-11/Img/three.dat", "diff-content")
	write("wxid_a/msg/video/2026-10/v.mp4", "video")
	write("wxid_a/msg/video/2026-10/v.jpg", "cover")
	write("wxid_a/msg/file/2026-10/report.PDF", "pdf")
	write("wxid_a/db_storage/contact/contact.db", "database")
	write("all_users/config/x.ini", "config")
	return base
}

func TestScanWeChatListsOnlyMediaTrees(t *testing.T) {
	base := fakeWeChat(t)
	scan, err := scanWeChat(context.Background(), base)
	if err != nil {
		t.Fatal(err)
	}
	if len(scan.Accounts) != 1 || scan.Accounts[0] != "wxid_a" {
		t.Fatalf("accounts = %v", scan.Accounts)
	}
	kinds := map[string]string{}
	for _, f := range scan.Files {
		kinds[filepath.Base(f.Path)] = f.Kind + "/" + f.Ext + "/" + f.Chat
		if strings.Contains(f.Path, "db_storage") || strings.Contains(f.Path, "all_users") {
			t.Fatalf("listed a non-media file: %s", f.Path)
		}
	}
	want := map[string]string{
		"one.dat": "image/dat/" + testChat, "two.dat": "image/dat/" + testChat, "three.dat": "image/dat/" + testChat,
		"v.mp4": "video/mp4/", "v.jpg": "cover/jpg/", "report.PDF": "file/pdf/",
	}
	if len(kinds) != len(want) {
		t.Fatalf("files = %v", kinds)
	}
	for name, k := range want {
		if kinds[name] != k {
			t.Errorf("%s = %q, want %q", name, kinds[name], k)
		}
	}
}

func TestFindDuplicatesNeedsIdenticalContent(t *testing.T) {
	base := fakeWeChat(t)
	scan, _ := scanWeChat(context.Background(), base)
	groups, err := findDuplicates(context.Background(), base, scan.Files, 1, nil)
	if err != nil {
		t.Fatal(err)
	}
	// one.dat, two.dat and three.dat share a size; only the first two match.
	if len(groups) != 1 || len(groups[0].Paths) != 2 {
		t.Fatalf("groups = %+v", groups)
	}
	for _, p := range groups[0].Paths {
		if strings.HasSuffix(p, "three.dat") {
			t.Fatalf("same-size file with different content reported as duplicate")
		}
	}
}

func TestResolveWeChatTargetRefusesEverythingOutsideMedia(t *testing.T) {
	base := fakeWeChat(t)
	outside := filepath.Join(t.TempDir(), "secret.txt")
	if err := os.WriteFile(outside, []byte("keep"), 0o644); err != nil {
		t.Fatal(err)
	}
	imgDir := filepath.Join(base, "wxid_a/msg/attach", testChat, "2026-10/Img")
	if err := os.Symlink(outside, filepath.Join(imgDir, "link.dat")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Dir(outside), filepath.Join(base, "wxid_a/msg/file/escape")); err != nil {
		t.Fatal(err)
	}
	bad := []string{
		"",
		outside,
		"wxid_a/db_storage/contact/contact.db",
		"all_users/config/x.ini",
		"wxid_a/msg/attach/../../db_storage/contact/contact.db",
		"wxid_a/msg/file/2026-10/../../../db_storage/contact/contact.db",
		"wxid_a/msg/attach/" + testChat + "/2026-10/Img",          // a directory
		"wxid_a/msg/attach/" + testChat + "/2026-10/Img/link.dat", // symlink to outside
		"wxid_a/msg/file/escape/secret.txt",                       // through a symlinked directory
		"wxid_a/msg/file/2026-10/missing.pdf",
		"wxid_a/msg/other/2026-10/x/y",
	}
	for _, rel := range bad {
		if _, _, err := resolveWeChatTarget(base, rel); err == nil {
			t.Errorf("accepted %q", rel)
		}
	}
	good := "wxid_a/msg/file/2026-10/report.PDF"
	if _, _, err := resolveWeChatTarget(base, good); err != nil {
		t.Errorf("refused %q: %v", good, err)
	}
}

func TestWeChatTrashSafeModeMovesNothing(t *testing.T) {
	fakeWeChat(t)
	var moved []string
	trashFile = func(p string) error { moved = append(moved, p); return nil }
	wechatRunning = func() bool { return false }
	t.Cleanup(func() { trashFile = moveToTrash })

	app := NewApp() // safe mode on
	rel := "wxid_a/msg/file/2026-10/report.PDF"
	res, err := app.WeChatTrash([]string{rel, rel})
	if err != nil {
		t.Fatal(err)
	}
	if !res.DryRun || res.Count != 1 || res.Bytes != 3 || len(moved) != 0 {
		t.Fatalf("safe mode: res=%+v moved=%v", res, moved)
	}

	// One bad path refuses the whole request, even with safe mode off.
	app.forced, app.safeMode = false, false
	if _, err := app.WeChatTrash([]string{rel, "wxid_a/db_storage/contact/contact.db"}); err == nil || len(moved) != 0 {
		t.Fatalf("bad path: err=%v moved=%v", err, moved)
	}

	// WeChat running refuses.
	wechatRunning = func() bool { return true }
	if _, err := app.WeChatTrash([]string{rel}); err == nil || len(moved) != 0 {
		t.Fatalf("running: err=%v moved=%v", err, moved)
	}

	// Safe mode off, WeChat closed: the (fake) trash gets exactly the file.
	wechatRunning = func() bool { return false }
	res, err = app.WeChatTrash([]string{rel})
	if err != nil || res.DryRun || res.Count != 1 || len(moved) != 1 || !strings.HasSuffix(moved[0], "report.PDF") {
		t.Fatalf("real: res=%+v err=%v moved=%v", res, err, moved)
	}
}

func TestProcessParsingAndProtection(t *testing.T) {
	out := "    1     0     0   1000   0.1 /sbin/launchd\n" +
		"  500     1   501  20480  12.5 /Applications/My App.app/Contents/MacOS/My App\n" +
		"  501     1   501   1024   0.0 /System/Library/CoreServices/Finder.app/Contents/MacOS/Finder\n" +
		"  502     1   501   1024   0.0 /System/Applications/Music.app/Contents/MacOS/Music\n" +
		"  503     1     0   1024   0.0 /Applications/Root.app/Contents/MacOS/Root\n"
	procs := parsePS(out)
	if len(procs) != 5 {
		t.Fatalf("parsed %d", len(procs))
	}
	if procs[1].Name != "My App" || procs[1].RSS != 20480*1024 || procs[1].CPU != 12.5 {
		t.Fatalf("spaces in name: %+v", procs[1])
	}
	own := map[int]bool{}
	want := []bool{true, false, true, false, true} // protected?
	for i, p := range procs {
		if got := protectedReason(p, 501, own) != ""; got != want[i] {
			t.Errorf("%s protected=%v, want %v", p.Path, got, want[i])
		}
	}
	if protectedReason(procs[1], 501, map[int]bool{500: true}) == "" {
		t.Error("own process chain must be protected")
	}
	if err := NewApp().QuitProcess(500, "My App", false); err == nil {
		t.Error("QuitProcess must refuse in safe mode")
	}
}

// startOrphanSleep starts a sleep that launchd adopts, like any app the person
// runs. A direct child of the test would count as a MoleLab task.
func startOrphanSleep(t *testing.T) int {
	t.Helper()
	out, err := exec.Command("/bin/sh", "-c", "/bin/sleep 600 >/dev/null 2>&1 & echo $!").Output()
	if err != nil {
		t.Fatal(err)
	}
	pid, err := strconv.Atoi(strings.TrimSpace(string(out)))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = syscall.Kill(pid, syscall.SIGKILL) }) // our own sleep
	return pid
}

func waitGone(pid int) bool {
	for i := 0; i < 40; i++ {
		if syscall.Kill(pid, 0) == syscall.ESRCH {
			return true
		}
		time.Sleep(50 * time.Millisecond)
	}
	return false
}

func TestQuitProcessEndsOnlyThePickedProcess(t *testing.T) {
	pid := startOrphanSleep(t)
	app := NewApp()
	app.forced, app.safeMode = false, false
	if err := app.QuitProcess(pid, "not-sleep", false); err == nil {
		t.Fatal("a name mismatch must refuse")
	}
	if err := app.QuitProcess(os.Getpid(), filepath.Base(os.Args[0]), true); err == nil {
		t.Fatal("must refuse to end itself")
	}
	if err := app.QuitProcess(pid, "sleep", false); err != nil {
		t.Fatal(err)
	}
	if !waitGone(pid) {
		t.Fatal("sleep did not end")
	}
}

func TestQuitProcessRefusesMoleLabsOwnTasks(t *testing.T) {
	cmd := exec.Command("/bin/sleep", "600")
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer cmd.Process.Kill() // our own child
	app := NewApp()
	app.forced, app.safeMode = false, false
	err := app.QuitProcess(cmd.Process.Pid, "sleep", true)
	if err == nil || !strings.Contains(err.Error(), reasonOwnTask) {
		t.Fatalf("err = %v", err)
	}
}

func TestAppQuitTargets(t *testing.T) {
	procs := []ProcInfo{
		{PID: 10, PPID: 1, Name: "Foo", Path: "/Applications/Foo.app/Contents/MacOS/Foo"},
		{PID: 11, PPID: 10, Name: "Foo Helper", Path: "/Applications/Foo.app/Contents/Frameworks/H.app/Contents/MacOS/Foo Helper"},
		{PID: 12, PPID: 1, Name: "Foo Agent", Path: "/Applications/Foo.app/Contents/Library/LoginItems/A"},
		{PID: 20, PPID: 1, Name: "node", Path: "/opt/homebrew/bin/node"},
		{PID: 21, PPID: 1, Name: "node", Path: "/usr/libexec/node", Protected: "系统进程"},
		{PID: 30, PPID: 1, Name: "Foo", Path: "/System/Library/Foo.app/Contents/MacOS/Foo", Protected: "系统进程"},
	}
	pids := func(ps []ProcInfo) []int {
		var out []int
		for _, p := range ps {
			out = append(out, p.PID)
		}
		return out
	}
	if got := fmt.Sprint(pids(appQuitTargets(procs, "Foo", false))); got != "[10 12]" {
		t.Errorf("graceful Foo = %s", got)
	}
	if got := fmt.Sprint(pids(appQuitTargets(procs, "Foo", true))); got != "[10 11 12]" {
		t.Errorf("forced Foo = %s", got)
	}
	if got := fmt.Sprint(pids(appQuitTargets(procs, "node", true))); got != "[20]" {
		t.Errorf("node = %s", got)
	}
	if len(appQuitTargets(procs, "Bar", true)) != 0 {
		t.Error("unknown app matched")
	}
}

func TestQuitAppRefusesInSafeModeAndEndsOnlyItsApp(t *testing.T) {
	if _, err := NewApp().QuitApp("sleep", true); err == nil {
		t.Fatal("QuitApp must refuse in safe mode")
	}
	pid := startOrphanSleep(t)
	var sent []int
	old := sendSignal
	// Record every target; only our own sleep is really signalled, so other
	// "sleep" processes on this Mac are never touched.
	sendSignal = func(p int, sig syscall.Signal) error {
		sent = append(sent, p)
		if p != pid {
			return nil
		}
		return old(p, sig)
	}
	t.Cleanup(func() { sendSignal = old })
	app := NewApp()
	app.forced, app.safeMode = false, false
	if _, err := app.QuitApp("", true); err == nil {
		t.Fatal("an empty app name was accepted")
	}
	n, err := app.QuitApp("sleep", true)
	if err != nil || n == 0 {
		t.Fatalf("n=%d err=%v", n, err)
	}
	if !strings.Contains(fmt.Sprint(sent), strconv.Itoa(pid)) {
		t.Fatalf("our sleep %d was not a target: %v", pid, sent)
	}
	if !waitGone(pid) {
		t.Fatal("sleep still running")
	}
}

// Moves one scratch file to the real Trash. Opt-in: set MOLELAB_TRASH_TEST to
// a file created for this purpose.
func TestMoveToTrashRealFile(t *testing.T) {
	path := os.Getenv("MOLELAB_TRASH_TEST")
	if path == "" {
		t.Skip("MOLELAB_TRASH_TEST not set")
	}
	if !strings.Contains(filepath.Base(path), "molelab-trash-test") {
		t.Fatal("refusing: not a molelab-trash-test scratch file")
	}
	if err := moveToTrash(path); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Lstat(path); err == nil {
		t.Fatal("file is still at its original place")
	}
}

func TestWeChatTrashKeepsMoleWhitelistedFiles(t *testing.T) {
	fakeWeChat(t)
	var moved []string
	trashFile = func(p string) error { moved = append(moved, p); return nil }
	wechatRunning = func() bool { return false }
	base, _ := wechatBase()
	moleWhitelist = func() []string { return []string{filepath.Join(base, "wxid_a", "msg", "file") + "/*"} }
	t.Cleanup(func() { trashFile = moveToTrash; moleWhitelist = func() []string { return nil } })

	app := NewApp()
	app.forced, app.safeMode = false, false
	res, err := app.WeChatTrash([]string{"wxid_a/msg/file/2026-10/report.PDF"})
	if err != nil || res.Kept != 1 || res.Count != 0 || len(moved) != 0 {
		t.Fatalf("whitelisted file was not kept: res=%+v err=%v moved=%v", res, err, moved)
	}
	if whitelisted("/a/b/c.txt", []string{"/a/x"}) || !whitelisted("/A/b/c.txt", []string{"/a/b"}) || !whitelisted("/a/b/c.txt", []string{"/a/*/c.txt"}) {
		t.Fatal("whitelist matching")
	}
}

func TestScanWeChatMeasuresFoldersItDoesNotClean(t *testing.T) {
	fakeWeChat(t)
	base, _ := wechatBase()
	res, err := scanWeChat(context.Background(), base)
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range res.Files {
		if strings.Contains(f.Path, "db_storage") {
			t.Fatalf("database listed as a file: %s", f.Path)
		}
	}
	found := false
	for _, o := range res.Others {
		if o.Name == "db_storage" && o.Size > 0 {
			found = true
		}
	}
	if !found {
		t.Fatalf("db_storage not measured: %+v", res.Others)
	}
}

// A real batch must show up in `mo history` as its own session. HOME is a
// throwaway folder here, so the person's own log is not read or written.
func TestWeChatTrashIsListedByMoleHistory(t *testing.T) {
	fakeWeChat(t)
	trashFile = func(string) error { return nil }
	wechatRunning = func() bool { return false }
	t.Cleanup(func() { trashFile = moveToTrash })

	app := NewApp()
	app.forced, app.safeMode = false, false
	res, err := app.WeChatTrash([]string{"wxid_a/msg/file/2026-10/report.PDF", "wxid_a/msg/video/2026-10/v.mp4"})
	if err != nil || res.Count != 2 || res.LogFailed {
		t.Fatalf("res=%+v err=%v", res, err)
	}
	log, err := os.ReadFile(filepath.Join(os.Getenv("HOME"), "Library/Logs/mole/operations.log"))
	if err != nil {
		t.Fatal(err)
	}
	text := string(log)
	if strings.Count(text, "] TRASHED ") != 2 || !strings.Contains(text, "[wechat run=") ||
		!strings.Contains(text, "session ended at") || !strings.Contains(text, ", 2 items, ") {
		t.Fatalf("unexpected operations.log:\n%s", text)
	}
	root, err := findRoot()
	if err != nil {
		t.Skip("no Mole checkout")
	}
	out, err := exec.Command(filepath.Join(root, "mole"), "history", "--json", "--limit", "5").Output()
	if err != nil {
		t.Fatalf("mo history: %v", err)
	}
	if !strings.Contains(string(out), `"wechat"`) {
		t.Fatalf("mo history does not list the wechat session:\n%s", out)
	}
	t.Logf("mo history: %s", out)
}

// The GUI repeats a few of Mole's rules in Go. After a merge from upstream,
// this fails if Mole changed them, so the copy here gets updated too.
func TestMirroredMoleRulesStillMatchUpstream(t *testing.T) {
	root, err := findRoot()
	if err != nil {
		t.Skip("no Mole checkout")
	}
	has := func(file string, wants ...string) {
		data, err := os.ReadFile(filepath.Join(root, file))
		if err != nil {
			t.Errorf("%s: %v", file, err)
			return
		}
		for _, want := range wants {
			if !strings.Contains(string(data), want) {
				t.Errorf("%s no longer contains %q; update the GUI copy", file, want)
			}
		}
	}
	// wechatRunning
	has("lib/clean/app_caches.sh", `-x "WeChat" \`, `-x "WeChatAppEx" \`, `-f '/WeChat[.]app/Contents/MacOS/'`,
		"WeChat Documents/xwechat_files/**")
	// trashAudit
	has("cmd/analyze/oplog.go", `"[%s] [%s] TRASHED %s"`, `"# ========== %s session started at %s =========="`,
		`"# ========== %s session ended at %s, %d items, %s =========="`)
	// parseCleanList
	has("bin/clean.sh", `echo "# Potential cleanup: ${potential_label}"`, `echo "# Items: $files_cleaned"`)
	// moleWhitelist
	has("lib/manage/whitelist.sh", `"$HOME/.config/mole/whitelist"`)
}

// The access probe has to tell "not allowed" from "not installed": the first
// gets the Full Disk Access guidance, the second must not send anyone to
// System Settings for a folder that is not there.
func TestWeChatAccessTellsDeniedFromMissing(t *testing.T) {
	app := &App{}
	root := t.TempDir()

	readable := filepath.Join(root, "ok")
	if err := os.Mkdir(readable, 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv(wechatDirEnv, readable)
	if got := app.WeChatAccess(); !got.Granted || !got.Installed || got.Reason != "" {
		t.Fatalf("readable dir: %+v", got)
	}

	t.Setenv(wechatDirEnv, filepath.Join(root, "missing"))
	if got := app.WeChatAccess(); got.Granted || got.Installed || got.Reason == "" {
		t.Fatalf("missing dir: %+v", got)
	}

	locked := filepath.Join(root, "locked")
	if err := os.Mkdir(locked, 0o000); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(locked, 0o755) })
	t.Setenv(wechatDirEnv, locked)
	got := app.WeChatAccess()
	if got.Granted || !got.Installed || !strings.Contains(got.Reason, "完全磁盘访问权限") {
		t.Fatalf("unreadable dir: %+v", got)
	}
}
