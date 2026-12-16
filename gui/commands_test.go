package main

import (
	"reflect"
	"strconv"
	"strings"
	"testing"
)

func TestTerminalArgsDryRunAlwaysCarriesFlag(t *testing.T) {
	cases := []struct {
		kind, arg string
		want      []string
	}{
		{kindClean, "", []string{"clean", "--dry-run"}},
		{kindOptimize, "", []string{"optimize", "--dry-run"}},
		{kindPurge, "", []string{"purge", "--dry-run"}},
		{kindUninstall, "Slack", []string{"uninstall", "--dry-run", "Slack"}},
		{kindUninstall, "Flux\nKiro\nFlux", []string{"uninstall", "--dry-run", "Flux", "Kiro"}},
	}
	for _, c := range cases {
		got, err := terminalArgs(c.kind, c.arg, true)
		if err != nil {
			t.Fatalf("%s: %v", c.kind, err)
		}
		if !reflect.DeepEqual(got, c.want) {
			t.Errorf("%s: got %v, want %v", c.kind, got, c.want)
		}
		if !isDryRunArgs(got) {
			t.Errorf("%s: preview vector lacks --dry-run", c.kind)
		}
	}
}

func TestTerminalArgsRejectsUnknownKindsAndBadNames(t *testing.T) {
	bad := []struct{ kind, arg string }{
		{"remove", ""},
		{"update", ""},
		{"", ""},
		{"clean", "--external"},
		{kindUninstall, ""},
		{kindUninstall, "   "},
		{kindUninstall, "--permanent"},
		{kindUninstall, "-n"},
		{kindUninstall, "a\n-n"},
		{kindUninstall, "a\n"},
		{kindUninstall, tooManyNames()},
		{kindUninstall, "a\x1bb"},
	}
	for _, c := range bad {
		if got, err := terminalArgs(c.kind, c.arg, true); err == nil {
			t.Errorf("terminalArgs(%q, %q) = %v, want error", c.kind, c.arg, got)
		}
	}
}

func TestSafeModeForcesDryRun(t *testing.T) {
	app := NewApp()
	app.forced = false
	if !app.effectiveDryRun(false) {
		t.Fatal("safe mode is on at launch, a real run must become a preview")
	}
	if err := app.SetSafeMode(false); err != nil {
		t.Fatal(err)
	}
	if app.effectiveDryRun(false) {
		t.Fatal("safe mode off and no dry-run request should be a real run")
	}
	if !app.effectiveDryRun(true) {
		t.Fatal("an explicit preview stays a preview")
	}

	app.forced = true
	if err := app.SetSafeMode(false); err == nil {
		t.Fatal("forced safe mode must not be switchable")
	}
	if !app.effectiveDryRun(false) || !app.GetConfig().SafeMode {
		t.Fatal("forced safe mode must keep every run a preview")
	}
}

func TestParseCleanList(t *testing.T) {
	text := `# Mole Cleanup Preview - 2026-12-15 14:37:15
#
#   /Users/*/Library/Caches/com.example.app
#

=== User essentials ===
/tmp/home/Library/Logs/FakeApp  # 504KB
/tmp/home/.Trash/junk  # name.txt  # 102KB

=== Empty ===

=== Developer tools ===
/var/folders/x/C/clang/ModuleCache  # size unknown

# ============================================
# Summary
# ============================================
# Potential cleanup: 610KB
# Items: 4
# Categories: 2
`
	sections, total, count := parseCleanList(text)
	if total != "610KB" || count != "4" {
		t.Fatalf("summary = %q, %q", total, count)
	}
	if len(sections) != 2 {
		t.Fatalf("sections = %+v", sections)
	}
	first := sections[0]
	if first.Name != "User essentials" || len(first.Items) != 2 {
		t.Fatalf("first = %+v", first)
	}
	if first.Items[0] != (CleanItem{Path: "/tmp/home/Library/Logs/FakeApp", Size: "504KB"}) {
		t.Errorf("item 0 = %+v", first.Items[0])
	}
	if first.Items[1] != (CleanItem{Path: "/tmp/home/.Trash/junk  # name.txt", Size: "102KB"}) {
		t.Errorf("item 1 = %+v", first.Items[1])
	}
	if sections[1].Items[0].Size != "size unknown" {
		t.Errorf("unknown size = %+v", sections[1].Items[0])
	}
}

func TestStripANSI(t *testing.T) {
	got := stripANSI("\x1b[1;35mClean\x1b[0m \x1b]8;;file:///x\x07link\x1b]8;;\x07\r")
	if got != "Clean link" {
		t.Errorf("got %q", got)
	}
}

func tooManyNames() string {
	var names []string
	for i := 0; i <= maxUninstallBatch; i++ {
		names = append(names, "App"+strconv.Itoa(i))
	}
	return strings.Join(names, "\n")
}
