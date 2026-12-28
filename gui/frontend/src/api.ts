import * as Go from '../wailsjs/go/main/App'
import {BrowserOpenURL, ClipboardSetText, EventsOn} from '../wailsjs/runtime/runtime'

export type TaskKind = 'clean' | 'uninstall' | 'optimize' | 'purge' | 'update'

export interface Task {
    kind: TaskKind
    arg: string
    dryRun: boolean
    title: string
}

export interface Config {
    root: string
    home: string
    safeMode: boolean
    forced: boolean
    error: string
}

export interface AnalyzeEntry {
    name: string
    path: string
    size: number
    is_dir: boolean
    cleanable?: boolean
    last_access?: string
}

export interface AnalyzeResult {
    path: string
    scan_status: string
    entries: AnalyzeEntry[] | null
    large_files?: { name: string; path: string; size: number }[]
    total_size: number
    total_files?: number
    duration_ms: number
}

export interface AppRow {
    name: string
    bundle_id: string
    source: string
    uninstall_name: string
    path: string
    size: string
}

export interface AppUsage {
    lastUsed: number      // Unix seconds, 0 = no record
    running: boolean
    weekSeconds: number   // foreground time in the last 7 days (Screen Time)
    source: '' | 'running' | 'screentime' | 'spotlight'
}

export interface AppsUsage {
    apps: Record<string, AppUsage>
    screenTime: boolean   // false: Screen Time database unreadable (no Full Disk Access)
    since: number
}

export interface UninstallPreview {
    command: string
    total: string
    apps: { name: string; size: string }[] | null
    sections: { title: string; kept: boolean; items: { path: string; size: string }[] }[]
    notes: string[]
    output: string
}

export interface CleanPreview {
    output: string
    sections: { name: string; items: { path: string; size: string }[] }[] | null
    total: string
    count: string
    listFile: string
}

export interface WeChatFile {
    path: string
    size: number
    mtime: number
    kind: 'image' | 'video' | 'cover' | 'file' | 'other'
    ext: string
    chat: string
    account: string
}

export interface WeChatScan {
    base: string
    accounts: string[] | null
    files: WeChatFile[]
    running: boolean
    unread: number
    others: { name: string, size: number, note: string }[] | null
}

export interface WeChatAccess {
    base: string
    granted: boolean
    installed: boolean
    reason: string
}

export interface DupGroup {
    hash: string
    size: number
    paths: string[]
}

export interface TrashResult {
    dryRun: boolean
    count: number
    bytes: number
    failed: string[]
    kept: number
    logFailed: boolean
}

export interface ProcInfo {
    pid: number
    ppid: number
    uid: number
    rss: number
    cpu: number
    name: string
    path: string
    protected: string
}

export type LeftoverKind = 'cache' | 'own' | 'personal' | 'system'

export interface LeftoverItem {
    path: string
    kind: LeftoverKind
    size: number // -1 when not measured
    selected: boolean
}

export interface LeftoverReport {
    id: string
    appName: string
    bundleId: string
    appPath: string
    trashPath: string
    removedAt: string
    items: LeftoverItem[]
    total: number
    status: 'pending' | 'done'
    result?: TrashResult
}

export interface AppWatchState {
    enabled: boolean
    notify: boolean
    available: boolean
    watching: number
    error: string
}

export interface AppInfo {
    version: string
    moleVersion: string
    moleSource: string
    menuBar: boolean
}

export interface UpdateInfo {
    current: string
    latest: string
    newer: boolean
    url: string
    published: string
    notes: string
    mole: {
        current: string
        latest: string
        newer: boolean
        url: string
        published: string
        error: string
    }
}

