package main

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// PreviewItem is one path `mo uninstall --dry-run` lists.
type PreviewItem struct {
	Path string `json:"path"`
	Size string `json:"size"`
}

// PreviewSection is one heading of that list ("Files to be removed:" ...).
// Kept marks the sections Mole leaves in place.
type PreviewSection struct {
	Title string        `json:"title"`
	Kept  bool          `json:"kept"`
	Items []PreviewItem `json:"items"`
}

// PreviewApp is one matched app with the total Mole would remove for it.
type PreviewApp struct {
	Name string `json:"name"`
	Size string `json:"size"`
}

// UninstallPreview is the parsed plan plus Mole's own text, which the page
// falls back to when nothing could be parsed.
type UninstallPreview struct {
	Command  string           `json:"command"`
	Total    string           `json:"total"`
	Apps     []PreviewApp     `json:"apps"`
	Sections []PreviewSection `json:"sections"`
	Notes    []string         `json:"notes"`
	Output   string           `json:"output"`
}

// PreviewUninstall runs `mo uninstall --dry-run <name>` without a terminal and
// returns what it would remove. A dry run never prompts and changes nothing.
func (a *App) PreviewUninstall(name string) (UninstallPreview, error) {
	var p UninstallPreview
	if err := a.requireRoot(); err != nil {
		return p, err
	}
	args, err := terminalArgs(kindUninstall, name, true)
	if err != nil {
		return p, err
	}
	if !isDryRunArgs(args) {
		return p, errors.New("internal: preview run without --dry-run")
	}
	ctx, done := a.startJob("uninstall-preview", 3*time.Minute)
	defer done()
	out, err := capture(ctx, childEnv("MOLE_DRY_RUN=1"), filepath.Join(a.root, "mole"), args...)
	if err != nil {
		return p, err
	}
	home, _ := os.UserHomeDir()
	p = parseUninstallPreview(stripANSI(string(out)), home)
	p.Command = "mo " + strings.Join(args, " ")
	return p, nil
}

// parseUninstallPreview reads Mole's dry-run list: unindented "Title:" lines
// open a section, indented "✓ path · size" lines are its items and a
// "◎ Name · size" line inside a section carries the app's total.
func parseUninstallPreview(out, home string) UninstallPreview {
	var p UninstallPreview
	var cur *PreviewSection
	var lines []string
	for _, raw := range strings.Split(out, "\n") {
		line := strings.TrimRight(raw, " \t")
		trimmed := strings.TrimSpace(line)
		if trimmed == "" {
			continue
		}
		lines = append(lines, trimmed)
		indented := strings.HasPrefix(line, " ")
		if !indented && strings.HasSuffix(trimmed, ":") && !strings.Contains(trimmed, "Matched") {
			p.Sections = append(p.Sections, PreviewSection{
				Title: strings.TrimSuffix(trimmed, ":"),
				Kept:  strings.Contains(strings.ToLower(trimmed), "kept"),
			})
			cur = &p.Sections[len(p.Sections)-1]
			continue
		}
		if cur != nil && indented {
			if item, ok := parsePreviewItem(trimmed, home); ok {
				cur.Items = append(cur.Items, item)
				continue
			}
		}
		if cur != nil && !indented && strings.HasPrefix(trimmed, "◎ ") {
			if name, size, ok := strings.Cut(strings.TrimPrefix(trimmed, "◎ "), " · "); ok {
				p.Apps = append(p.Apps, PreviewApp{Name: strings.TrimSpace(name), Size: strings.TrimSpace(size)})
			}
			continue
		}
		if cur != nil {
			p.Notes = append(p.Notes, trimmed)
		}
	}
	// Drop headings that listed nothing.
	kept := p.Sections[:0]
	for _, s := range p.Sections {
		if len(s.Items) > 0 {
			kept = append(kept, s)
		}
	}
	p.Sections = kept
	// One app: its total is the whole plan. Several: the page lists each.
	if len(p.Apps) == 1 {
		p.Total = p.Apps[0].Size
	}
	p.Output = strings.Join(lines, "\n")
	return p
}

// parsePreviewItem reads "✓ ~/Library/Caches/x · 127KB" (mark, path, optional size).
func parsePreviewItem(s, home string) (PreviewItem, bool) {
	_, rest, ok := strings.Cut(s, " ")
	if !ok {
		return PreviewItem{}, false
	}
	rest = strings.TrimSpace(rest)
	path, size := rest, ""
	if i := strings.LastIndex(rest, " · "); i >= 0 {
		path, size = rest[:i], strings.TrimSpace(rest[i+len(" · "):])
	}
	if strings.HasPrefix(path, "~/") && home != "" {
		path = filepath.Join(home, path[2:])
	}
	if !filepath.IsAbs(path) {
		return PreviewItem{}, false
	}
	return PreviewItem{Path: path, Size: size}, true
}

// AppsPresent reports which of these app bundles still exist, so the list can
// drop apps removed by any means without running `mo uninstall --list` again.
func (a *App) AppsPresent(paths []string) map[string]bool {
	out := map[string]bool{}
	for _, p := range paths {
		if !filepath.IsAbs(p) || filepath.Clean(p) != p || !strings.HasSuffix(p, ".app") {
			continue
		}
		_, err := os.Lstat(p)
		out[p] = err == nil
	}
	return out
}

// emitAppsChanged tells the uninstall page that installed apps may differ.
func (a *App) emitAppsChanged() {
	if a.ctx != nil {
		runtime.EventsEmit(a.ctx, "apps:changed")
	}
}
