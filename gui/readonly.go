package main

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// Everything in this file reads or previews. Nothing here may start a command
// that changes the Mac.

var ansiPattern = regexp.MustCompile(`\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b[@-Z\\-_]|\r`)

func stripANSI(s string) string { return ansiPattern.ReplaceAllString(s, "") }

// startJob registers a cancellable long-running read-only job; starting a job
// under a name that is still running cancels the older one.
func (a *App) startJob(name string, timeout time.Duration) (context.Context, func()) {
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	a.jobMu.Lock()
	if old, ok := a.jobs[name]; ok {
		old()
	}
	a.jobs[name] = cancel
	a.jobMu.Unlock()
	return ctx, func() {
		cancel()
		a.jobMu.Lock()
		delete(a.jobs, name)
		a.jobMu.Unlock()
	}
}

// CancelJob stops a running scan ("analyze", "clean-preview", "apps").
func (a *App) CancelJob(name string) {
	a.jobMu.Lock()
	if cancel, ok := a.jobs[name]; ok {
		cancel()
	}
	a.jobMu.Unlock()
}

func (a *App) cancelAllJobs() {
	a.jobMu.Lock()
	for _, cancel := range a.jobs {
		cancel()
	}
	a.jobMu.Unlock()
}

func (a *App) requireRoot() error {
	if a.root == "" {
		return errors.New("找不到 Mole 源码目录，请设置 MOLELAB_ROOT")
	}
	return nil
}

// capture runs a read-only command and returns stdout. Stdin is /dev/null so
// nothing can wait on a prompt.
func capture(ctx context.Context, env []string, bin string, args ...string) ([]byte, error) {
	cmd := exec.CommandContext(ctx, bin, args...)
	cmd.Env = env
	cmd.Stdin = nil
	cmd.WaitDelay = 3 * time.Second
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	err := cmd.Run()
	if ctx.Err() == context.DeadlineExceeded {
		return nil, errors.New("超时")
	}
	if ctx.Err() == context.Canceled {
		return nil, errors.New("已取消")
	}
	if err != nil {
		msg := strings.TrimSpace(stripANSI(stderr.String()))
		if msg == "" {
			msg = err.Error()
		}
		return stdout.Bytes(), errors.New(msg)
	}
	return stdout.Bytes(), nil
}

func (a *App) goBinary(name string) (string, error) {
	if err := a.requireRoot(); err != nil {
		return "", err
	}
	bin := filepath.Join(a.root, "bin", name)
	if st, err := os.Stat(bin); err != nil || st.IsDir() {
		return "", fmt.Errorf("缺少 %s，请先在仓库根目录运行 make build", filepath.Join("bin", name))
	}
	return bin, nil
}

// GetStatus returns one `mo status --json` snapshot as a JSON string.
func (a *App) GetStatus() (string, error) {
	bin, err := a.goBinary("status-go")
	if err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	out, err := capture(ctx, childEnv(), bin, "--json")
	if err != nil {
		return "", err
	}
	return string(out), nil
}

// Analyze returns `mo analyze --json <path>` as a JSON string. The scan only
// reads sizes; this app offers no delete from the result.
func (a *App) Analyze(path string) (string, error) {
	bin, err := a.goBinary("analyze-go")
	if err != nil {
		return "", err
	}
	if !filepath.IsAbs(path) {
		return "", errors.New("需要绝对路径")
	}
	path = filepath.Clean(path)
	st, err := os.Stat(path)
	if err != nil {
		return "", fmt.Errorf("无法访问 %s", path)
	}
	if !st.IsDir() {
		return "", errors.New("不是目录")
	}
	ctx, done := a.startJob("analyze", 10*time.Minute)
	defer done()
	out, err := capture(ctx, childEnv(), bin, "--json", "--", path)
	if err != nil {
		return "", err
	}
	return string(out), nil
}

// ListApps returns `mo uninstall --list` (JSON when piped). It short-circuits
// before any removal code in bin/uninstall.sh.
func (a *App) ListApps() (string, error) {
	if err := a.requireRoot(); err != nil {
		return "", err
	}
	ctx, done := a.startJob("apps", 5*time.Minute)
	defer done()
	out, err := capture(ctx, childEnv(), filepath.Join(a.root, "mole"), "uninstall", "--list")
	if err != nil {
		return "", err
	}
	return string(out), nil
}

