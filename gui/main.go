package main

import (
	"embed"
	"os/exec"
	"strings"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/mac"
)

//go:embed all:frontend/dist
var assets embed.FS

// windowBackground matches the system appearance so the window does not flash
// the wrong colour before the page loads.
func windowBackground() *options.RGBA {
	out, _ := exec.Command("/usr/bin/defaults", "read", "-g", "AppleInterfaceStyle").Output()
	if strings.TrimSpace(string(out)) == "Dark" {
		return &options.RGBA{R: 28, G: 28, B: 30, A: 1}
	}
	return &options.RGBA{R: 255, G: 255, B: 255, A: 1}
}

func main() {
	// Create an instance of the app structure
	app := NewApp()

	// Create application with options
	err := wails.Run(&options.App{
		Title:     "MoleLab",
		Width:     1180,
		Height:    780,
		MinWidth:  940,
		MinHeight: 600,
		AssetServer: &assetserver.Options{
			Assets: assets,
		},
		BackgroundColour: windowBackground(),
		// Closing the window keeps MoleLab in the menu bar; quit with ⌘Q or
		// from the menu bar panel.
		HideWindowOnClose: true,
		// The page draws under the title bar, so the top of the window follows
		// the app theme instead of the system appearance.
		Mac:        &mac.Options{TitleBar: mac.TitleBarHiddenInset()},
		OnStartup:  app.startup,
		OnShutdown: app.shutdown,
		Bind: []interface{}{
			app,
		},
	})

	if err != nil {
		println("Error:", err.Error())
	}
}
