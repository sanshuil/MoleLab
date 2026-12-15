package main

import (
	"crypto/rand"
	"encoding/binary"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

// trashAudit writes one Trash batch into Mole's own logs, in the format
// cmd/analyze/oplog.go uses for its Trash moves:
//
//	operations.log  '[local time] [wechat run=<id>] TRASHED|FAILED path (detail)'
//	                framed by session markers, so `mo history` lists the batch
//	deletions.log   one TSV row per file
//
// Only real moves are logged; safe mode moves nothing and writes nothing.
type trashAudit struct {
	command string
	runID   string
	items   int
	bytes   int64
	err     error
}

func newTrashAudit(command string) *trashAudit {
	var noise [4]byte
	_, _ = rand.Read(noise[:])
	runID := fmt.Sprintf("%s-%d-%d-%d", time.Now().Format("20060102150405"), os.Getpid(),
		binary.BigEndian.Uint16(noise[:2])&0x7fff, binary.BigEndian.Uint16(noise[2:])&0x7fff)
	return &trashAudit{command: command, runID: runID}
}

func moleLogFile(name string) (string, bool) {
	home := os.Getenv("HOME")
	if home == "" {
		return "", false
	}
	return filepath.Join(home, "Library", "Logs", "mole", name), true
}

// escapeLogValue mirrors _mole_escape_log_value in lib/core/base.sh, so a file
// name cannot forge a record.
func escapeLogValue(value string) string {
	var b strings.Builder
	for i := 0; i < len(value); i++ {
		c := value[i]
		switch {
		case c == '\n':
			b.WriteString(`\n`)
		case c == '\r':
			b.WriteString(`\r`)
		case c == '\t':
			b.WriteString(`\t`)
		case c < 0x20 || c == 0x7f:
			fmt.Fprintf(&b, `\x%02x`, c)
		default:
			b.WriteByte(c)
		}
	}
	return b.String()
}

// logSizeText mirrors bytes_to_human in lib/core/base.sh.
func logSizeText(bytes int64) string {
	switch {
	case bytes >= 1_000_000_000:
		scaled := (bytes*100 + 500_000_000) / 1_000_000_000
		return fmt.Sprintf("%d.%02dGB", scaled/100, scaled%100)
	case bytes >= 1_000_000:
		scaled := (bytes*10 + 500_000) / 1_000_000
		if scaled >= 10_000 {
			return "1.00GB"
		}
		return fmt.Sprintf("%d.%01dMB", scaled/10, scaled%10)
	case bytes >= 1_000:
		if kb := (bytes + 500) / 1000; kb < 1000 {
			return fmt.Sprintf("%dKB", kb)
		}
		return "1.0MB"
	default:
		return fmt.Sprintf("%dB", max(bytes, 0))
	}
}

func appendLogLines(path string, lines ...string) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	file, err := os.OpenFile(path, os.O_WRONLY|os.O_APPEND|os.O_CREATE|syscall.O_NOFOLLOW, 0o600)
	if err != nil {
		return err
	}
	_, writeErr := file.WriteString(strings.Join(lines, "\n") + "\n")
	closeErr := file.Close()
	if writeErr != nil {
		return writeErr
	}
	return closeErr
}

func (a *trashAudit) note(err error) {
	if err != nil && a.err == nil {
		a.err = err
	}
}

func (a *trashAudit) field() string { return a.command + " run=" + a.runID }

func (a *trashAudit) operation(lines ...string) {
	if os.Getenv("MO_NO_OPLOG") == "1" {
		return
	}
	if path, ok := moleLogFile("operations.log"); ok {
		a.note(appendLogLines(path, lines...))
	}
}

func stamp() string { return time.Now().Format("2006-01-02 15:04:05") }

func (a *trashAudit) begin() {
	a.operation("", fmt.Sprintf("# ========== %s session started at %s ==========", a.field(), stamp()))
}

// record logs one file. The failure detail is a fixed word, never the error
// text, which can carry a path.
func (a *trashAudit) record(path string, size int64, err error) {
	var line, status string
	if err == nil {
		line = fmt.Sprintf("[%s] [%s] TRASHED %s", stamp(), a.field(), escapeLogValue(path))
		if size > 0 {
			line += " (" + logSizeText(size) + ")"
		}
		status = "ok"
		a.items++
		a.bytes += max(size, 0)
	} else {
		reason := "trash-failed"
		if errors.Is(err, os.ErrPermission) {
			reason = "permission denied"
		}
		line = fmt.Sprintf("[%s] [%s] FAILED %s (%s)", stamp(), a.field(), escapeLogValue(path), reason)
		status = "trash-failed"
	}
	a.operation(line)

	logPath := os.Getenv("MOLE_DELETE_LOG")
	if logPath == "" {
		var ok bool
		if logPath, ok = moleLogFile("deletions.log"); !ok {
			return
		}
	}
	row := strings.Join([]string{
		time.Now().Format("2006-01-02T15:04:05-0700"),
		"trash",
		fmt.Sprintf("%d", (max(size, 0)+1023)/1024),
		status,
		escapeLogValue(path),
	}, "\t")
	a.note(appendLogLines(logPath, row))
}

func (a *trashAudit) end() {
	a.operation(fmt.Sprintf("# ========== %s session ended at %s, %d items, %s ==========",
		a.field(), stamp(), a.items, logSizeText(a.bytes)))
}
