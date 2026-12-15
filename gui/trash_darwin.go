//go:build darwin

package main

/*
#cgo CFLAGS: -x objective-c -fobjc-arc
#cgo LDFLAGS: -framework Foundation
#import <Foundation/Foundation.h>
#include <stdlib.h>
#include <string.h>

// Moves one item to the user's Trash through the system API (the same thing
// Finder's "Move to Trash" does). Returns NULL on success, or an error message
// the caller frees.
static char *molelab_trash(const char *path) {
	@autoreleasepool {
		NSURL *url = [NSURL fileURLWithPath:[NSString stringWithUTF8String:path]];
		NSError *error = nil;
		if ([[NSFileManager defaultManager] trashItemAtURL:url resultingItemURL:nil error:&error]) {
			return NULL;
		}
		const char *msg = error ? [[error localizedDescription] UTF8String] : "unknown error";
		return strdup(msg ? msg : "unknown error");
	}
}
*/
import "C"

import (
	"errors"
	"unsafe"
)

func moveToTrash(path string) error {
	cPath := C.CString(path)
	defer C.free(unsafe.Pointer(cPath))
	if msg := C.molelab_trash(cPath); msg != nil {
		defer C.free(unsafe.Pointer(msg))
		return errors.New(C.GoString(msg))
	}
	return nil
}
