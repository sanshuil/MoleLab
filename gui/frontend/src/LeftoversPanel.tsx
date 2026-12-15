import {useEffect, useState} from 'react'
import {api, AppWatchState, bytes, errText, LeftoverItem, LeftoverKind, LeftoverReport, TrashResult} from './api'
import {Confirm, RevealButton} from './ui'

// What each group means, in the order the detail view lists them. Caches and
// the app's own identifier data start ticked; data that may be the person's
// own work starts unticked; system-level files are only listed.
const GROUPS: { kind: LeftoverKind; title: string; hint: string }[] = [
    {kind: 'cache', title: '缓存与日志', hint: '应用可重建的缓存和日志，删除不影响你的文件。'},
    {kind: 'own', title: '应用自身数据', hint: '以该应用 Bundle ID 命名的偏好设置、状态和容器。重装后会回到初始设置。'},
    {kind: 'personal', title: '可能包含个人数据', hint: '按应用名称匹配到的文件夹，里面可能有你的文档、存档或账号数据。默认不勾选，请先在 Finder 里看清楚。'},
    {kind: 'system', title: '需要管理员权限', hint: '位于系统目录，MoleLab 不在这里处理。需要时请用「卸载应用」或终端里的 mo uninstall。'},
]

function sizeText(n: number) {
    return n < 0 ? '—' : bytes(n)
}

function shortPath(p: string) {
    return p.replace(/^\/Users\/[^/]+/, '~')
}

export function LeftoversPanel({safeMode, active}: { safeMode: boolean; active: boolean }) {
    const [watch, setWatch] = useState<AppWatchState | null>(null)
    const [reports, setReports] = useState<LeftoverReport[]>([])
    const [openId, setOpenId] = useState<string | null>(null)
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)

    const [notice, setNotice] = useState('')

    // Each half loads on its own, so a slow or failed one never locks the other.
    const refresh = async () => {
        const [w, r] = await Promise.allSettled([api.getAppWatch(), api.leftoverReports()])
        if (w.status === 'fulfilled') setWatch(w.value)
        else setError(errText(w.reason))
        if (r.status === 'fulfilled') {
            setReports(r.value)
            return r.value
        }
        setError(errText(r.reason))
        return null
    }

    useEffect(() => {
        refresh()
        const offChanged = api.on('leftovers:changed', refresh)
        const offOpen = api.on('leftovers:open', async (id: string) => {
            setNotice('')
            const list = await refresh()
            if (list && !list.some(r => r.id === id)) {
                setOpenId(null)
                setNotice('这条提醒已经处理或忽略过，清单不在了。')
                return
            }
            setOpenId(id)
        })
        return () => {
            offChanged()
            offOpen()
        }
    }, [])

    // Permission can change in System Settings while MoleLab is open.
    useEffect(() => {
        if (active) refresh()
    }, [active])

    const toggle = async () => {
        setBusy(true)
        setError('')
        try {
            setWatch(await api.setAppWatch(!watch?.enabled))
        } catch (e) {
            setError(errText(e))
        } finally {
            setBusy(false)
        }
    }

    const open = reports.find(r => r.id === openId) ?? null

    return (<>
        <div className="card pad">
            <div className="row" style={{margin: 0}}>
                <div className="grow">
                    <h2 style={{margin: 0}}>卸载后残留提醒</h2>
                    <div className="muted">
                        你把应用拖进废纸篓后，MoleLab 用 Mole 的卸载规则查找它留下的文件，并发系统通知。
                        只按 Bundle ID 和应用名精确匹配；不会自动删除，点开通知看清单、确认后才移到废纸篓。
                    </div>
                </div>
                <label className={busy ? 'switch locked' : 'switch'}>
                    {watch?.enabled ? '已开启' : '已关闭'}
                    <input type="checkbox" checked={!!watch?.enabled} disabled={busy} onChange={toggle}/>
                    <span className="knob"/>
                </label>
            </div>

            {watch?.enabled && <div className="note">
                {watch.notify
                    ? <>正在留意 {watch.watching} 个应用（/Applications 与 ~/Applications）。应用更新、移动位置或用 Mole 卸载时不会提醒。</>
                    : <>系统没有允许 MoleLab 发通知，提醒只会出现在这里。{' '}
                        <button className="small" onClick={() => api.openNotificationSettings().catch(() => {
                        })}>打开通知设置</button></>}
                <div className="muted">MoleLab 需要在运行（包括菜单栏模式）才能发现卸载；关闭期间移除的应用会在下次启动时补上提醒。</div>
            </div>}
            {watch?.error && <div className="error">{watch.error}</div>}
            {error && <div className="error">{error}</div>}
            {notice && <div className="note">{notice}</div>}

            {reports.length > 0 && <table className="table">
                <thead>
                <tr>
                    <th>已移除的应用</th>
                    <th>时间</th>
                    <th className="num">残留</th>
                    <th/>
                </tr>
                </thead>
                <tbody>
                {reports.map(r => {
                    const n = r.items.filter(i => i.kind !== 'system').length
                    return (
                        <tr key={r.id}>
                            <td className="name" title={r.bundleId}>{r.appName}</td>
                            <td className="muted nowrap">{r.removedAt}</td>
                            <td className="num nowrap">{n} 项 · {sizeText(r.total)}</td>
                            <td className="num nowrap">
                                {r.status === 'done'
                                    ? <span className="muted">已处理</span>
                                    : <button className="small primary" onClick={() => {
                                        setNotice('')
                                        setOpenId(r.id)
                                    }}>查看清单</button>}
                                {' '}
                                <button className="small" title="只从列表里移除，不改动任何文件"
                                        onClick={async () => {
                                            await api.dismissLeftovers(r.id)
                                            if (openId === r.id) setOpenId(null)
                                            refresh()
                                        }}>忽略
                                </button>
                            </td>
                        </tr>
                    )
                })}
                </tbody>
            </table>}
            {watch?.enabled && reports.length === 0 &&
                <div className="muted" style={{marginTop: 8}}>暂无提醒。</div>}
        </div>
        {open && <LeftoverDetail key={open.id} report={open} safeMode={safeMode}
                                 onClose={() => setOpenId(null)} onDone={refresh}/>}
    </>)
}

