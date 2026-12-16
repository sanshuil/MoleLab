import {useEffect, useRef, useState} from 'react'
import {api, AppRow, AppsUsage, AppUsage, bytes, CleanPreview, errText, TaskKind} from './api'
import {Empty, Icon, RevealButton, toast} from './ui'
import {UninstallPreviewDialog} from './UninstallPreview'
import {humanBytes, sizeBytes} from './taskModel'
import {LeftoversPanel} from './LeftoversPanel'

export type RunTask = (kind: TaskKind, arg: string, dryRun: boolean, title: string) => void

interface PageProps {
    safeMode: boolean
    run: RunTask
}

export function RealButton({safeMode, onClick, children, small}: {
    safeMode: boolean; onClick: () => void; children: React.ReactNode; small?: boolean
}) {
    return (
        <button className={small ? 'danger small' : 'danger'} disabled={safeMode} onClick={onClick}
                title={safeMode ? '安全模式开启中，只能预览。在左下角关闭安全模式后才能真实执行。' : ''}>
            {children}
        </button>
    )
}

export function CleanPage({safeMode, run}: PageProps) {
    const [preview, setPreview] = useState<CleanPreview | null>(null)
    const [loading, setLoading] = useState(false)
    const [lines, setLines] = useState<string[]>([])
    const [error, setError] = useState('')
    const [openSection, setOpenSection] = useState<string | null>(null)
    const [showLog, setShowLog] = useState(false)

    useEffect(() => api.on('clean:line', (line: string) => {
        setLines(prev => [...prev.slice(-200), line])
    }), [])

    const scan = async () => {
        setLoading(true)
        setError('')
        setLines([])
        setPreview(null)
        try {
            setPreview(await api.previewClean())
        } catch (e) {
            setError(errText(e))
        } finally {
            setLoading(false)
        }
    }

    const sections = preview?.sections ?? []
    return (
        <div className="page">
            <h1>清理</h1>
            <div className="muted">
                先预览：运行 <code>mo clean --dry-run</code>，只列出可清理项，不删除任何文件。
            </div>
            <div className="row">
                <button className="primary" onClick={scan} disabled={loading}>扫描可清理项（预览）</button>
                {loading && <button onClick={() => api.cancelJob('clean-preview')}>取消</button>}
                <span className="grow"/>
                <RealButton safeMode={safeMode} onClick={() => run('clean', '', false, '清理')}>
                    执行清理…
                </RealButton>
            </div>
            {error && <div className="error">{error}</div>}
            {loading && <pre className="log">{lines.slice(-14).join('\n') || '正在启动…'}</pre>}
            {!preview && !loading && !error && <Empty icon="broom" title="还没有扫描">
                <p>预览会列出 Mole 认为可以安全清理的缓存、日志和临时文件，以及各自的大小。预览不删除任何东西；看过清单再决定是否执行。</p>
            </Empty>}

            {preview && <>
                <div className="summary">
                    可回收 <strong>{preview.total || '0'}</strong> · {preview.count || '0'} 项
                    <span className="muted"> · 系统级缓存需要管理员权限，未包含在预览中</span>
                </div>
                {sections.length === 0 && <div className="muted">没有可清理的项目。</div>}
                {sections.map(s => (
                    <div className="card" key={s.name}>
                        <button className={openSection === s.name ? 'card-head open' : 'card-head'}
                                aria-expanded={openSection === s.name}
                                onClick={() => setOpenSection(openSection === s.name ? null : s.name)}>
                            <Icon name="chevron" size={14}/>
                            <span className="grow">{s.name}</span>
                            <span className="muted">{s.items.length} 项</span>
                        </button>
                        {openSection === s.name && <table className="table">
                            <tbody>
                            {s.items.map(item => (
                                <tr key={item.path}>
                                    <td className="name" title={item.path}>{item.path}</td>
                                    <td className="num">{item.size}</td>
                                    <td className="num act"><RevealButton path={item.path}/></td>
                                </tr>
                            ))}
                            </tbody>
                        </table>}
                    </div>
                ))}
                <div className="row">
                    <button className="small" onClick={() => setShowLog(!showLog)}>
                        {showLog ? '隐藏' : '查看'}完整预览输出
                    </button>
                    <span className="muted">清单文件：{preview.listFile}</span>
                </div>
                {showLog && <pre className="log tall">{preview.output}</pre>}
            </>}
        </div>
    )
}

