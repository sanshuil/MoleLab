package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"unicode"
)

// findRoot locates the Mole checkout: MOLELAB_ROOT, then the folders above the
// executable, then the folders above the working directory.
func findRoot() (string, error) {
	var starts []string
	if env := os.Getenv("MOLELAB_ROOT"); env != "" {
		if isMoleRoot(env) {
			return filepath.Clean(env), nil
		}
		return "", fmt.Errorf("MOLELAB_ROOT=%s is not a Mole checkout", env)
	}
	if exe, err := os.Executable(); err == nil {
		if real, err := filepath.EvalSymlinks(exe); err == nil {
			exe = real
		}
		// A released app carries its own Mole in MoleLab.app/Contents/Resources/mole.
		if bundled := filepath.Join(filepath.Dir(exe), "..", "Resources", "mole"); isMoleRoot(bundled) {
			return filepath.Clean(bundled), nil
		}
		starts = append(starts, filepath.Dir(exe))
	}
	if wd, err := os.Getwd(); err == nil {
		starts = append(starts, wd)
	}
	for _, start := range starts {
		dir := start
		for i := 0; i < 10; i++ {
			if isMoleRoot(dir) {
				return dir, nil
			}
			parent := filepath.Dir(dir)
			if parent == dir {
				break
			}
			dir = parent
		}
	}
	return "", errors.New("mole checkout not found")
}

func isMoleRoot(dir string) bool {
	if !filepath.IsAbs(dir) {
		return false
	}
	script, err := os.Stat(filepath.Join(dir, "mole"))
	if err != nil || !script.Mode().IsRegular() {
		return false
	}
	base, err := os.Stat(filepath.Join(dir, "lib", "core", "base.sh"))
	return err == nil && base.Mode().IsRegular()
}

// Terminal task kinds. Each maps to one fixed `mole` subcommand.
const (
	kindClean     = "clean"
	kindUninstall = "uninstall"
	kindOptimize  = "optimize"
	kindPurge     = "purge"
)

// terminalArgs builds the argument vector for a terminal run. Arguments go to
// exec as a vector, never through a shell. With dryRun the vector always
// carries --dry-run.
func terminalArgs(kind, arg string, dryRun bool) ([]string, error) {
	var args []string
	switch kind {
	case kindClean, kindOptimize, kindPurge:
		if arg != "" {
			return nil, fmt.Errorf("%s 不接受参数", kind)
		}
		args = []string{kind}
		if dryRun {
			args = append(args, "--dry-run")
		}
	case kindUninstall:
		// Several apps arrive one name per line; `mo uninstall A B` removes
		// them after a single confirmation.
		names, err := uninstallNames(arg)
		if err != nil {
			return nil, err
		}
		args = []string{kindUninstall}
		if dryRun {
			args = append(args, "--dry-run")
		}
		args = append(args, names...)
	default:
		return nil, fmt.Errorf("不支持的任务: %q", kind)
	}
	return args, nil
}

// maxUninstallBatch bounds one batch uninstall.
const maxUninstallBatch = 30

// uninstallNames splits a newline-separated list of names copied from
// `mo uninstall --list`, validates each and drops repeats.
func uninstallNames(arg string) ([]string, error) {
	var names []string
	seen := map[string]bool{}
	for _, name := range strings.Split(arg, "\n") {
		if err := validateAppName(name); err != nil {
			return nil, err
		}
		if !seen[name] {
			seen[name] = true
			names = append(names, name)
		}
	}
	if len(names) > maxUninstallBatch {
		return nil, fmt.Errorf("一次最多卸载 %d 个应用", maxUninstallBatch)
	}
	return names, nil
}

// validateAppName rejects anything `mo uninstall` could read as an option or
// that could not be a name copied from `mo uninstall --list`.
func validateAppName(name string) error {
	if strings.TrimSpace(name) == "" {
		return errors.New("缺少应用名称")
	}
	if strings.HasPrefix(name, "-") {
		return errors.New("应用名称不能以 - 开头")
	}
	if len(name) > 255 {
		return errors.New("应用名称过长")
	}
	for _, r := range name {
		if unicode.IsControl(r) {
			return errors.New("应用名称包含控制字符")
		}
	}
	return nil
}

// isDryRunArgs reports whether a vector is a preview. Used as a last check
// right before a process starts.
func isDryRunArgs(args []string) bool {
	for _, a := range args {
		if a == "--dry-run" {
			return true
		}
	}
	return false
}

// childEnv is the environment for every child process. A Finder-launched app
// gets a bare PATH, so the usual Homebrew folders are appended (after the
// inherited entries, so the user's own order still wins).
func childEnv(extra ...string) []string {
	env := os.Environ()
	path := os.Getenv("PATH")
	for _, dir := range []string{"/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"} {
		if !pathHas(path, dir) {
			if st, err := os.Stat(dir); err == nil && st.IsDir() {
				if path == "" {
					path = dir
				} else {
					path += ":" + dir
				}
			}
		}
	}
	out := make([]string, 0, len(env)+len(extra)+1)
	for _, kv := range env {
		if strings.HasPrefix(kv, "PATH=") {
			continue
		}
		out = append(out, kv)
	}
	out = append(out, "PATH="+path)
	return append(out, extra...)
}

func pathHas(path, dir string) bool {
	for _, p := range strings.Split(path, ":") {
		if p == dir {
			return true
		}
	}
	return false
}
