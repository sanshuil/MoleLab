import {useEffect, useRef, useState} from 'react'
import {AnalyzeResult, api, bytes, errText} from './api'
import {Empty, Icon, RevealButton} from './ui'

// Read-only disk explorer. It never deletes: the only action on a row is
// "show in Finder", where the person decides what to do with it.
export default function AnalyzePage({home}: { home: string }) {
    const [path, setPath] = useState('')
    const [input, setInput] = useState('')
    const [result, setResult] = useState<AnalyzeResult | null>(null)
    const [loading, setLoading] = useState(false)
    const [error, setError] = useState('')
    const cache = useRef(new Map<string, AnalyzeResult>())
    const request = useRef(0)

    const open = async (target: string, fresh = false) => {
        const id = ++request.current
        setPath(target)
        setInput(target)
        setError('')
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

    const places = home ? [
        {label: '个人文件夹', icon: 'home', path: home},
        {label: '下载', icon: 'download', path: `${home}/Downloads`},
        {label: '资源库', icon: 'folder', path: `${home}/Library`},
        {label: '应用程序', icon: 'apps', path: '/Applications'},
    ] : []

    const parts = path.split('/').filter(Boolean)
    const crumbs = parts.map((name, i) => ({name, path: '/' + parts.slice(0, i + 1).join('/')}))
    const entries = [...(result?.entries ?? [])].sort((a, b) => b.size - a.size)
    const max = entries[0]?.size || 1

    return (
        <div className="page">
            <h1>磁盘分析</h1>
            <div className="muted">只读浏览，不提供删除；需要处理时点行尾的文件夹图标，在 Finder 里自行决定。</div>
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

            {path && <div className="crumbs">
                <a onClick={() => open('/')}>磁盘</a>
                {crumbs.map(c => <span key={c.path}> / <a onClick={() => open(c.path)}>{c.name}</a></span>)}
            </div>}

            {!path && <Empty icon="analyze" title="选一个位置开始">
                <p>扫描会统计每个子文件夹占用多少空间，大目录可能需要几十秒。只读，不会改动任何文件。</p>
                <div className="places">
                    {places.map(p => (
                        <button key={p.path} onClick={() => open(p.path)}><Icon name={p.icon}/>{p.label}</button>
                    ))}
                </div>
            </Empty>}

            {loading && <div className="muted">正在扫描 {path} …大目录可能需要几十秒</div>}
            {error && <div className="error">{error}</div>}

            {result && <>
                <div className="summary">
                    合计 <strong>{bytes(result.total_size)}</strong>
                    {result.total_files ? ` · ${result.total_files.toLocaleString()} 个文件` : ''}
                    {` · 用时 ${(result.duration_ms / 1000).toFixed(1)}s`}
                    {result.scan_status !== 'complete' && ` · 扫描状态：${result.scan_status}`}
                </div>
                <table className="table">
                    <tbody>
                    {entries.map(e => (
                        <tr key={e.path}>
                            <td className="name">
                                {e.is_dir
                                    ? <a className="entry" onClick={() => open(e.path)}><Icon name="folder"/>{e.name}</a>
                                    : <span className="entry"><Icon name="other"/>{e.name}</span>}
                            </td>
                            <td className="bar-cell">
                                <div className="meter" title={`${e.name} ${bytes(e.size)}`}>
                                    <div className="meter-fill" style={{width: `${(e.size / max) * 100}%`}}/>
                                </div>
                            </td>
                            <td className="num">{bytes(e.size)}</td>
                            <td className="num act"><RevealButton path={e.path}/></td>
                        </tr>
                    ))}
                    {entries.length === 0 && <tr>
                        <td className="muted" colSpan={4}>空目录</td>
                    </tr>}
                    </tbody>
                </table>

                {!!result.large_files?.length && <>
                    <h2>大文件</h2>
                    <table className="table">
                        <tbody>
                        {result.large_files.map(f => (
                            <tr key={f.path}>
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