// sinceText says how long ago an app was last used; 0 means no record.
function sinceText(epoch: number, now: number) {
    if (!epoch) return '无记录'
    const secs = now - epoch
    if (secs < 3600) return '刚刚'
    if (secs < 86400) return `${Math.floor(secs / 3600)} 小时前`
    const days = Math.floor(secs / 86400)
    if (days < 30) return `${days} 天前`
    if (days < 365) return `${Math.floor(days / 30)} 个月前`
    return `${Math.floor(days / 365)} 年前`
}

const SOURCE_TEXT: Record<string, string> = {
    screentime: '来自「屏幕使用时间」的前台记录',
    spotlight: '来自访达记录的上次打开时间',
}

function usageTitle(u?: AppUsage) {
    if (!u) return undefined
    const parts: string[] = []
    if (u.running) parts.push('正在运行')
    if (u.lastUsed) parts.push(`上次使用 ${new Date(u.lastUsed * 1000).toLocaleString()}（${SOURCE_TEXT[u.source] ?? '前台记录'}）`)
    if (u.weekSeconds >= 60) {
        const m = Math.round(u.weekSeconds / 60)
        parts.push(`近 7 天前台使用 ${m >= 60 ? `${(m / 60).toFixed(1)} 小时` : `${m} 分钟`}`)
    }
    return parts.join('\n') || undefined
}

type SortKey = 'name' | 'used' | 'size'

// Matches maxUninstallBatch in commands.go.
const MAX_BATCH = 30

// sortApps orders by one column. Apps without a usage record stay at the
// bottom either way, since their age is unknown rather than old.
function sortApps(list: AppRow[], key: SortKey, desc: boolean, used: (a: AppRow) => number) {
    const dir = desc ? -1 : 1
    return [...list].sort((x, y) => {
        if (key === 'used') {
            const ux = used(x), uy = used(y)
            if (!ux || !uy) return ux ? -1 : uy ? 1 : x.name.localeCompare(y.name)
            return (ux - uy) * dir
        }
        if (key === 'size') return (sizeBytes(x.size) - sizeBytes(y.size)) * dir
        return x.name.localeCompare(y.name, 'zh') * dir
    })
}

