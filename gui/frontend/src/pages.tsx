import {useEffect, useRef, useState} from 'react'
import {api, AppRow, CleanPreview, errText, TaskKind} from './api'

export type RunTask = (kind: TaskKind, arg: string, dryRun: boolean, title: string) => void

interface PageProps {
    safeMode: boolean
    run: RunTask
}

function RealButton({safeMode, onClick, children}: {
    safeMode: boolean; onClick: () => void; children: React.ReactNode
}) {
    return (
        <button className="danger" disabled={safeMode} onClick={onClick}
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

            {preview && <>
                <div className="summary">
                    可回收 <strong>{preview.total || '0'}</strong> · {preview.count || '0'} 项
                    <span className="muted"> · 系统级缓存需要管理员权限，未包含在预览中</span>
                </div>
                {sections.length === 0 && <div className="muted">没有可清理的项目。</div>}
                {sections.map(s => (
                    <div className="card" key={s.name}>
                        <div className="card-head" onClick={() => setOpenSection(openSection === s.name ? null : s.name)}>
                            <span>{openSection === s.name ? '▾' : '▸'} {s.name}</span>
                            <span className="muted">{s.items.length} 项</span>
                        </div>
                        {openSection === s.name && <table className="table">
                            <tbody>
                            {s.items.map(item => (
                                <tr key={item.path}>
                                    <td className="name" title={item.path}>{item.path}</td>
                                    <td className="num">{item.size}</td>
                                    <td className="num">
                                        <button className="small" onClick={() => api.reveal(item.path).catch(() => {
                                        })}>在 Finder 中显示
                                        </button>
                                    </td>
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

export function UninstallPage({safeMode, run}: PageProps) {
    const [apps, setApps] = useState<AppRow[] | null>(null)
    const [loading, setLoading] = useState(false)
    const [error, setError] = useState('')
    const [query, setQuery] = useState('')

    const load = async () => {
        setLoading(true)
        setError('')
        try {
            setApps(await api.apps())
        } catch (e) {
            setError(errText(e))
        } finally {
            setLoading(false)
        }
    }

    const q = query.trim().toLowerCase()
    const shown = (apps ?? []).filter(a => !q || a.name.toLowerCase().includes(q) || a.bundle_id.toLowerCase().includes(q))
    return (
        <div className="page">
            <h1>卸载应用</h1>
            <div className="muted">
                列表来自 <code>mo uninstall --list</code>（只读）。「预览卸载」只显示会移除什么；真实卸载默认进废纸篓，可恢复。
            </div>
            <div className="row">
                <button className="primary" onClick={load} disabled={loading}>
                    {apps ? '刷新应用列表' : '读取应用列表'}
                </button>
                {loading && <span className="muted">正在扫描已安装应用…</span>}
                <input className="grow" placeholder="搜索名称或 Bundle ID" value={query}
                       onChange={e => setQuery(e.target.value)}/>
            </div>
            {error && <div className="error">{error}</div>}
            {apps && <table className="table">
                <thead>
                <tr>
                    <th>应用</th>
                    <th>Bundle ID</th>
                    <th>来源</th>
                    <th className="num">大小</th>
                    <th/>
                </tr>
                </thead>
                <tbody>
                {shown.map(a => (
                    <tr key={a.path}>
                        <td className="name" title={a.path}>{a.name}</td>
                        <td className="name muted">{a.bundle_id}</td>
                        <td>{a.source}</td>
                        <td className="num">{a.size}</td>
                        <td className="num nowrap">
                            <button className="small"
                                    onClick={() => run('uninstall', a.uninstall_name, true, `预览卸载 ${a.name}`)}>
                                预览卸载
                            </button>
                            {' '}
                            <RealButton safeMode={safeMode}
                                        onClick={() => run('uninstall', a.uninstall_name, false, `卸载 ${a.name}`)}>
                                卸载…
                            </RealButton>
                        </td>
                    </tr>
                ))}
                {shown.length === 0 && <tr>
                    <td className="muted">没有匹配的应用</td>
                </tr>}
                </tbody>
            </table>}
        </div>
    )
}

export function MaintainPage({safeMode, run}: PageProps) {
    const tasks: { kind: TaskKind; title: string; desc: string }[] = [
        {
            kind: 'optimize', title: '系统优化',
            desc: '刷新系统缓存与服务、修复安全的维护问题（mo optimize）。部分任务需要管理员密码，会在终端里由你输入。',
        },
        {
            kind: 'purge', title: '项目构建产物清理',
            desc: '清理旧项目里的 node_modules、target、build 等可重建目录（mo purge）。在终端里逐项勾选后才会处理。',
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

export function HistoryPage({active}: { active: boolean }) {
    const [data, setData] = useState<any>(null)
    const [error, setError] = useState('')
    const loaded = useRef(false)

    const load = async () => {
        setError('')
        try {
            setData(await api.history(50))
        } catch (e) {
            setError(errText(e))
        }
    }
    useEffect(() => {
        if (active && !loaded.current) {
            loaded.current = true
            load()
        }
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
                    <th className="num">移除 / 进废纸篓 / 跳过 / 失败</th>
                </tr>
                </thead>
                <tbody>
                {sessions.map((s, i) => (
                    <tr key={i}>
                        <td>{s.command}</td>
                        <td>{s.started_at}</td>
                        <td className="num">{s.items}</td>
                        <td className="num">{s.size}</td>
                        <td className="num">{s.actions?.removed} / {s.actions?.trashed} / {s.actions?.skipped} / {s.actions?.failed}</td>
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
                        <td>{d.mode}</td>
                        <td>{d.status}</td>
                        <td className="num">{d.size_kb == null ? '--' : `${d.size_kb} KB`}</td>
                        <td className="name" title={d.path}>{d.path}</td>
                    </tr>
                ))}
                </tbody>
            </table>}
        </div>
    )
}