// History returns `mo history --json`.
func (a *App) History(limit int) (string, error) {
	if err := a.requireRoot(); err != nil {
		return "", err
	}
	if limit < 1 || limit > 200 {
		limit = 50
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	out, err := capture(ctx, childEnv(), filepath.Join(a.root, "mole"), "history", "--json", "--limit", strconv.Itoa(limit))
	if err != nil {
		return "", err
	}
	return string(out), nil
}

// CleanItem is one path the preview would remove.
type CleanItem struct {
	Path string `json:"path"`
	Size string `json:"size"`
}

// CleanSection groups preview items the way `mo clean` does.
type CleanSection struct {
	Name  string      `json:"name"`
	Items []CleanItem `json:"items"`
}

// CleanPreview is the result of one dry run.
type CleanPreview struct {
	Output   string         `json:"output"`
	Sections []CleanSection `json:"sections"`
	Total    string         `json:"total"`
	Count    string         `json:"count"`
	ListFile string         `json:"listFile"`
}

// PreviewClean runs `mo clean --dry-run` and parses the list it writes. Lines
// are also emitted as "clean:line" events while it runs.
func (a *App) PreviewClean() (CleanPreview, error) {
	var result CleanPreview
	if err := a.requireRoot(); err != nil {
		return result, err
	}
	args := []string{"clean", "--dry-run"}
	// `mo clean` with no terminal and no --dry-run cleans for real. Refuse to
	// start anything that is not a preview, whatever the code above becomes.
	if !isDryRunArgs(args) {
		return result, errors.New("internal: clean preview without --dry-run")
	}
	ctx, done := a.startJob("clean-preview", 20*time.Minute)
	defer done()

	cmd := exec.CommandContext(ctx, filepath.Join(a.root, "mole"), args...)
	cmd.Env = childEnv("MOLE_DRY_RUN=1")
	cmd.Stdin = nil
	cmd.WaitDelay = 3 * time.Second
	pipe, err := cmd.StdoutPipe()
	if err != nil {
		return result, err
	}
	cmd.Stderr = cmd.Stdout
	if err := cmd.Start(); err != nil {
		return result, err
	}
	var output strings.Builder
	scanner := bufio.NewScanner(pipe)
	scanner.Buffer(make([]byte, 64*1024), 1024*1024)
	for scanner.Scan() {
		line := stripANSI(scanner.Text())
		output.WriteString(line)
		output.WriteByte('\n')
		if a.ctx != nil && strings.TrimSpace(line) != "" {
			runtime.EventsEmit(a.ctx, "clean:line", line)
		}
	}
	waitErr := cmd.Wait()
	result.Output = output.String()
	if ctx.Err() == context.Canceled {
		return result, errors.New("已取消")
	}
	if ctx.Err() == context.DeadlineExceeded {
		return result, errors.New("预览超时")
	}
	if waitErr != nil {
		return result, fmt.Errorf("预览失败: %v", waitErr)
	}

	home, _ := os.UserHomeDir()
	result.ListFile = filepath.Join(home, ".config", "mole", "clean-list.txt")
	if data, err := os.ReadFile(result.ListFile); err == nil {
		result.Sections, result.Total, result.Count = parseCleanList(string(data))
	}
	return result, nil
}

// parseCleanList reads the preview file `mo clean --dry-run` writes:
// "=== Section ===" headers, "<path>  # <size>" rows, and a "# Summary" tail.
func parseCleanList(text string) (sections []CleanSection, total, count string) {
	var current *CleanSection
	for _, line := range strings.Split(text, "\n") {
		line = strings.TrimRight(line, "\r")
		switch {
		case strings.HasPrefix(line, "=== ") && strings.HasSuffix(line, " ==="):
			sections = append(sections, CleanSection{Name: strings.TrimSuffix(strings.TrimPrefix(line, "=== "), " ===")})
			current = &sections[len(sections)-1]
		case strings.HasPrefix(line, "# Potential cleanup:"):
			total = strings.TrimSpace(strings.TrimPrefix(line, "# Potential cleanup:"))
		case strings.HasPrefix(line, "# Items:"):
			count = strings.TrimSpace(strings.TrimPrefix(line, "# Items:"))
		case strings.HasPrefix(line, "#") || strings.TrimSpace(line) == "":
		case current != nil && strings.HasPrefix(line, "/"):
			item := CleanItem{Path: line}
			if i := strings.LastIndex(line, "  # "); i >= 0 {
				item.Path = line[:i]
				item.Size = strings.TrimSpace(line[i+4:])
			}
			current.Items = append(current.Items, item)
		}
	}
	kept := sections[:0]
	for _, s := range sections {
		if len(s.Items) > 0 {
			kept = append(kept, s)
		}
	}
	return kept, total, count
}

// RevealInFinder selects a path in Finder. It opens nothing and changes nothing.
func (a *App) RevealInFinder(path string) error {
	if !filepath.IsAbs(path) {
		return errors.New("需要绝对路径")
	}
	if _, err := os.Lstat(path); err != nil {
		return fmt.Errorf("路径不存在: %s", path)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_, err := capture(ctx, childEnv(), "/usr/bin/open", "-R", path)
	return err
}
