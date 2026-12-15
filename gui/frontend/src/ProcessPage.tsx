import {MouseEvent, useEffect, useMemo, useRef, useState} from 'react'
import {api, bytes, errText, ProcInfo} from './api'
import {Confirm, copyText, Icon, MenuItem, openMenu, toast} from './ui'

type SortKey = 'rss' | 'cpu' | 'name' | 'pid' | 'count'

// "/Applications/Foo.app/Contents/.../Foo Helper" belongs to app "Foo". The
// backend groups the same way (appKey), so an app can be ended by name.
function appOf(p: ProcInfo): string {
    const m = p.path.match(/\/([^/]+)\.app\//)
    return m ? m[1] : p.name
}

// The outermost .app bundle, or the executable itself.
function bundleOf(p: ProcInfo): string {
    const i = p.path.indexOf('.app/')
    return i >= 0 ? p.path.slice(0, i + 4) : p.path
}

interface Group {
    app: string
    procs: ProcInfo[]
    count: number
    rss: number
    cpu: number
    endable: number // processes not protected
    reason: string  // why some cannot be ended
}

type Ask =
    | { kind: 'proc'; p: ProcInfo; force: boolean }
    | { kind: 'app'; g: Group; force: boolean }

type Sortable = { name?: string; app?: string; pid?: number; rss: number; cpu: number; count?: number }

export default function ProcessPage({safeMode, active}: { safeMode: boolean; active: boolean }) {
    const [procs, setProcs] = useState<ProcInfo[]>([])
    const [error, setError] = useState('')
    const [query, setQuery] = useState('')
    const [sortKey, setSortKey] = useState<SortKey>('rss')
    const [grouped, setGrouped] = useState(true)
    const [paused, setPaused] = useState(false)
    const [open, setOpen] = useState<Set<string>>(new Set())
    const [selPid, setSelPid] = useState(0)
    const [ask, setAsk] = useState<Ask | null>(null)
    const busy = useRef(false)

    const refresh = async () => {
        if (busy.current) return
        busy.current = true
        try {
            setProcs(await api.processes())
        } catch (e) {
            setError(errText(e))
        } finally {
            busy.current = false
        }
    }

    useEffect(() => {
        if (!active || paused) return
        refresh()
        const timer = setInterval(refresh, 3000)
        return () => clearInterval(timer)
    }, [active, paused])

    // The menu bar panel opens this page on one app.
    useEffect(() => api.on('process:filter', (app: string) => {
        setQuery(app)
        setGrouped(true)
        setOpen(new Set([app]))
    }), [])

    const q = query.trim().toLowerCase()
    const cmp = (a: Sortable, b: Sortable) => {
        switch (sortKey) {
            case 'name':
                return (a.app ?? a.name ?? '').localeCompare(b.app ?? b.name ?? '')
            case 'pid':
                return (a.pid ?? 0) - (b.pid ?? 0)
            case 'count':
                return (b.count ?? 0) - (a.count ?? 0)
            default:
                return b[sortKey] - a[sortKey]
        }
    }
    const shown = useMemo(() => procs
            .filter(p => !q || p.name.toLowerCase().includes(q) || p.path.toLowerCase().includes(q) || String(p.pid) === q)
            .sort(cmp),
        [procs, q, sortKey])

    const groups = useMemo(() => {
        const map = new Map<string, Group>()
        for (const p of shown) {
            const app = appOf(p)
            let g = map.get(app)
            if (!g) {
                g = {app, procs: [], count: 0, rss: 0, cpu: 0, endable: 0, reason: ''}
                map.set(app, g)
            }
            g.procs.push(p)
            g.count++
            g.rss += p.rss
            g.cpu += p.cpu
            if (p.protected) g.reason = g.reason || p.protected
            else g.endable++
        }
        return [...map.values()].sort(cmp)
    }, [shown, sortKey])

    const quitProc = async (p: ProcInfo, force: boolean) => {
        setError('')
        try {
            await api.quitProcess(p.pid, p.name, force)
            toast(force ? `已强制结束 ${p.name}` : `已请求 ${p.name} 退出`)
        } catch (e) {
            setError(errText(e))
        }
        setTimeout(refresh, 700)
    }

    const quitApp = async (g: Group, force: boolean) => {
        setError('')
        try {
            const n = await api.quitApp(g.app, force)
            toast(force ? `已强制结束 ${g.app} 的 ${n} 个进程` : `已请求 ${g.app} 退出`)
        } catch (e) {
            setError(errText(e))
        }
        setTimeout(refresh, 900)
    }

    // Delete or Backspace asks to quit the selected process; with Option, to
    // force it. Both still open the confirmation.
    useEffect(() => {
        if (!active) return
        const onKey = (e: KeyboardEvent) => {
            const tag = (e.target as HTMLElement)?.tagName
            if (ask || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return
            if (e.key !== 'Delete' && e.key !== 'Backspace') return
            const p = procs.find(x => x.pid === selPid)
            if (!p || p.protected || safeMode) return
            e.preventDefault()
            setAsk({kind: 'proc', p, force: e.altKey})
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [active, selPid, procs, safeMode, ask])

    const lock = safeMode ? '安全模式开启中，关闭后才能结束进程' : ''

    const toggle = (app: string) => {
        const next = new Set(open)
        if (next.has(app)) next.delete(app)
        else next.add(app)
        setOpen(next)
    }

    const only = (app: string) => {
        setQuery(app)
        setGrouped(true)
        setOpen(new Set([app]))
    }

    const reveal = (p: ProcInfo) => api.reveal(bundleOf(p)).catch(e => setError(errText(e)))

    const procMenu = (e: MouseEvent, p: ProcInfo) => {
        setSelPid(p.pid)
        const why = lock || p.protected
        const app = appOf(p)
        const items: MenuItem[] = [
            {label: '退出', disabled: !!why, hint: why, onClick: () => setAsk({kind: 'proc', p, force: false})},
            {label: '强制结束', danger: true, disabled: !!why, hint: why, onClick: () => setAsk({kind: 'proc', p, force: true})},
        ]
        const g = groups.find(x => x.app === app)
        if (g && g.count > 1) {
            const gwhy = lock || (!g.endable ? g.reason : '')
            items.push({
                label: `退出 ${app}（${g.count} 个进程）`, key: 'app', disabled: !!gwhy, hint: gwhy,
                onClick: () => setAsk({kind: 'app', g, force: false}),
            })
        }
        items.push('sep',
            {label: '在 Finder 中显示', disabled: !p.path.startsWith('/'), onClick: () => reveal(p)},
            {label: `只看 ${app}`, key: 'only', onClick: () => only(app)},
            'sep',
            {label: `复制 PID ${p.pid}`, onClick: () => copyText(String(p.pid), ' PID')},
            {label: '复制路径', disabled: !p.path, onClick: () => copyText(p.path, '路径')},
        )
        openMenu(e, items)
    }

    const groupMenu = (e: MouseEvent, g: Group) => {
        const why = lock || (!g.endable ? g.reason : '')
        const first = g.procs[0]
        openMenu(e, [
            {label: `退出 ${g.app}`, disabled: !!why, hint: why, onClick: () => setAsk({kind: 'app', g, force: false})},
            {label: '强制结束全部进程', danger: true, disabled: !!why, hint: why, onClick: () => setAsk({kind: 'app', g, force: true})},
            'sep',
            {label: open.has(g.app) ? '收起进程' : `展开 ${g.count} 个进程`, onClick: () => toggle(g.app)},
            {label: '在 Finder 中显示', disabled: !first?.path.startsWith('/'), onClick: () => reveal(first)},
            {label: '复制名称', onClick: () => copyText(g.app, '名称')},
        ])
    }

    const head = (key: SortKey, label: string, num = true) => (
        <th className={(num ? 'num ' : '') + 'sortable'} onClick={() => setSortKey(key)} title="点按排序">
            {label}{sortKey === key ? (key === 'name' || key === 'pid' ? ' ↑' : ' ↓') : ''}
        </th>
    )

    const moreButton = (onClick: (e: MouseEvent) => void) => (
        <button className="icon small" title="更多操作" aria-label="更多操作"
                onClick={e => {
                    e.stopPropagation()
                    onClick(e)
                }}>⋯</button>
    )

    const procRow = (p: ProcInfo, child = false) => (
        <tr key={p.pid} className={(child ? 'child ' : '') + (selPid === p.pid ? 'sel-row' : '')}
            onClick={() => setSelPid(p.pid)} onContextMenu={e => procMenu(e, p)}>
            <td className="name" title={p.path}>{p.name}</td>
            <td className="num muted">{p.pid}</td>
            <td className="num">{p.cpu.toFixed(1)}%</td>
            <td className="num">{bytes(p.rss, 1024)}</td>
            <td className="num nowrap">
                {p.protected
                    ? <span className="muted">⊘ {p.protected}</span>
                    : <button className="small" disabled={safeMode} title={lock}
                              onClick={e => {
                                  e.stopPropagation()
                                  setAsk({kind: 'proc', p, force: false})
                              }}>退出</button>}
                {' '}{moreButton(e => procMenu(e, p))}
            </td>
        </tr>
    )

    const total = procs.reduce((s, p) => s + p.rss, 0)

    return (
        <div className="page">
            <h1>进程与内存</h1>
            <div className="muted">
                macOS 没有真正有效的「一键清内存」；能腾出内存的做法是退出占用大的应用。右键任意一行可以退出、强制结束、在 Finder 中显示或复制信息。
            </div>
            <div className="row wrap">
                <div className="seg seg-inline" role="group" aria-label="显示方式">
                    <button className={grouped ? 'active' : ''} onClick={() => setGrouped(true)}>按应用合并</button>
                    <button className={!grouped ? 'active' : ''} onClick={() => setGrouped(false)}>全部进程</button>
                </div>
                <input className="grow" placeholder="搜索进程名、路径或 PID" value={query}
                       onChange={e => setQuery(e.target.value)}/>
                {query && <button onClick={() => setQuery('')}>清除</button>}
                <button onClick={() => setPaused(!paused)}>{paused ? '继续刷新' : '暂停刷新'}</button>
            </div>
            <div className="muted">
                {procs.length} 个进程 · 常驻内存合计 {bytes(total, 1024)}（各进程相加，含共享部分，仅供比较）
                · 选中进程后按 ⌫ 退出，⌥⌫ 强制结束
            </div>
            {error && <div className="error">{error}</div>}

            {grouped ? (
                <table className="table">
                    <thead>
                    <tr>
                        {head('name', '应用', false)}
                        {head('count', '进程数')}
                        {head('cpu', 'CPU')}
                        {head('rss', '内存')}
                        <th/>
                    </tr>
                    </thead>
                    <tbody>
                    {groups.slice(0, 80).flatMap(g => {
                        const isOpen = open.has(g.app)
                        const row = (
                            <tr key={'g:' + g.app} className="ctx-row" onClick={() => toggle(g.app)}
                                onContextMenu={e => groupMenu(e, g)}>
                                <td className="name">
                                    <span className={isOpen ? 'expander open' : 'expander'}>
                                        <Icon name="chevron" size={12}/>{g.app}
                                    </span>
                                </td>
                                <td className="num">{g.count}</td>
                                <td className="num">{g.cpu.toFixed(1)}%</td>
                                <td className="num">{bytes(g.rss, 1024)}</td>
                                <td className="num nowrap">
                                    {g.endable
                                        ? <button className="small" disabled={safeMode} title={lock}
                                                  onClick={e => {
                                                      e.stopPropagation()
                                                      setAsk({kind: 'app', g, force: false})
                                                  }}>退出</button>
                                        : <span className="muted">⊘ {g.reason}</span>}
                                    {' '}{moreButton(e => groupMenu(e, g))}
                                </td>
                            </tr>
                        )
                        return isOpen ? [row, ...g.procs.slice(0, 40).map(p => procRow(p, true))] : [row]
                    })}
                    {groups.length === 0 && <tr>
                        <td className="muted" colSpan={5}>{procs.length ? '没有匹配的进程' : '正在读取…'}</td>
                    </tr>}
                    </tbody>
                </table>
            ) : (
                <table className="table">
                    <thead>
                    <tr>
                        {head('name', '进程', false)}
                        {head('pid', 'PID')}
                        {head('cpu', 'CPU')}
                        {head('rss', '内存')}
                        <th/>
                    </tr>
                    </thead>
                    <tbody>
                    {shown.slice(0, 150).map(p => procRow(p))}
                    {shown.length === 0 && <tr>
                        <td className="muted" colSpan={5}>{procs.length ? '没有匹配的进程' : '正在读取…'}</td>
                    </tr>}
                    </tbody>
                </table>
            )}

            {ask?.kind === 'proc' && <Confirm
                title={ask.force ? `强制结束 ${ask.p.name}？` : `退出 ${ask.p.name}？`}
                body={<p>
                    {ask.force
                        ? '进程会被立即终止，未保存的内容会丢失。'
                        : '会请求它正常退出：应用会像从程序坞退出一样，可以先保存或询问你；它也可能不响应。'}
                    <br/><span className="muted">PID {ask.p.pid} · {ask.p.path}</span>
                </p>}
                okLabel={ask.force ? '强制结束' : '退出'}
                onCancel={() => setAsk(null)}
                onOk={() => {
                    const {p, force} = ask
                    setAsk(null)
                    quitProc(p, force)
                }}/>}

            {ask?.kind === 'app' && <Confirm
                title={ask.force ? `强制结束 ${ask.g.app} 的全部进程？` : `退出 ${ask.g.app}？`}
                body={<p>
                    {ask.force
                        ? `将立即终止 ${ask.g.endable} 个进程，未保存的内容会丢失。`
                        : `会请求 ${ask.g.app} 正常退出，它的辅助进程通常随之结束；应用可以先保存或询问你。`}
                    {ask.g.endable < ask.g.count &&
                        <><br/><span className="muted">其中 {ask.g.count - ask.g.endable} 个进程受保护（{ask.g.reason}），不会处理。</span></>}
                    <br/><span className="muted">执行前会按当前进程重新核对，只处理这个应用里未受保护的进程。</span>
                </p>}
                okLabel={ask.force ? '强制结束' : '退出'}
                onCancel={() => setAsk(null)}
                onOk={() => {
                    const {g, force} = ask
                    setAsk(null)
                    quitApp(g, force)
                }}/>}
        </div>
    )
}
