export namespace main {
	
	export class AppInfo {
	    version: string;
	    moleVersion: string;
	    moleSource: string;
	    menuBar: boolean;
	
	    static createFrom(source: any = {}) {
	        return new AppInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.version = source["version"];
	        this.moleVersion = source["moleVersion"];
	        this.moleSource = source["moleSource"];
	        this.menuBar = source["menuBar"];
	    }
	}
	export class AppUsage {
	    lastUsed: number;
	    running: boolean;
	    weekSeconds: number;
	    source: string;
	
	    static createFrom(source: any = {}) {
	        return new AppUsage(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.lastUsed = source["lastUsed"];
	        this.running = source["running"];
	        this.weekSeconds = source["weekSeconds"];
	        this.source = source["source"];
	    }
	}
	export class AppWatchState {
	    enabled: boolean;
	    notify: boolean;
	    available: boolean;
	    watching: number;
	    error: string;
	
	    static createFrom(source: any = {}) {
	        return new AppWatchState(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.enabled = source["enabled"];
	        this.notify = source["notify"];
	        this.available = source["available"];
	        this.watching = source["watching"];
	        this.error = source["error"];
	    }
	}
	export class AppsUsageResult {
	    apps: Record<string, AppUsage>;
	    screenTime: boolean;
	    since: number;
	
