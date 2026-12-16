import {MouseEvent as ReactMouseEvent, useEffect, useRef, useState} from 'react'
import {AnalyzeResult, api, bytes, errText} from './api'
import {buildSlices, Donut, OTHER, percent, Slice, Treemap} from './AnalyzeViz'
import {copyText, Empty, Icon, openMenu, RevealButton} from './ui'

type View = 'treemap' | 'donut'

const parentOf = (p: string) => p.replace(/\/[^/]+\/?$/, '') || '/'

// Read-only disk explorer. It never deletes: the only actions on an entry are
// "show in Finder" and "copy path", where the person decides what to do next.
export default function AnalyzePage({home}: { home: string }) {
    const [path, setPath] = useState('')
    const [input, setInput] = useState('')
    const [result, setResult] = useState<AnalyzeResult | null>(null)
    const [loading, setLoading] = useState(false)
    const [error, setError] = useState('')
    const [hover, setHover] = useState<string | null>(null)
    const [view, setView] = useState<View>(() => localStorage.getItem('analyze-view') === 'donut' ? 'donut' : 'treemap')
    const cache = useRef(new Map<string, AnalyzeResult>())
    const request = useRef(0)
    const list = useRef<HTMLTableElement>(null)

    const open = async (target: string, fresh = false) => {
        const id = ++request.current
        setPath(target)
        setInput(target)
        setError('')
        setHover(null)
        const hit = !fresh && cache.current.get(target)
        if (hit) {
            setResult(hit)
            setLoading(false)
            return
        }
        setLoading(true)
        setResult(null)
        try {
            const next = await api.analyze(target)
            cache.current.set(target, next)
            if (id === request.current) setResult(next)
        } catch (e) {
            if (id === request.current) setError(errText(e))
        } finally {
            if (id === request.current) setLoading(false)
        }
    }

    useEffect(() => {
        if (home && !path) setInput(home)
    }, [home])

    const up = () => {
        if (path && path !== '/') open(parentOf(path))
    }

    // Backspace or Cmd+↑ goes up one level, like Finder, unless typing.
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            const t = e.target as HTMLElement
            if (t.closest('input, textarea, [contenteditable]')) return
            if (e.key === 'Backspace' || (e.metaKey && e.key === 'ArrowUp')) {
                e.preventDefault()
                up()
            }
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    })

    const pickView = (v: View) => {
        setView(v)
        localStorage.setItem('analyze-view', v)
    }

    const places = home ? [
        {label: '个人文件夹', icon: 'home', path: home},
        {label: '下载', icon: 'download', path: `${home}/Downloads`},
        {label: '资源库', icon: 'folder', path: `${home}/Library`},
        {label: '应用程序', icon: 'apps', path: '/Applications'},
    ] : []

    const parts = path.split('/').filter(Boolean)
    const crumbs = parts.map((name, i) => ({name, path: '/' + parts.slice(0, i + 1).join('/')}))
    const entries = [...(result?.entries ?? [])].sort((a, b) => b.size - a.size)
    const total = result?.total_size || entries.reduce((s, e) => s + e.size, 0)
    const slices = buildSlices(entries, total)
    const slotOf = new Map(slices.filter(s => s.entry).map(s => [s.key, s]))
    const max = entries[0]?.size || 1
    const dirs = entries.filter(e => e.is_dir).length

    const menu = (e: ReactMouseEvent, target: string, isDir: boolean) => openMenu(e, [
        ...(isDir ? [{label: '进入', onClick: () => open(target)}] : []),
        {label: '在 Finder 中显示', onClick: () => api.reveal(target).catch(() => undefined)},
        {label: '复制路径', onClick: () => copyText(target, '路径')},
    ])

    const pick = (s: Slice) => {
        if (s.entry?.is_dir) open(s.entry.path)
        else if (s.key === OTHER) list.current?.querySelector('tr.folded')?.scrollIntoView({behavior: 'smooth', block: 'center'})
    }
    const sliceMenu = (e: ReactMouseEvent, s: Slice) => {
        if (s.entry) menu(e, s.entry.path, s.entry.is_dir)
        else e.preventDefault()
    }

    return (
        <div className="page">
            <h1>磁盘分析</h1>
            <div className="muted">只读浏览，不提供删除。点击文件夹进入，右键可在 Finder 中显示或复制路径。</div>
            <form className="row" onSubmit={e => {
                e.preventDefault()
                if (input.trim()) open(input.trim())
            }}>
                <input className="grow" value={input} onChange={e => setInput(e.target.value)}
                       placeholder="/Users/you/Library" spellCheck={false}/>
                <button type="submit" className="primary" disabled={loading}>扫描</button>
                {loading && <button type="button" onClick={() => api.cancelJob('analyze')}>取消</button>}
                {path && !loading && <button type="button" onClick={() => open(path, true)}>重新扫描</button>}
            </form>

            {path && <div className="az-nav">
                <button type="button" className="small" onClick={up} disabled={path === '/'}
                        title="返回上一级（Delete 或 ⌘↑）">‹ 上一级
                </button>
                <div className="crumbs az-crumbs">
                    <a onClick={() => open('/')}>磁盘</a>
                    {crumbs.map((c, i) => <span key={c.path}> / {i === crumbs.length - 1
                        ? <strong>{c.name}</strong>
                        : <a onClick={() => open(c.path)}>{c.name}</a>}</span>)}
                </div>
            </div>}

            {!path && <Empty icon="analyze" title="选一个位置开始">
                <p>扫描会统计每个子文件夹占用多少空间，大目录可能需要几十秒。只读，不会改动任何文件。</p>
                <div className="places">
                    {places.map(p => (
                        <button key={p.path} onClick={() => open(p.path)}><Icon name={p.icon}/>{p.label}</button>
                    ))}
                </div>
            </Empty>}

            {loading && <div className="az-loading">
                <span className="spinner"/>正在扫描 {path} …大目录可能需要几十秒
            </div>}
            {error && <div className="error">{error}</div>}

            {result && <>
                <div className="az-head">
                    <div className="az-total">
                        <strong>{bytes(total)}</strong>
                        <span className="muted">
                            {dirs} 个文件夹 · {entries.length - dirs} 个文件
                            {result.total_files ? ` · 共 ${result.total_files.toLocaleString()} 个文件` : ''}
                            {` · 用时 ${(result.duration_ms / 1000).toFixed(1)}s`}
                            {result.scan_status !== 'complete' && ` · 扫描状态：${result.scan_status}`}
                        </span>
                    </div>
                    {slices.length > 0 && <div className="seg seg-inline">
                        <button className={view === 'treemap' ? 'active' : ''} onClick={() => pickView('treemap')}>方块图</button>
                        <button className={view === 'donut' ? 'active' : ''} onClick={() => pickView('donut')}>环形图</button>
                    </div>}
                </div>

                {slices.length > 0 && <div className="az-viz">
                    {view === 'treemap'
                        ? <Treemap slices={slices} hover={hover} onHover={setHover} onPick={pick} onMenu={sliceMenu}/>
                        : <Donut slices={slices} hover={hover} onHover={setHover} onPick={pick} onMenu={sliceMenu}
                                 total={total}/>}
                </div>}

                <table className="table az-list" ref={list}>
                    <tbody>
                    {entries.map(e => {
                        const slot = slotOf.get(e.path)
                        const key = slot ? e.path : OTHER
                        const on = hover === key
                        return (
                            <tr key={e.path}
                                className={`${e.is_dir ? 'dir' : ''}${slot ? '' : ' folded'}${on ? ' on' : ''}`}
                                onMouseEnter={() => setHover(key)} onMouseLeave={() => setHover(null)}
                                onClick={() => e.is_dir && open(e.path)}
                                onContextMenu={ev => menu(ev, e.path, e.is_dir)}>
                                <td className="name">
                                    <span className="entry">
                                        <i className="swatch" style={{background: slot?.color ?? 'var(--s-other)'}}/>
                                        <Icon name={e.is_dir ? 'folder' : 'other'}/>
                                        <span className="ellipsis" title={e.path}>{e.name}</span>
                                    </span>
                                </td>
                                <td className="bar-cell">
                                    <div className="meter">
                                        <div className="meter-fill"
                                             style={{width: `${(e.size / max) * 100}%`, background: slot?.color ?? 'var(--s-other)'}}/>
                                    </div>
                                </td>
                                <td className="num muted">{percent(total ? e.size / total : 0)}</td>
                                <td className="num">{bytes(e.size)}</td>
                                <td className="num act" onClick={ev => ev.stopPropagation()}>
                                    <RevealButton path={e.path}/>
                                </td>
                                <td className="chev">{e.is_dir && '›'}</td>
                            </tr>
                        )
                    })}
                    {entries.length === 0 && <tr>
                        <td className="muted" colSpan={6}>空目录</td>
                    </tr>}
                    </tbody>
                </table>

                {!!result.large_files?.length && <>
                    <h2>大文件</h2>
                    <table className="table">
                        <tbody>
                        {result.large_files.map(f => (
                            <tr key={f.path} onContextMenu={ev => menu(ev, f.path, false)}>
                                <td className="name" title={f.path}>{f.path}</td>
                                <td className="num">{bytes(f.size)}</td>
                                <td className="num act"><RevealButton path={f.path}/></td>
                            </tr>
                        ))}
                        </tbody>
                    </table>
                </>}
            </>}
        </div>
    )
}
