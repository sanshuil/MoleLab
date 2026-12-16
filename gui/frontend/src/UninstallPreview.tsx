import {useEffect, useState} from 'react'
import {api, AppRow, errText, UninstallPreview} from './api'
import {RealButton} from './pages'
import {RevealButton} from './ui'

// Mole's English headings, shown in the app's language.
const TITLES: Record<string, string> = {
    'Files to be removed': '将移除的文件',
    'Personal data to remove': '将移除的个人数据',
    'Personal data kept': '保留的个人数据',
}

function shortPath(p: string) {
    return p.replace(/^\/Users\/[^/]+/, '~')
}

// Shows what `mo uninstall --dry-run` would remove, as a list instead of a
// terminal. The real uninstall still runs in the terminal, where Mole asks
// the person to confirm.
export function UninstallPreviewDialog({apps, safeMode, onClose, onUninstall}: {
    apps: AppRow[]; safeMode: boolean; onClose: () => void; onUninstall: () => void
}) {
    const one = apps.length === 1 ? apps[0] : null
    const [preview, setPreview] = useState<UninstallPreview | null>(null)
    const [error, setError] = useState('')
    const [raw, setRaw] = useState(false)

    useEffect(() => {
        let alive = true
        api.previewUninstall(apps.map(a => a.uninstall_name).join('\n'))
            .then(p => alive && setPreview(p))
            .catch(e => alive && setError(errText(e)))
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose()
        }
        window.addEventListener('keydown', onKey)
        return () => {
            alive = false
            window.removeEventListener('keydown', onKey)
            api.cancelJob('uninstall-preview').catch(() => {
            })
        }
    }, [apps])

    const removing = preview?.sections.filter(s => !s.kept).reduce((n, s) => n + s.items.length, 0) ?? 0
    const parsed = !!preview && preview.sections.length > 0

    return (
        <div className="overlay" onMouseDown={e => e.target === e.currentTarget && onClose()}>
            <div className="dialog wide">
                <h2>{one ? `预览卸载 “${one.name}”` : `预览卸载 ${apps.length} 个应用`}</h2>
                <div className="muted">
                    {one ? one.bundle_id : apps.map(a => a.name).join('、')} · 只读预览，没有改动任何文件
                    {preview?.total && <> · 合计约 <strong>{preview.total}</strong></>}
                </div>

                {!preview && !error && <div className="preview-loading"><span className="spinner"/>正在让 Mole 列出会移除的文件…</div>}
                {error && <div className="error">无法预览：{error}</div>}

                {preview && <div className="leftover-groups">
                    {!one && (preview.apps?.length ?? 0) > 0 && <div className="preview-apps">
                        {preview.apps!.map(a => <span key={a.name} className="chip">{a.name} · {a.size}</span>)}
                    </div>}
                    {preview.sections.map(s => (
                        <section key={s.title}>
                            <h3 className={s.kept ? 'kept' : ''}>{TITLES[s.title] ?? s.title}
                                <span className="muted"> · {s.items.length} 项{s.kept && '，卸载后仍保留'}</span></h3>
                            <table className="table">
                                <colgroup>
                                    <col/>
                                    <col style={{width: 90}}/>
                                    <col style={{width: 44}}/>
                                </colgroup>
                                <tbody>
                                {s.items.map(it => (
                                    <tr key={it.path} className={s.kept ? 'dim' : ''}>
                                        <td className="name" title={it.path}>{shortPath(it.path)}</td>
                                        <td className="num nowrap muted">{it.size || '—'}</td>
                                        <td className="num"><RevealButton path={it.path}/></td>
                                    </tr>
                                ))}
                                </tbody>
                            </table>
                        </section>
                    ))}
                    {preview.notes.length > 0 && <div className="note" style={{whiteSpace: "pre-line"}}>{preview.notes.join('\n')}</div>}
                    {(!parsed || raw) && <pre className="log">{preview.output || '（Mole 没有输出）'}</pre>}
                </div>}

                <div className="row end">
                    <span className="grow muted">
                        {parsed && <>将移除 {removing} 项。</>}
                        {preview && <button className="linkish" onClick={() => setRaw(!raw)}>
                            {raw ? '隐藏' : '查看'} Mole 原始输出</button>}
                    </span>
                    <button onClick={onClose}>关闭</button>
                    <RealButton safeMode={safeMode} onClick={() => {
                        onClose()
                        onUninstall()
                    }}>卸载…</RealButton>
                </div>
            </div>
        </div>
    )
}