function LeftoverDetail({report, safeMode, onClose, onDone}: {
    report: LeftoverReport; safeMode: boolean; onClose: () => void; onDone: () => void
}) {
    const [picked, setPicked] = useState<Set<string>>(
        () => new Set(report.items.filter(i => i.selected && i.kind !== 'system').map(i => i.path)))
    const [confirm, setConfirm] = useState(false)
    const [busy, setBusy] = useState(false)
    const [result, setResult] = useState<TrashResult | null>(report.result ?? null)
    const [error, setError] = useState('')

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape' && !confirm) onClose()
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [confirm, onClose])

    const chosen = report.items.filter(i => picked.has(i.path))
    const chosenBytes = chosen.reduce((s, i) => s + Math.max(i.size, 0), 0)
    const personalPicked = chosen.some(i => i.kind === 'personal')
    const done = report.status === 'done'

    const flip = (it: LeftoverItem) => {
        const next = new Set(picked)
        if (next.has(it.path)) next.delete(it.path)
        else next.add(it.path)
        setPicked(next)
    }

    const go = async () => {
        setBusy(true)
        setError('')
        try {
            setResult(await api.trashLeftovers(report.id, chosen.map(i => i.path)))
            onDone()
        } catch (e) {
            setError(errText(e))
        } finally {
            setBusy(false)
        }
    }

    return (
        <div className="overlay">
            <div className="dialog wide">
                <h2>“{report.appName}” 的残留文件</h2>
                <div className="muted">
                    {report.bundleId} · {report.removedAt} 移除
                    {report.trashPath && <> · 应用本体在废纸篓里，可以拖回来恢复</>}
                </div>

                <div className="leftover-groups">
                    {GROUPS.map(g => {
                        const items = report.items.filter(i => i.kind === g.kind)
                        if (!items.length) return null
                        const listOnly = g.kind === 'system' || done
                        return (
                            <section key={g.kind}>
                                <h3 className={g.kind === 'personal' ? 'warn' : ''}>{g.title}
                                    <span className="muted"> · {items.length} 项</span></h3>
                                <div className="muted">{g.hint}</div>
                                <table className="table">
                                    <colgroup>
                                        <col style={{width: 32}}/>
                                        <col/>
                                        <col style={{width: 90}}/>
                                        <col style={{width: 44}}/>
                                    </colgroup>
                                    <tbody>
                                    {items.map(it => (
                                        <tr key={it.path}>
                                            <td>
                                                {!listOnly && <input type="checkbox" checked={picked.has(it.path)}
                                                                     disabled={busy} onChange={() => flip(it)}
                                                                     aria-label={it.path}/>}
                                            </td>
                                            <td className="name" title={it.path}>{shortPath(it.path)}</td>
                                            <td className="num nowrap">{sizeText(it.size)}</td>
                                            <td className="num"><RevealButton path={it.path}/></td>
                                        </tr>
                                    ))}
                                    </tbody>
                                </table>
                            </section>
                        )
                    })}
                </div>

                {result && <div className="note">
                    {result.dryRun
                        ? <>安全模式：只做了检查，会移动 {result.count} 项（{bytes(result.bytes)}），没有改动任何文件。</>
                        : <>已移到废纸篓 {result.count} 项（{bytes(result.bytes)}），清空废纸篓之前都可以恢复。</>}
                    {result.kept > 0 && <div>{result.kept} 项已保留：复查时 Mole 不再认定它们属于该应用，或在白名单里。</div>}
                    {result.failed?.length > 0 && <div className="error">{result.failed.length} 项没有移动：{result.failed.map(shortPath).join('，')}</div>}
                    {result.logFailed && <div className="error">操作日志写入失败。</div>}
                </div>}
                {error && <div className="error">{error}</div>}

                <div className="row end">
                    <span className="grow muted">已选 {chosen.length} 项 · {bytes(chosenBytes)}</span>
                    <button onClick={onClose}>关闭</button>
                    {!done && (safeMode
                        ? <button className="primary" disabled={!chosen.length || busy} onClick={go}
                                  title="安全模式：只检查并统计，不改动任何文件">模拟移入废纸篓</button>
                        : <button className="danger solid" disabled={!chosen.length || busy}
                                  onClick={() => setConfirm(true)}>移入废纸篓…</button>)}
                </div>
            </div>

            {confirm && <Confirm
                title="移入废纸篓？"
                body={<>
                    <p>将把 “{report.appName}” 的 <strong>{chosen.length}</strong> 项残留（{bytes(chosenBytes)}）移入废纸篓。
                        执行前会再确认一次：应用没有重新安装、没有在运行，且 Mole 仍认定这些文件属于它。</p>
                    {personalPicked && <p className="error">你勾选了「可能包含个人数据」里的项目，请确认里面没有要保留的文件。</p>}
                </>}
                okLabel="移入废纸篓"
                onCancel={() => setConfirm(false)}
                onOk={() => {
                    setConfirm(false)
                    go()
                }}/>}
        </div>
    )
}
