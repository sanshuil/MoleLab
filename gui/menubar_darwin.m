// Menu bar item with a popover. The popover is a WKWebView showing an
// embedded page; it talks to Go through one script message handler and has no
// network access of its own.
#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>
#include "_cgo_export.h"

@interface MLBar : NSObject <WKScriptMessageHandler, NSPopoverDelegate>
@property(strong) NSStatusItem *item;
@property(strong) NSPopover *popover;
@property(strong) WKWebView *web;
@end

@implementation MLBar

- (void)setup:(NSString *)page {
	self.item = [[NSStatusBar systemStatusBar] statusItemWithLength:NSVariableStatusItemLength];
	NSStatusBarButton *button = self.item.button;
	NSImage *image = [NSImage imageWithSystemSymbolName:@"memorychip" accessibilityDescription:@"MoleLab"];
	if (image) {
		image.template = YES;
		button.image = image;
		button.imagePosition = NSImageLeft;
	} else {
		button.title = @"MoleLab";
	}
	button.toolTip = @"MoleLab 内存";
	button.target = self;
	button.action = @selector(toggle:);

	WKWebViewConfiguration *config = [WKWebViewConfiguration new];
	[config.userContentController addScriptMessageHandler:self name:@"molelab"];
	self.web = [[WKWebView alloc] initWithFrame:NSMakeRect(0, 0, 360, 220) configuration:config];
	[self.web setValue:@NO forKey:@"drawsBackground"];

	NSViewController *controller = [NSViewController new];
	controller.view = self.web;
	self.popover = [NSPopover new];
	self.popover.contentViewController = controller;
	self.popover.contentSize = NSMakeSize(360, 220);
	self.popover.behavior = NSPopoverBehaviorTransient;
	self.popover.delegate = self;

	[self.web loadHTMLString:page baseURL:nil];
}

- (void)toggle:(id)sender {
	if (self.popover.isShown) {
		[self.popover performClose:sender];
		return;
	}
	NSStatusBarButton *button = self.item.button;
	[self.popover showRelativeToRect:button.bounds ofView:button preferredEdge:NSRectEdgeMinY];
	[self.popover.contentViewController.view.window makeKeyWindow];
	[NSApp activateIgnoringOtherApps:YES];
	[self.web evaluateJavaScript:@"window.shown && window.shown()" completionHandler:nil];
}

- (void)popoverDidClose:(NSNotification *)notification {
	[self.web evaluateJavaScript:@"window.hidden && window.hidden()" completionHandler:nil];
}

- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message {
	if ([message.body isKindOfClass:[NSString class]]) {
		molelabMenuMessage((char *)[(NSString *)message.body UTF8String]);
	}
}

@end

static MLBar *bar;

void molelab_bar_start(const char *html) {
	NSString *page = [NSString stringWithUTF8String:html];
	dispatch_async(dispatch_get_main_queue(), ^{
		if (bar) return;
		bar = [MLBar new];
		[bar setup:page];
	});
}

void molelab_bar_title(const char *title) {
	NSString *text = [NSString stringWithUTF8String:title];
	dispatch_async(dispatch_get_main_queue(), ^{
		if (bar) bar.item.button.title = text;
	});
}

void molelab_bar_eval(const char *js) {
	NSString *code = [NSString stringWithUTF8String:js];
	dispatch_async(dispatch_get_main_queue(), ^{
		if (bar) [bar.web evaluateJavaScript:code completionHandler:nil];
	});
}

void molelab_bar_resize(int height) {
	dispatch_async(dispatch_get_main_queue(), ^{
		if (bar) bar.popover.contentSize = NSMakeSize(360, height);
	});
}

void molelab_bar_close(void) {
	dispatch_async(dispatch_get_main_queue(), ^{
		if (bar && bar.popover.isShown) [bar.popover performClose:nil];
	});
}

void molelab_bar_stop(void) {
	dispatch_async(dispatch_get_main_queue(), ^{
		if (!bar) return;
		if (bar.popover.isShown) [bar.popover close];
		// The content controller retains its handler, so drop it or the bar leaks.
		[bar.web.configuration.userContentController removeScriptMessageHandlerForName:@"molelab"];
		[[NSStatusBar systemStatusBar] removeStatusItem:bar.item];
		bar = nil;
	});
}
