//go:build darwin

package main

/*
#cgo LDFLAGS: -framework Cocoa -framework WebKit
#include <stdlib.h>

void molelab_bar_start(const char *html);
void molelab_bar_title(const char *title);
void molelab_bar_eval(const char *js);
void molelab_bar_resize(int height);
void molelab_bar_close(void);
void molelab_bar_stop(void);
*/
import "C"

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"os"
	"sync"
	"time"
	"unsafe"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

//go:embed menubar/popover.html
var popoverHTML string

// noMenuBarEnv turns the menu bar item off.
const noMenuBarEnv = "MOLELAB_NO_MENUBAR"

var (
	barApp  *App
	barMu   sync.Mutex
	barStop chan struct{} // non-nil while the item is shown
)

// menuPages are the main-window pages the panel may open.
var menuPages = map[string]bool{"status": true, "process": true, "clean": true, "analyze": true, "uninstall": true, "wechat": true}

func withCString(s string, fn func(*C.char)) {
	cs := C.CString(s)
	defer C.free(unsafe.Pointer(cs))
	fn(cs)
}

// startMenuBar adds the menu bar item and keeps its memory figure fresh.
// It does nothing when the item is off in settings or already shown.
func (a *App) startMenuBar() {
	if !menuBarEnabled() || a.ctx == nil {
		return
	}
	barMu.Lock()
	if barStop != nil {
		barMu.Unlock()
		return
	}
	stop := make(chan struct{})
	barStop = stop
	barApp = a
	barMu.Unlock()
	withCString(popoverHTML, func(c *C.char) { C.molelab_bar_start(c) })
	go func() {
		tick := time.NewTicker(15 * time.Second)
		defer tick.Stop()
		for {
			if total, used := memoryUsage(); total > 0 {
				withCString(fmt.Sprintf("%d%%", used*100/total), func(c *C.char) { C.molelab_bar_title(c) })
			}
			select {
			case <-a.ctx.Done():
				return
			case <-stop:
				return
			case <-tick.C:
			}
		}
	}()
}

// stopMenuBar removes the menu bar item and its panel.
func (a *App) stopMenuBar() {
	barMu.Lock()
	stop := barStop
	barStop = nil
	barMu.Unlock()
	if stop == nil {
		return
	}
	close(stop)
	C.molelab_bar_stop()
}

func (a *App) pushSnapshot(s MemSnapshot) {
	data, err := json.Marshal(s)
	if err != nil {
		return
	}
	withCString("window.recv && window.recv("+string(data)+")", func(c *C.char) { C.molelab_bar_eval(c) })
}

type menuMessage struct {
	Op    string    `json:"op"`
	Items []MemProc `json:"items"`
	H     int       `json:"h"`
	App   string    `json:"app"`
	Force bool      `json:"force"`
	Page  string    `json:"page"`
}

func (a *App) handleMenu(raw string) {
	var m menuMessage
	if json.Unmarshal([]byte(raw), &m) != nil {
		return
	}
	switch m.Op {
	case "ready":
		fmt.Fprintln(os.Stderr, "menubar: panel ready")
		a.pushSnapshot(a.memSnapshot())
	case "refresh":
		a.pushSnapshot(a.memSnapshot())
	case "end":
		ended, err := a.endCleanable(m.Items)
		if ended > 0 {
			time.Sleep(700 * time.Millisecond) // let them exit before re-reading
		}
		s := a.memSnapshot()
		s.Ended = ended
		if err != nil {
			s.Error = err.Error()
		}
		a.pushSnapshot(s)
	case "quit":
		// An app row: QuitApp regroups by name and skips protected processes.
		n, err := a.QuitApp(m.App, m.Force)
		if n > 0 {
			time.Sleep(900 * time.Millisecond)
		}
		s := a.memSnapshot()
		s.Ended = n
		if err != nil {
			s.Error = err.Error()
		}
		a.pushSnapshot(s)
	case "nav":
		if !menuPages[m.Page] {
			return
		}
		C.molelab_bar_close()
		runtime.WindowShow(a.ctx)
		runtime.EventsEmit(a.ctx, "nav", m.Page)
		if m.Page == "process" && m.App != "" {
			runtime.EventsEmit(a.ctx, "process:filter", m.App)
		}
	case "resize":
		if m.H < 160 {
			m.H = 160
		}
		if m.H > 760 {
			m.H = 760
		}
		C.molelab_bar_resize(C.int(m.H))
	case "open":
		C.molelab_bar_close()
		runtime.WindowShow(a.ctx)
		runtime.EventsEmit(a.ctx, "nav", "process")
	case "exit":
		runtime.Quit(a.ctx)
	}
}

//export molelabMenuMessage
func molelabMenuMessage(msg *C.char) {
	raw := C.GoString(msg)
	if barApp != nil {
		go barApp.handleMenu(raw)
	}
}
