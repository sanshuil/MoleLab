package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// releasesURL lists MoleLab's own releases. GUI releases are tagged gui-v<x.y.z>;
// anything else in the list (drafts, prereleases, other tags) is ignored.
const (
	releasesURL   = "https://api.github.com/repos/sanshuil/MoleLab/releases?per_page=30"
	releasesPage  = "https://github.com/sanshuil/MoleLab/releases"
	guiTagPrefix  = "gui-v"
	updateTimeout = 12 * time.Second
)

var (
	plistVersionRe = regexp.MustCompile(`<key>CFBundleShortVersionString</key>\s*<string>([^<]+)</string>`)
	moleVersionRe  = regexp.MustCompile(`(?m)^VERSION="([^"]+)"`)
)

// AppInfo describes this build and the Mole it runs.
type AppInfo struct {
	Version     string `json:"version"`
	MoleVersion string `json:"moleVersion"`
	MenuBar     bool   `json:"menuBar"`
}

// UpdateInfo is the answer to a manual update check.
type UpdateInfo struct {
	Current   string `json:"current"`
	Latest    string `json:"latest"`
	Newer     bool   `json:"newer"`
	URL       string `json:"url"`
	Published string `json:"published"`
	Notes     string `json:"notes"`
}

// appVersion reads CFBundleShortVersionString from the running bundle. A
// development binary outside a bundle reports "dev".
func appVersion() string {
	exe, err := os.Executable()
	if err != nil {
		return "dev"
	}
	if real, err := filepath.EvalSymlinks(exe); err == nil {
		exe = real
	}
	data, err := os.ReadFile(filepath.Join(filepath.Dir(exe), "..", "Info.plist"))
	if err != nil {
		return "dev"
	}
	if m := plistVersionRe.FindSubmatch(data); m != nil {
		return strings.TrimSpace(string(m[1]))
	}
	return "dev"
}

func (a *App) moleVersion() string {
	if a.root == "" {
		return ""
	}
	data, err := os.ReadFile(filepath.Join(a.root, "mole"))
	if err != nil {
		return ""
	}
	if m := moleVersionRe.FindSubmatch(data); m != nil {
		return string(m[1])
	}
	return ""
}

// GetAppInfo reports versions and the stored menu bar preference.
func (a *App) GetAppInfo() AppInfo {
	return AppInfo{Version: appVersion(), MoleVersion: a.moleVersion(), MenuBar: menuBarEnabled()}
}

// parseVersion turns "1.2.3" (or "1.2.3-beta") into comparable numbers; the
// suffix is ignored. ok is false for anything that is not x.y.z.
func parseVersion(v string) (out [3]int, ok bool) {
	v = strings.TrimPrefix(strings.TrimPrefix(v, guiTagPrefix), "v")
	if i := strings.IndexAny(v, "-+"); i >= 0 {
		v = v[:i]
	}
	parts := strings.Split(v, ".")
	if len(parts) != 3 {
		return out, false
	}
	for i, p := range parts {
		n, err := strconv.Atoi(p)
		if err != nil || n < 0 {
			return out, false
		}
		out[i] = n
	}
	return out, true
}

func versionNewer(latest, current string) bool {
	l, ok1 := parseVersion(latest)
	c, ok2 := parseVersion(current)
	if !ok1 {
		return false
	}
	if !ok2 {
		return true // a dev build is older than any release
	}
	for i := range l {
		if l[i] != c[i] {
			return l[i] > c[i]
		}
	}
	return false
}

type ghRelease struct {
	TagName     string `json:"tag_name"`
	HTMLURL     string `json:"html_url"`
	Draft       bool   `json:"draft"`
	Prerelease  bool   `json:"prerelease"`
	PublishedAt string `json:"published_at"`
	Body        string `json:"body"`
}

// latestGUIRelease picks the highest published gui-v<x.y.z> release.
func latestGUIRelease(list []ghRelease) (ghRelease, bool) {
	var best ghRelease
	found := false
	for _, r := range list {
		if r.Draft || r.Prerelease || !strings.HasPrefix(r.TagName, guiTagPrefix) {
			continue
		}
		if _, ok := parseVersion(r.TagName); !ok {
			continue
		}
		if !found || versionNewer(r.TagName, best.TagName) {
			best, found = r, true
		}
	}
	return best, found
}

// releaseHighlights keeps the "本次更新" bullet list of a release body.
func releaseHighlights(body string) string {
	var out []string
	in := false
	for _, line := range strings.Split(strings.ReplaceAll(body, "\r\n", "\n"), "\n") {
		t := strings.TrimSpace(line)
		if strings.HasPrefix(t, "## ") {
			if in {
				break
			}
			in = strings.Contains(t, "本次更新")
			continue
		}
		if in && t != "" {
			out = append(out, t)
		}
	}
	return strings.Join(out, "\n")
}

// CheckUpdate asks GitHub for MoleLab's newest GUI release. It sends nothing
// but a generic User-Agent and never downloads or installs anything; the
// person opens the release page to update.
func (a *App) CheckUpdate() (UpdateInfo, error) {
	info := UpdateInfo{Current: appVersion(), URL: releasesPage}
	ctx, cancel := context.WithTimeout(context.Background(), updateTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, releasesURL, nil)
	if err != nil {
		return info, err
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "MoleLab")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return info, fmt.Errorf("连接 GitHub 失败：%w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return info, fmt.Errorf("GitHub 返回 %s", resp.Status)
	}
	var list []ghRelease
	if err := json.NewDecoder(io.LimitReader(resp.Body, 4<<20)).Decode(&list); err != nil {
		return info, fmt.Errorf("读取版本列表失败：%w", err)
	}
	best, ok := latestGUIRelease(list)
	if !ok {
		return info, errors.New("还没有发布过 MoleLab 版本")
	}
	info.Latest = strings.TrimPrefix(best.TagName, guiTagPrefix)
	info.Newer = versionNewer(best.TagName, info.Current)
	info.URL = best.HTMLURL
	info.Published = best.PublishedAt
	info.Notes = releaseHighlights(best.Body)
	return info, nil
}

// ---- menu bar preference ----

func menuBarEnabled() bool {
	if os.Getenv(noMenuBarEnv) == "1" {
		return false
	}
	return !loadSettings().HideMenuBar
}

// SetMenuBar shows or removes the menu bar item now and remembers the choice.
func (a *App) SetMenuBar(on bool) (AppInfo, error) {
	if on && os.Getenv(noMenuBarEnv) == "1" {
		return a.GetAppInfo(), errors.New("菜单栏已被环境变量 " + noMenuBarEnv + "=1 关闭")
	}
	if err := updateSettings(func(s *molelabSettings) { s.HideMenuBar = !on }); err != nil {
		return a.GetAppInfo(), err
	}
	if on {
		a.startMenuBar()
	} else {
		a.stopMenuBar()
	}
	return a.GetAppInfo(), nil
}