export function UninstallPage({safeMode, run, active}: PageProps & { active: boolean }) {
    const [apps, setApps] = useState<AppRow[] | null>(null)
    const loaded = useRef(false)
    const [loading, setLoading] = useState(false)
    const [error, setError] = useState('')
    const [query, setQuery] = useState('')
    const [usage, setUsage] = useState<AppsUsage | null>(null)
    const [icons, setIcons] = useState<Record<string, string>>({})
    const [idleDays, setIdleDays] = useState(0)

    const [previewing, setPreviewing] = useState<AppRow[] | null>(null)
    const [sort, setSort] = useState<{ key: SortKey; desc: boolean } | null>(null)
    const [selected, setSelected] = useState<Set<string>>(() => new Set())
    const appsRef = useRef<AppRow[] | null>(null)
    appsRef.current = apps

    const load = async () => {
        setLoading(true)
        setError('')
        try {
            const list = await api.apps()
            setApps(list)
            // Usage (running apps, Screen Time, Spotlight) and icons are second
            // read-only passes. A refresh keeps the old values on screen.
            const paths = list.map(a => a.path)
            if (!appsRef.current) setUsage(null)
            api.appsUsage(paths).then(setUsage).catch(() => setUsage({apps: {}, screenTime: false, since: 0}))
            api.appIcons(paths).then(setIcons).catch(() => {})
        } catch (e) {
            setError(errText(e))
        } finally {
            setLoading(false)
        }
    }

    // Drops apps whose bundle is gone. It only stats paths, so it runs on
    // every visit and window focus without re-running `mo uninstall --list`.
    const prune = async () => {
        const list = appsRef.current
        if (!list?.length) return
        try {
            const present = await api.appsPresent(list.map(a => a.path))
            const gone = list.filter(a => present[a.path] === false)
            if (!gone.length) return
            setApps(cur => cur && cur.filter(a => present[a.path] !== false))
            toast(gone.length === 1 ? `“${gone[0].name}” 已不在，已从列表移除` : `${gone.length} 个应用已不在，已从列表移除`)
        } catch {
            // The full refresh below still runs.
        }
    }

    // Forget selections for apps that are gone (uninstalled or moved).
    useEffect(() => {
        if (!apps) return
        const have = new Set(apps.map(a => a.path))
        setSelected(cur => [...cur].every(p => have.has(p)) ? cur : new Set([...cur].filter(p => have.has(p))))
    }, [apps])

    // `mo uninstall --list` only reads, so the list loads on the first visit.
    useEffect(() => {
        if (active && !loaded.current) {
            loaded.current = true
            load()
        } else if (active) {
            prune()
        }
    }, [active])

    // A finished uninstall, or an app added or removed in /Applications while
    // the removal watch runs: drop the gone rows now, then reload the list
    // once things settle so sizes and new apps are right too.
    useEffect(() => {
        let timer: number | undefined
        const off = api.on('apps:changed', () => {
            if (!appsRef.current) return
            prune()
            window.clearTimeout(timer)
            timer = window.setTimeout(load, 1500)
        })
        const onFocus = () => prune()
        window.addEventListener('focus', onFocus)
        return () => {
            off()
            window.clearTimeout(timer)
            window.removeEventListener('focus', onFocus)
        }
    }, [])

    const q = query.trim().toLowerCase()
    const matched = (apps ?? []).filter(a => !q || a.name.toLowerCase().includes(q) || a.bundle_id.toLowerCase().includes(q))
    const now = Date.now() / 1000
    const info = (a: AppRow): AppUsage | undefined => usage?.apps[a.path]
    // A running app counts as used now.
    const used = (a: AppRow) => info(a)?.running ? now : (info(a)?.lastUsed ?? 0)
    const lastUsed = usage
    // Apps without a record are kept out of the idle view rather than guessed.
    const noRecord = idleDays && lastUsed ? matched.filter(a => !used(a)).length : 0
    const filtered = idleDays && lastUsed
        ? matched.filter(a => used(a) > 0 && now - used(a) >= idleDays * 86400)
        : matched
    // The idle view lists the longest-unused first unless a column is chosen.
    const order = sort ?? (idleDays ? {key: 'used' as SortKey, desc: false} : null)
    const shown = order ? sortApps(filtered, order.key, order.desc, used) : filtered
    const toggleSort = (key: SortKey) => setSort(cur =>
        cur?.key === key ? {key, desc: !cur.desc} : {key, desc: key !== 'name'})
    const arrow = (key: SortKey) => order?.key === key ? (order.desc ? ' ↓' : ' ↑') : ''

    const picked = (apps ?? []).filter(a => selected.has(a.path))
    const toggle = (a: AppRow) => setSelected(cur => {
        const next = new Set(cur)
        if (next.has(a.path)) next.delete(a.path)
        else next.add(a.path)
        return next
    })
    const allShown = shown.length > 0 && shown.every(a => selected.has(a.path))
    const toggleAll = () => setSelected(cur => {
        const next = new Set(cur)
        shown.forEach(a => allShown ? next.delete(a.path) : next.add(a.path))
        return next
    })
    const uninstall = (list: AppRow[]) => {
        if (list.length > MAX_BATCH) {
            toast(`一次最多卸载 ${MAX_BATCH} 个应用`)
            return
        }
        run('uninstall', list.map(a => a.uninstall_name).join('\n'), false,
            list.length === 1 ? `卸载 ${list[0].name}` : `卸载 ${list.length} 个应用`)
    }
    return (
        <div className="page">
            <h1>卸载应用</h1>
            <div className="muted">
                列表来自 <code>mo uninstall --list</code>（只读），卸载后会自动更新。「预览卸载」只列出会移除什么；真实卸载默认进废纸篓，可恢复。
            </div>
            <LeftoversPanel safeMode={safeMode} active={active}/>
            <div className="row">
                <button className="primary" onClick={load} disabled={loading}>
                    {loading && apps ? '正在刷新…' : apps ? '刷新应用列表' : '读取应用列表'}
                </button>
                <input className="grow" placeholder="搜索名称或 Bundle ID" value={query}
                       onChange={e => setQuery(e.target.value)}/>
                <select className={idleDays ? 'pill on' : 'pill'} value={idleDays} disabled={!apps}
                        onChange={e => setIdleDays(Number(e.target.value))} title="按上次打开时间筛选，最久未用的排在前面">
                    <option value={0}>全部应用</option>
                    <option value={30}>1 个月以上未用</option>
                    <option value={90}>3 个月以上未用</option>
                    <option value={180}>半年以上未用</option>
                    <option value={365}>1 年以上未用</option>
                </select>
            </div>
            {loading && !apps && <div className="muted">正在读取已安装的应用…</div>}
            {apps && <div className="muted">
                {q || idleDays ? `${shown.length} / ${apps.length}` : apps.length} 个应用
                {idleDays > 0 && !lastUsed && ' · 正在读取上次使用时间…'}
                {noRecord > 0 && ` · 另有 ${noRecord} 个没有使用记录（系统未记下打开时间），未列入`}
                {usage && !usage.screenTime && ' · 未能读取「屏幕使用时间」记录，上次使用只依据访达打开时间，可能偏旧；在「系统设置 → 隐私与安全性 → 完全磁盘访问权限」中允许 MoleLab 后会更准'}
            </div>}
            {error && <div className="error">{error}</div>}
            {picked.length > 0 && <div className="batch-bar">
                <span>已选 <strong>{picked.length}</strong> 个应用 · 合计约 {humanBytes(picked.reduce((n, a) => n + sizeBytes(a.size), 0))}</span>
                {picked.length > MAX_BATCH && <span className="warn-text">一次最多 {MAX_BATCH} 个</span>}
                <span className="grow"/>
                <button className="linkish" onClick={() => setSelected(new Set())}>清除选择</button>
                <button className="small" disabled={picked.length > MAX_BATCH} onClick={() => setPreviewing(picked)}>预览卸载</button>
                <RealButton safeMode={safeMode} small onClick={() => uninstall(picked)}>卸载 {picked.length} 个…</RealButton>
            </div>}
            {apps && <table className="table">
                <thead>
                <tr>
                    <th className="check">
                        <input type="checkbox" checked={allShown} disabled={!shown.length}
                               aria-label="全选当前列表" onChange={toggleAll}/>
                    </th>
                    <th className="sortable" onClick={() => toggleSort('name')}>应用{arrow('name')}</th>
                    <th>Bundle ID</th>
                    <th>来源</th>
                    <th className="nowrap sortable" onClick={() => toggleSort('used')}
                        title="点按切换：最近使用在前 / 最久未用在前">上次使用{arrow('used')}</th>
                    <th className="num sortable" onClick={() => toggleSort('size')}>大小{arrow('size')}</th>
                    <th/>
                </tr>
                </thead>
                <tbody>
                {shown.map(a => (
                    <tr key={a.path} className={selected.has(a.path) ? 'selected' : ''}>
                        <td className="check">
                            <input type="checkbox" checked={selected.has(a.path)} aria-label={`选择 ${a.name}`}
                                   onChange={() => toggle(a)}/>
                        </td>
                        <td className="name" title={a.path}>
                            <span className="app-cell">
                                {icons[a.path]
                                    ? <img className="app-icon" src={icons[a.path]} alt=""/>
                                    : <span className="app-icon placeholder"/>}
                                {a.name}
                            </span>
                        </td>
                        <td className="name muted">{a.bundle_id}</td>
                        <td>{a.source}</td>
                        <td className="nowrap muted" title={usageTitle(info(a))}>
                            {!usage ? '…' : info(a)?.running
                                ? <span className="running-dot">正在运行</span>
                                : sinceText(used(a), now)}
                        </td>
                        <td className="num">{a.size}</td>
                        <td className="num nowrap">
                            <button className="small"
                                    onClick={() => setPreviewing([a])}>
                                预览卸载
                            </button>
                            {' '}
                            <RealButton safeMode={safeMode} small
                                        onClick={() => uninstall([a])}>
                                卸载…
                            </RealButton>
                        </td>
                    </tr>
                ))}
                {shown.length === 0 && <tr>
                    <td className="muted" colSpan={7}>{apps.length ? '没有匹配的应用' : '没有找到可卸载的应用'}</td>
                </tr>}
                </tbody>
            </table>}
            {previewing && <UninstallPreviewDialog apps={previewing} safeMode={safeMode}
                                                   onClose={() => setPreviewing(null)}
                                                   onUninstall={() => uninstall(previewing)}/>}
        </div>
    )
}