export const api = {
    appInfo: () => Go.GetAppInfo() as Promise<AppInfo>,
    checkUpdate: () => Go.CheckUpdate() as Promise<UpdateInfo>,
    setMenuBar: (on: boolean) => Go.SetMenuBar(on) as Promise<AppInfo>,
    openURL: (url: string) => BrowserOpenURL(url),
    getAppWatch: () => Go.GetAppWatch() as unknown as Promise<AppWatchState>,
    setAppWatch: (on: boolean) => Go.SetAppWatch(on) as unknown as Promise<AppWatchState>,
    openNotificationSettings: () => Go.OpenNotificationSettings(),
    leftoverReports: async () => (await Go.LeftoverReports() ?? []) as unknown as LeftoverReport[],
    dismissLeftovers: (id: string) => Go.DismissLeftovers(id),
    trashLeftovers: (id: string, paths: string[]) => Go.TrashLeftovers(id, paths) as unknown as Promise<TrashResult>,
    wechatAccess: () => Go.WeChatAccess() as unknown as Promise<WeChatAccess>,
    openPrivacySettings: () => Go.OpenPrivacySettings(),
    wechatScan: () => Go.WeChatScan() as unknown as Promise<WeChatScan>,
    wechatDups: async (minSize: number) => (await Go.WeChatDuplicates(minSize) ?? []) as DupGroup[],
    wechatTrash: (paths: string[]) => Go.WeChatTrash(paths) as unknown as Promise<TrashResult>,
    wechatAliases: () => Go.WeChatAliases() as Promise<Record<string, string>>,
    setWechatAlias: (chat: string, name: string) => Go.SetWeChatAlias(chat, name),
    revealWechat: (path: string) => Go.RevealWeChatFile(path),
    previewWechat: (path: string) => Go.PreviewWeChatFile(path),
    processes: async () => (await Go.ListProcesses() ?? []) as ProcInfo[],
    quitProcess: (pid: number, name: string, force: boolean) => Go.QuitProcess(pid, name, force),
    quitApp: (app: string, force: boolean) => Go.QuitApp(app, force) as Promise<number>,
    copy: (text: string) => ClipboardSetText(text),
    config: () => Go.GetConfig() as Promise<Config>,
    setSafeMode: (on: boolean) => Go.SetSafeMode(on),
    status: async () => JSON.parse(await Go.GetStatus()),
    analyze: async (path: string) => JSON.parse(await Go.Analyze(path)) as AnalyzeResult,
    apps: async () => JSON.parse(await Go.ListApps()) as AppRow[],
    appsUsage: async (paths: string[]) => (await Go.AppsUsage(paths)) as unknown as AppsUsage,
    appIcons: async (paths: string[]) => (await Go.AppIcons(paths) ?? {}) as Record<string, string>,
    appsPresent: async (paths: string[]) => (await Go.AppsPresent(paths) ?? {}) as Record<string, boolean>,
    previewUninstall: (name: string) => Go.PreviewUninstall(name) as unknown as Promise<UninstallPreview>,
    history: async (limit: number) => JSON.parse(await Go.History(limit)),
    previewClean: () => Go.PreviewClean() as Promise<CleanPreview>,
    cancelJob: (name: string) => Go.CancelJob(name),
    reveal: (path: string) => Go.RevealInFinder(path),
    termStart: (t: Task, cols: number, rows: number) => Go.TermStart(t.kind, t.arg, t.dryRun, cols, rows),
    termWrite: (id: number, data: string) => Go.TermWrite(id, data),
    termResize: (id: number, cols: number, rows: number) => Go.TermResize(id, cols, rows),
    termStop: (id: number) => Go.TermStop(id),
    on: EventsOn,
}

export function errText(e: unknown): string {
    if (typeof e === 'string') return e
    if (e instanceof Error) return e.message
    return String(e)
}

// Mole reports disk sizes in SI units (as Finder does) and memory in binary
// units; `base` follows that split.
export function bytes(n: number | undefined | null, base: 1000 | 1024 = 1000): string {
    if (n == null || !isFinite(n) || n < 0) return '--'
    const units = ['B', 'KB', 'MB', 'GB', 'TB']
    let i = 0
    let v = n
    while (v >= base && i < units.length - 1) {
        v /= base
        i++
    }
    return `${v >= 100 || i === 0 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`
}

export function pct(n: number | undefined | null): string {
    if (n == null || !isFinite(n)) return '--'
    return `${n.toFixed(0)}%`
}
