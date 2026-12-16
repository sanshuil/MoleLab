//go:build darwin

package main

/*
#cgo CFLAGS: -x objective-c -fobjc-arc
#cgo LDFLAGS: -framework Foundation -framework AppKit
#import <AppKit/AppKit.h>
#include <stdlib.h>
#include <string.h>

// Renders the Finder icon of one bundle as a PNG of size x size pixels.
// Returns NULL when there is no icon; the caller frees the buffer.
static void *molelab_icon_png(const char *path, int size, int *outLen) {
	@autoreleasepool {
		*outLen = 0;
		NSString *p = [NSString stringWithUTF8String:path];
		NSImage *img = [[NSWorkspace sharedWorkspace] iconForFile:p];
		if (img == nil) return NULL;
		NSBitmapImageRep *rep = [[NSBitmapImageRep alloc]
			initWithBitmapDataPlanes:NULL pixelsWide:size pixelsHigh:size
			bitsPerSample:8 samplesPerPixel:4 hasAlpha:YES isPlanar:NO
			colorSpaceName:NSDeviceRGBColorSpace bytesPerRow:0 bitsPerPixel:0];
		if (rep == nil) return NULL;
		NSGraphicsContext *ctx = [NSGraphicsContext graphicsContextWithBitmapImageRep:rep];
		if (ctx == nil) return NULL;
		[NSGraphicsContext saveGraphicsState];
		[NSGraphicsContext setCurrentContext:ctx];
		[img drawInRect:NSMakeRect(0, 0, size, size) fromRect:NSZeroRect
			operation:NSCompositingOperationCopy fraction:1.0];
		[ctx flushGraphics];
		[NSGraphicsContext restoreGraphicsState];
		NSData *png = [rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
		if (png == nil || png.length == 0) return NULL;
		void *buf = malloc(png.length);
		if (buf == NULL) return NULL;
		memcpy(buf, png.bytes, png.length);
		*outLen = (int)png.length;
		return buf;
	}
}

// Bundle identifier from the bundle's Info.plist, or NULL.
static char *molelab_bundle_id(const char *path) {
	@autoreleasepool {
		NSBundle *b = [NSBundle bundleWithPath:[NSString stringWithUTF8String:path]];
		NSString *bid = b.bundleIdentifier;
		if (bid == nil) return NULL;
		return strdup(bid.UTF8String);
	}
}

// Newline-separated bundle paths of the running applications.
static char *molelab_running_apps(void) {
	@autoreleasepool {
		NSMutableArray *paths = [NSMutableArray array];
		for (NSRunningApplication *app in [[NSWorkspace sharedWorkspace] runningApplications]) {
			NSString *p = app.bundleURL.path;
			if (p != nil) [paths addObject:p];
		}
		return strdup([[paths componentsJoinedByString:@"\n"] UTF8String]);
	}
}
*/
import "C"

import (
	"strings"
	"unsafe"
)

func appIconPNG(path string, size int) []byte {
	cPath := C.CString(path)
	defer C.free(unsafe.Pointer(cPath))
	var n C.int
	buf := C.molelab_icon_png(cPath, C.int(size), &n)
	if buf == nil {
		return nil
	}
	defer C.free(buf)
	return C.GoBytes(buf, n)
}

func appBundleID(path string) string {
	cPath := C.CString(path)
	defer C.free(unsafe.Pointer(cPath))
	s := C.molelab_bundle_id(cPath)
	if s == nil {
		return ""
	}
	defer C.free(unsafe.Pointer(s))
	return C.GoString(s)
}

func runningAppPaths() map[string]bool {
	s := C.molelab_running_apps()
	if s == nil {
		return nil
	}
	defer C.free(unsafe.Pointer(s))
	out := map[string]bool{}
	for _, p := range strings.Split(C.GoString(s), "\n") {
		if p != "" {
			out[strings.TrimSuffix(p, "/")] = true
		}
	}
	return out
}