export function MaintainPage({safeMode, run}: PageProps) {
    const tasks: { kind: TaskKind; title: string; desc: string }[] = [
        {
            kind: 'optimize', title: '系统优化',
            desc: '刷新系统缓存与服务、修复安全的维护问题（mo optimize）。部分任务需要管理员权限，会在执行面板里请你用 Touch ID 或密码授权。',
        },
        {
            kind: 'purge', title: '项目构建产物清理',
            desc: '清理旧项目里的 node_modules、target、build 等可重建目录（mo purge）。Mole 会打开勾选菜单（自动切到终端视图），逐项勾选后才会处理。',
        },
    ]
    return (
        <div className="page">
            <h1>维护</h1>
            {tasks.map(t => (
                <div className="card pad" key={t.kind}>
                    <h2>{t.title}</h2>
                    <div className="muted">{t.desc}</div>
                    <div className="row">
                        <button className="primary" onClick={() => run(t.kind, '', true, `${t.title}（预览）`)}>预览</button>
                        <RealButton safeMode={safeMode} onClick={() => run(t.kind, '', false, t.title)}>执行…</RealButton>
                    </div>
                </div>
            ))}
        </div>
    )
}

// Command names as Mole writes them; a "-dry-run" suffix marks a preview.
const COMMANDS: Record<string, string> = {
    clean: '清理', uninstall: '卸载', optimize: '系统优化', purge: '构建产物清理', installer: '安装包清理',
    update: '更新 Mole', remove: '移除 Mole', analyze: '磁盘分析', wechat: '微信文件', touchid: 'Touch ID',
}

