//go:build darwin

package main

/*
#cgo CFLAGS: -x objective-c -fobjc-arc
#cgo LDFLAGS: -framework AppKit
#import <AppKit/AppKit.h>

// Asks a running GUI app to quit the way the Dock's "Quit" does, so it can
// save work or ask first. Returns 0 when the pid is not a GUI app.
static int molelab_app_terminate(int pid) {
	@autoreleasepool {
		NSRunningApplication *app = [NSRunningApplication runningApplicationWithProcessIdentifier:(pid_t)pid];
		if (app == nil || app.activationPolicy == NSApplicationActivationPolicyProhibited) {
			return 0;
		}
		return [app terminate] ? 1 : 0;
	}
}
*/
import "C"

func init() {
	gracefulQuit = func(pid int) bool { return C.molelab_app_terminate(C.int(pid)) == 1 }
}