	    static createFrom(source: any = {}) {
	        return new AppsUsageResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.apps = this.convertValues(source["apps"], AppUsage, true);
	        this.screenTime = source["screenTime"];
	        this.since = source["since"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class CleanItem {
	    path: string;
	    size: string;
	
	    static createFrom(source: any = {}) {
	        return new CleanItem(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.size = source["size"];
	    }
	}
	export class CleanSection {
	    name: string;
	    items: CleanItem[];
	
	    static createFrom(source: any = {}) {
	        return new CleanSection(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.items = this.convertValues(source["items"], CleanItem);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class CleanPreview {
	    output: string;
	    sections: CleanSection[];
	    total: string;
	    count: string;
	    listFile: string;
	
	    static createFrom(source: any = {}) {
	        return new CleanPreview(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.output = source["output"];
	        this.sections = this.convertValues(source["sections"], CleanSection);
	        this.total = source["total"];
	        this.count = source["count"];
	        this.listFile = source["listFile"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	export class Config {
	    root: string;
	    home: string;
	    safeMode: boolean;
	    forced: boolean;
	    error: string;
	
	    static createFrom(source: any = {}) {
	        return new Config(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.root = source["root"];
	        this.home = source["home"];
	        this.safeMode = source["safeMode"];
	        this.forced = source["forced"];
	        this.error = source["error"];
	    }
	}
	export class DupGroup {
	    hash: string;
	    size: number;
	    paths: string[];
	
	    static createFrom(source: any = {}) {
	        return new DupGroup(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.hash = source["hash"];
	        this.size = source["size"];
	        this.paths = source["paths"];
	    }
	}
	export class LeftoverItem {
	    path: string;
	    kind: string;
	    size: number;
	    selected: boolean;
	
	    static createFrom(source: any = {}) {
	        return new LeftoverItem(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.kind = source["kind"];
	        this.size = source["size"];
	        this.selected = source["selected"];
	    }
	}
	export class TrashResult {
	    dryRun: boolean;
	    count: number;
	    bytes: number;
	    failed: string[];
	    kept: number;
	    logFailed: boolean;
	
	    static createFrom(source: any = {}) {
	        return new TrashResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.dryRun = source["dryRun"];
	        this.count = source["count"];
	        this.bytes = source["bytes"];
	        this.failed = source["failed"];
	        this.kept = source["kept"];
	        this.logFailed = source["logFailed"];
	    }
	}
	export class LeftoverReport {
	    id: string;
	    appName: string;
	    bundleId: string;
	    appPath: string;
	    trashPath: string;
	    removedAt: string;
	    items: LeftoverItem[];
	    total: number;
	    status: string;
	    result?: TrashResult;
	
	    static createFrom(source: any = {}) {
	        return new LeftoverReport(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.appName = source["appName"];
	        this.bundleId = source["bundleId"];
	        this.appPath = source["appPath"];
	        this.trashPath = source["trashPath"];
	        this.removedAt = source["removedAt"];
	        this.items = this.convertValues(source["items"], LeftoverItem);
	        this.total = source["total"];
	        this.status = source["status"];
	        this.result = this.convertValues(source["result"], TrashResult);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class MoleUpdate {
	    current: string;
	    latest: string;
	    newer: boolean;
	    url: string;
	    published: string;
	    error: string;
	
	    static createFrom(source: any = {}) {
	        return new MoleUpdate(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.current = source["current"];
	        this.latest = source["latest"];
	        this.newer = source["newer"];
	        this.url = source["url"];
	        this.published = source["published"];
	        this.error = source["error"];
	    }
	}
	export class PreviewApp {
	    name: string;
	    size: string;
	
	    static createFrom(source: any = {}) {
	        return new PreviewApp(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.size = source["size"];
	    }
	}
	export class PreviewItem {
	    path: string;
	    size: string;
	
	    static createFrom(source: any = {}) {
	        return new PreviewItem(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.size = source["size"];
	    }
	}
	export class PreviewSection {
	    title: string;
	    kept: boolean;
	    items: PreviewItem[];
	
	    static createFrom(source: any = {}) {
	        return new PreviewSection(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.title = source["title"];
	        this.kept = source["kept"];
	        this.items = this.convertValues(source["items"], PreviewItem);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class ProcInfo {
	    pid: number;
	    ppid: number;
	    uid: number;
	    rss: number;
	    cpu: number;
	    name: string;
	    path: string;
	    protected: string;
	
	    static createFrom(source: any = {}) {
	        return new ProcInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.pid = source["pid"];
	        this.ppid = source["ppid"];
	        this.uid = source["uid"];
	        this.rss = source["rss"];
	        this.cpu = source["cpu"];
	        this.name = source["name"];
	        this.path = source["path"];
	        this.protected = source["protected"];
	    }
	}
	export class TermInfo {
	    id: number;
	    command: string;
	    dryRun: boolean;
	
	    static createFrom(source: any = {}) {
	        return new TermInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.command = source["command"];
	        this.dryRun = source["dryRun"];
	    }
	}
	
	export class UninstallPreview {
	    command: string;
	    total: string;
	    apps: PreviewApp[];
	    sections: PreviewSection[];
	    notes: string[];
	    output: string;
	
	    static createFrom(source: any = {}) {
	        return new UninstallPreview(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.command = source["command"];
	        this.total = source["total"];
	        this.apps = this.convertValues(source["apps"], PreviewApp);
	        this.sections = this.convertValues(source["sections"], PreviewSection);
	        this.notes = source["notes"];
	        this.output = source["output"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class UpdateInfo {
	    current: string;
	    latest: string;
	    newer: boolean;
	    url: string;
	    published: string;
	    notes: string;
	    mole: MoleUpdate;
	
	    static createFrom(source: any = {}) {
	        return new UpdateInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.current = source["current"];
	        this.latest = source["latest"];
	        this.newer = source["newer"];
	        this.url = source["url"];
	        this.published = source["published"];
	        this.notes = source["notes"];
	        this.mole = this.convertValues(source["mole"], MoleUpdate);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class WeChatAccess {
	    base: string;
	    granted: boolean;
	    installed: boolean;
	    reason: string;
	
	    static createFrom(source: any = {}) {
	        return new WeChatAccess(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.base = source["base"];
	        this.granted = source["granted"];
	        this.installed = source["installed"];
	        this.reason = source["reason"];
	    }
	}
	export class WeChatFile {
	    path: string;
	    size: number;
	    mtime: number;
	    kind: string;
	    ext: string;
	    chat: string;
	    account: string;
	
	    static createFrom(source: any = {}) {
	        return new WeChatFile(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.size = source["size"];
	        this.mtime = source["mtime"];
	        this.kind = source["kind"];
	        this.ext = source["ext"];
	        this.chat = source["chat"];
	        this.account = source["account"];
	    }
	}
	export class WeChatOther {
	    name: string;
	    size: number;
	    note: string;
	
	    static createFrom(source: any = {}) {
	        return new WeChatOther(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.size = source["size"];
	        this.note = source["note"];
	    }
	}
	export class WeChatScanResult {
	    base: string;
	    accounts: string[];
	    files: WeChatFile[];
	    running: boolean;
	    unread: number;
	    others: WeChatOther[];
	
	    static createFrom(source: any = {}) {
	        return new WeChatScanResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.base = source["base"];
	        this.accounts = source["accounts"];
	        this.files = this.convertValues(source["files"], WeChatFile);
	        this.running = source["running"];
	        this.unread = source["unread"];
	        this.others = this.convertValues(source["others"], WeChatOther);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}

}

