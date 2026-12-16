package main

import (
	"os"
	"path/filepath"
	"testing"
)

// Captured from `mo uninstall --dry-run Flux` with no terminal, ANSI included.
const fluxDryRun = "\x1b[0;33m◎ DRY RUN MODE\x1b[0m, No app files or settings will be modified\n\n" +
	"\x1b[2J\x1b[H\x1b[1;34m◎\x1b[0m Matched 1 app(s):\n1. Flux              4.8MB  |  Last: 3y ago\n\n\n" +
	"\x1b[1;35mFiles to be removed:\x1b[0m\n" +
	"\x1b[1;34m◎\x1b[0m Flux \x1b[0;2m· 5.0MB\x1b[0m\n" +
	"  \x1b[0;32m✓\x1b[0m /Applications/Flux.app \x1b[0;2m· 4.8MB\x1b[0m\n" +
	"  \x1b[0;32m✓\x1b[0m ~/Library/Caches/org.herf.Flux \x1b[0;2m· 127KB\x1b[0m\n\n" +
	"\x1b[1;35mPersonal data to remove:\x1b[0m\n" +
	"  \x1b[0;32m✓\x1b[0m /var/folders/gl/x/C/org.herf.Flux\n" +
	"  \x1b[0;32m✓\x1b[0m ~/Library/Preferences/org.herf.Flux.plist \x1b[0;2m· 4KB\x1b[0m\n\n" +
	"\x1b[0;2mPersonal data kept:\x1b[0m\n" +
	"  \x1b[0;2m⊙ ~/Library/Application Support/Flux\x1b[0m\n\n\n" +
	"\x1b[1;34mDry run complete; the list above is the plan and no apps were removed.\x1b[0m\n"

func TestParseUninstallPreview(t *testing.T) {
	p := parseUninstallPreview(stripANSI(fluxDryRun), "/Users/u")
	if p.Total != "5.0MB" {
		t.Errorf("total = %q", p.Total)
	}
	if len(p.Sections) != 3 {
		t.Fatalf("sections = %+v", p.Sections)
	}
	s := p.Sections[0]
	if s.Title != "Files to be removed" || s.Kept || len(s.Items) != 2 ||
		s.Items[0] != (PreviewItem{"/Applications/Flux.app", "4.8MB"}) ||
		s.Items[1] != (PreviewItem{"/Users/u/Library/Caches/org.herf.Flux", "127KB"}) {
		t.Errorf("first section = %+v", s)
	}
	if it := p.Sections[1].Items[0]; it.Path != "/var/folders/gl/x/C/org.herf.Flux" || it.Size != "" {
		t.Errorf("unsized item = %+v", it)
	}
	k := p.Sections[2]
	if !k.Kept || len(k.Items) != 1 || k.Items[0].Path != "/Users/u/Library/Application Support/Flux" {
		t.Errorf("kept section = %+v", k)
	}
	if len(p.Notes) != 1 || p.Notes[0] != "Dry run complete; the list above is the plan and no apps were removed." {
		t.Errorf("notes = %q", p.Notes)
	}
}

func TestParseUninstallPreviewWithoutList(t *testing.T) {
	p := parseUninstallPreview("No app matched Foo\n", "/Users/u")
	if len(p.Sections) != 0 || p.Output != "No app matched Foo" {
		t.Fatalf("preview = %+v", p)
	}
}

func TestAppsPresent(t *testing.T) {
	dir := t.TempDir()
	app := filepath.Join(dir, "A.app")
	if err := os.Mkdir(app, 0o755); err != nil {
		t.Fatal(err)
	}
	got := (&App{}).AppsPresent([]string{app, filepath.Join(dir, "Gone.app"), "rel.app", dir})
	if len(got) != 2 || !got[app] || got[filepath.Join(dir, "Gone.app")] {
		t.Fatalf("got %v", got)
	}
}

func TestParseUninstallPreviewSeveralApps(t *testing.T) {
	out := `◎ Matched 2 app(s):
1. Flux               4.8MB  |  Last: 3y ago
2. Kiro              1.11GB  |  Last: Unknown

Files to be removed:
◎ Flux · 5.0MB
  ✓ /Applications/Flux.app · 4.8MB
  ✓ ~/Library/Caches/org.herf.Flux · 135KB
◎ Kiro · 1.11GB
  ✓ /Applications/Kiro.app · 1.11GB

Personal data kept:
  ⊙ ~/Library/Application Support/Kiro
`
	p := parseUninstallPreview(out, "/Users/x")
	if p.Total != "" {
		t.Errorf("total for two apps = %q, want empty", p.Total)
	}
	want := []PreviewApp{{"Flux", "5.0MB"}, {"Kiro", "1.11GB"}}
	if len(p.Apps) != 2 || p.Apps[0] != want[0] || p.Apps[1] != want[1] {
		t.Fatalf("apps = %+v", p.Apps)
	}
	if len(p.Sections) != 2 || len(p.Sections[0].Items) != 3 || !p.Sections[1].Kept {
		t.Fatalf("sections = %+v", p.Sections)
	}
	if len(p.Notes) != 0 {
		t.Errorf("notes = %q", p.Notes)
	}
}
