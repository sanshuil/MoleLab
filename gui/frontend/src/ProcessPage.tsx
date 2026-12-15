import {useEffect, useMemo, useRef, useState} from 'react'
import {api, bytes, errText, ProcInfo} from './api'
import {Confirm} from './ui'

type SortKey = 'rss' | 'cpu'

// "/Applications/Foo.app/Contents/.../Foo Helper" belongs to app "Foo".
function appOf(p: ProcInfo): string {
    const m = p.path.match(/\/([^/]+)\.app\//)
    return m ? m[1] : p.name
}

export default function ProcessPage({safeMode, active}: { safeMode: boolean; active: boolean }) {
    const [procs, setProcs] = useState<ProcInfo[]>([])
    const [error, setError] = useState('')
    const [query, setQuery] = useState('')
    const [sortKey, setSortKey] = useState<SortKey>('rss')
    const [grouped, setGrouped] = useState(true)
    const [paused, setPaused] = useState(false)
    const [ask, setAsk] = useState<{ p: ProcInfo; force: boolean } | null>(null)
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

    const q = query.trim().toLowerCase()
    const shown = useMemo(() => procs
        .filter(p => !q || p.name.toLowerCase().includes(q) || p.path.toLowerCase().includes(q) || String(p.pid) === q)
        .sort((a, b) => b[sortKey] - a[sortKey]), [procs, q, sortKey])

    const groups = useMemo(() => {
        const map = new Map<string, { app: string; count: number; rss: number; cpu: number }>()
        for (const p of shown) {
            const app = appOf(p)
            let g = map.get(app)
            if (!g) {
                g = {app, count: 0, rss: 0, cpu: 0}
                map.set(app, g)
            }
            g.count++
            g.rss += p.rss
            g.cpu += p.cpu
        }
        return [...map.values()].sort((a, b) => b[sortKey] - a[sortKey])
    }, [shown, sortKey])

    const quit = async (p: ProcInfo, force: boolean) => {
        setError('')
        try {
            await api.quitProcess(p.pid, p.name, force)
        } catch (e) {
            setError(errText(e))
        }
        setTimeout(refresh, 600)
    }

    const total = procs.reduce((s, p) => s + p.rss, 0)
    const lockTitle = safeMode ? '安全模式开启中，不能结束进程' : ''

    return (
        <div className="page">
            <h1>进程与内存</h1>
            <div className="muted">
                macOS 没有真正有效的「一键清内存」；能腾出内存的做法是退出占用大的应用。这里列出内存大户，由你决定退出哪个。
            </div>
            <div className="row wrap">
                <div className="seg seg-inline" role="group" aria-label="显示方式">
                    <button className={grouped ? 'active' : ''} onClick={() => setGrouped(true)}>按应用合并</button>
                    <button className={!grouped ? 'active' : ''} onClick={() => setGrouped(false)}>全部进程</button>
                </div>
                <select value={sortKey} onChange={e => setSortKey(e.target.value as SortKey)}>
                    <option value="rss">按内存排序</option>
                    <option value="cpu">按 CPU 排序</option>
                </select>
                <input className="grow" placeholder="搜索进程名、路径或 PID" value={query}
                       onChange={e => setQuery(e.target.value)}/>
                <button onClick={() => setPaused(!paused)}>{paused ? '继续刷新' : '暂停刷新'}</button>
            </div>
            <div className="muted">
                {procs.length} 个进程 · 常驻内存合计 {bytes(total, 1024)}（各进程相加，含共享部分，仅供比较）
            </div>
            {error && <div className="error">{error}</div>}

            {grouped ? (
                <table className="table">
                    <thead>
                    <tr>
                        <th>应用</th>
                        <th className="num">进程数</th>
                        <th className="num">CPU</th>
                        <th className="num">内存</th>
                        <th/>
                    </tr>
                    </thead>
                    <tbody>
                    {groups.slice(0, 60).map(g => (
                        <tr key={g.app}>
                            <td className="name">{g.app}</td>
                            <td className="num">{g.count}</td>
                            <td className="num">{g.cpu.toFixed(1)}%</td>
                            <td className="num">{bytes(g.rss, 1024)}</td>
                            <td className="num">
                                <button className="small" onClick={() => {
                                    setQuery(g.app)
                                    setGrouped(false)
                                }}>查看进程
                                </button>
                            </td>
                        </tr>
                    ))}
                    </tbody>
                </table>
            ) : (
                <table className="table">
                    <thead>
                    <tr>
                        <th>进程</th>
                        <th className="num">PID</th>
                        <th className="num">CPU</th>
                        <th className="num">内存</th>
                        <th/>
                    </tr>
                    </thead>
                    <tbody>
                    {shown.slice(0, 150).map(p => (
                        <tr key={p.pid}>
                            <td className="name" title={p.path}>{p.name}</td>
                            <td className="num">{p.pid}</td>
                            <td className="num">{p.cpu.toFixed(1)}%</td>
                            <td className="num">{bytes(p.rss, 1024)}</td>
                            <td className="num nowrap">
                                {p.protected
                                    ? <span className="muted">⊘ {p.protected}</span>
                                    : <>
                                        <button className="small" disabled={safeMode} title={lockTitle}
                                                onClick={() => setAsk({p, force: false})}>退出
                                        </button>
                                        {' '}
                                        <button className="small danger" disabled={safeMode} title={lockTitle}
                                                onClick={() => setAsk({p, force: true})}>强制结束
                                        </button>
                                    </>}
                            </td>
                        </tr>
                    ))}
                    </tbody>
                </table>
            )}

            {ask && <Confirm
                title={ask.force ? `强制结束 ${ask.p.name}？` : `退出 ${ask.p.name}？`}
                body={<p>
                    {ask.force
                        ? '进程会被立即终止，未保存的内容会丢失。'
                        : '会请求进程正常退出；它可以先保存数据，也可能不响应。'}
                    <br/><span className="muted">PID {ask.p.pid} · {ask.p.path}</span>
                </p>}
                okLabel={ask.force ? '强制结束' : '退出'}
                onCancel={() => setAsk(null)}
                onOk={() => {
                    const {p, force} = ask
                    setAsk(null)
                    quit(p, force)
                }}/>}
        </div>
    )
}