function commandLabel(raw: string) {
    const dry = raw.endsWith('-dry-run')
    const base = dry ? raw.slice(0, -'-dry-run'.length) : raw
    return <>{COMMANDS[base] ?? base}{dry && <span className="badge">预览</span>}</>
}

function actionsLabel(a: any) {
    const parts: [string, number | undefined, string?][] = [
        ['移除', a?.removed], ['进废纸篓', a?.trashed], ['重建', a?.rebuilt], ['跳过', a?.skipped], ['失败', a?.failed, 'fail'],
    ]
    const shown = parts.filter(([, n]) => n)
    if (!shown.length) return <span className="muted">--</span>
    return <>{shown.map(([label, n, cls], i) => (
        <span key={label} className={cls}>{i ? ' · ' : ''}{label} {n}</span>
    ))}</>
}

const DELETE_STATUS: Record<string, string> = {
    'ok': '完成', 'dry-run': '仅预览', 'trash-failed': '移入废纸篓失败', 'rejected': '已拒绝',
    'privacy-denied': '没有权限', 'identity-changed': '文件已变化，未处理', 'mutable-parent': '路径不安全，未处理',
}
const DELETE_FAILED = new Set(['trash-failed', 'rejected', 'privacy-denied', 'identity-changed', 'mutable-parent',
    'invalid-mode', 'failed'])
const DELETE_MODE: Record<string, string> = {permanent: '直接删除', trash: '废纸篓'}

export function HistoryPage({active}: { active: boolean }) {
    const [data, setData] = useState<any>(null)
    const [error, setError] = useState('')

    const load = async () => {
        setError('')
        try {
            setData(await api.history(50))
        } catch (e) {
            setError(errText(e))
        }
    }
    // Re-read on every visit: a clean or a WeChat cleanup may have just run.
    useEffect(() => {
        if (active) load()
    }, [active])

    const sessions: any[] = data?.sessions ?? []
    const deletions: any[] = data?.deletions ?? []
    return (
        <div className="page">
            <h1>操作历史</h1>
            <div className="row">
                <button onClick={load}>刷新</button>
                {data?.logs && <span className="muted">日志：{data.logs.operations}</span>}
            </div>
            {error && <div className="error">{error}</div>}
            <h2>会话</h2>
            {sessions.length === 0 ? <div className="muted">暂无记录</div> : <table className="table">
                <thead>
                <tr>
                    <th>命令</th>
                    <th>开始</th>
                    <th className="num">项目</th>
                    <th className="num">大小</th>
                    <th>结果</th>
                </tr>
                </thead>
                <tbody>
                {sessions.map((s, i) => (
                    <tr key={i}>
                        <td className="nowrap">{commandLabel(String(s.command ?? ''))}</td>
                        <td className="nowrap">{s.started_at}</td>
                        <td className="num">{s.items}</td>
                        <td className="num">{s.size}</td>
                        <td className="nowrap">{actionsLabel(s.actions)}</td>
                    </tr>
                ))}
                </tbody>
            </table>}
            <h2>删除记录</h2>
            {deletions.length === 0 ? <div className="muted">暂无记录</div> : <table className="table">
                <thead>
                <tr>
                    <th>时间</th>
                    <th>方式</th>
                    <th>状态</th>
                    <th className="num">大小</th>
                    <th>路径</th>
                </tr>
                </thead>
                <tbody>
                {deletions.map((d, i) => (
                    <tr key={i}>
                        <td className="nowrap">{d.timestamp}</td>
                        <td className="nowrap">{DELETE_MODE[d.mode] ?? d.mode}</td>
                        <td className={DELETE_FAILED.has(d.status) ? 'nowrap fail' : 'nowrap'}>
                            {DELETE_STATUS[d.status] ?? d.status}</td>
                        <td className="num">{typeof d.size_kb === 'number' ? bytes(d.size_kb * 1024) : '--'}</td>
                        <td className="name" title={d.path}>{d.path}</td>
                    </tr>
                ))}
                </tbody>
            </table>}
        </div>
    )
}
