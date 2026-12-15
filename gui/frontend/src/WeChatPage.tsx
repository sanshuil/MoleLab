import {useEffect, useMemo, useRef, useState} from 'react'
import {api, bytes, DupGroup, errText, TrashResult, WeChatAccess, WeChatFile, WeChatScan} from './api'
import {Confirm, Icon} from './ui'

type Cat = 'doc' | 'image' | 'video' | 'audio' | 'archive' | 'other'
type View = 'all' | 'large' | 'dups' | 'chats' | Cat
type SortKey = 'name' | 'mtime' | 'size'
type Row = WeChatFile & { name: string; cat: Cat }

const CATS: { id: Cat; label: string }[] = [
    {id: 'doc', label: '文档'},
    {id: 'image', label: '图片'},
    {id: 'video', label: '视频'},
    {id: 'audio', label: '音频'},
    {id: 'archive', label: '压缩包'},
    {id: 'other', label: '其他'},
]
const CAT_LABEL = Object.fromEntries(CATS.map(c => [c.id, c.label])) as Record<Cat, string>
const TITLES: Record<string, string> = {all: '全部文件', large: '大文件', dups: '重复文件', chats: '聊天', ...CAT_LABEL}

const set = (s: string) => new Set(s.split(' '))
const EXT: [Cat, Set<string>][] = [
    ['image', set('jpg jpeg png gif webp heic heif bmp tiff tif svg ico psd')],
    ['video', set('mp4 mov m4v avi mkv wmv flv webm')],
    ['audio', set('mp3 m4a wav aac flac ogg amr silk wma opus')],
    ['archive', set('zip rar 7z tar gz tgz bz2 xz dmg pkg iso apk ipa')],
    ['doc', set('pdf doc docx xls xlsx ppt pptx txt md csv rtf pages numbers key json xml html htm epub wps log yaml yml')],
]

function category(f: WeChatFile): Cat {
    if (f.kind === 'image' || f.kind === 'cover') return 'image'
    if (f.kind === 'video') return 'video'
    const e = f.ext.toLowerCase()
    for (const [cat, exts] of EXT) if (exts.has(e)) return cat
    return 'other'
}

const NO_CHAT = '__none__'
const LARGE = 50_000_000
const STEP = 200
const DAY = 86400

const pad = (n: number) => String(n).padStart(2, '0')
const dateOf = (t: number) => {
    const d = new Date(t * 1000)
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
const timeOf = (t: number) => {
    const d = new Date(t * 1000)
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

// "wxid_x/msg/attach/<32 hex>/2026-01/Img/a.dat" -> "attach / 3fa2b1… / 2026-01 / Img"
function subPath(path: string): string {
    const parts = path.split('/').slice(1, -1).filter(p => p !== 'msg')
    return parts.map(p => /^[0-9a-f]{32}$/.test(p) ? `${p.slice(0, 6)}…` : p).join(' / ')
}

export default function WeChatPage({safeMode, forced, active, onReadOnly}: {
    safeMode: boolean; forced: boolean; active: boolean; onReadOnly: (on: boolean) => void
}) {
    const [scan, setScan] = useState<WeChatScan | null>(null)
    const [access, setAccess] = useState<WeChatAccess | null>(null)
    const [loading, setLoading] = useState(false)
    const [error, setError] = useState('')
    const [aliases, setAliases] = useState<Record<string, string>>({})
    const [view, setView] = useState<View>('all')

    const [timeF, setTimeF] = useState('')
    const [chatF, setChatF] = useState('all')
    const [sizeF, setSizeF] = useState(0)
    const [acctF, setAcctF] = useState('all')
    const [query, setQuery] = useState('')
    const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({key: 'size', dir: -1})
    const [limit, setLimit] = useState(STEP)

    const [selected, setSelected] = useState<Set<string>>(new Set())
    const [result, setResult] = useState<TrashResult | null>(null)
    const [confirm, setConfirm] = useState(false)
    const [busy, setBusy] = useState(false)
    const [naming, setNaming] = useState<{ hash: string; value: string } | null>(null)

    const [dups, setDups] = useState<DupGroup[] | null>(null)
    const [dupLoading, setDupLoading] = useState(false)
    const [dupMin, setDupMin] = useState(100_000)
    const [dupProgress, setDupProgress] = useState('')

    const started = useRef(false)
    const listRef = useRef<HTMLDivElement>(null)
    const headBox = useRef<HTMLInputElement>(null)

    useEffect(() => api.on('wechat:dups', (p: { done: number; total: number }) => {
        setDupProgress(`${p.done} / ${p.total}`)
    }), [])

    const load = async () => {
        setLoading(true)
        setError('')
        setResult(null)
        try {
            const [next, names] = await Promise.all([api.wechatScan(), api.wechatAliases()])
            setScan(next)
            setAliases(names ?? {})
            setSelected(new Set())
            setDups(null)
        } catch (e) {
            setError(errText(e))
        } finally {
            setLoading(false)
        }
    }

    // Reading another app's container needs Full Disk Access, which cannot be
    // requested with a prompt. Probe first so the page can guide the user to
    // System Settings instead of failing a scan.
    const probe = async () => {
        setError('')
        try {
            const a = await api.wechatAccess()
            setAccess(a)
            if (a.granted) load()
        } catch (e) {
            setError(errText(e))
        }
    }

    // Scanning only reads directory entries, so it is safe to start on first visit.
    useEffect(() => {
        if (active && !started.current) {
            started.current = true
            probe()
        }
    }, [active])

    const rows: Row[] = useMemo(() => (scan?.files ?? []).map(f => ({
        ...f, name: f.path.slice(f.path.lastIndexOf('/') + 1), cat: category(f),
    })), [scan])
    const byPath = useMemo(() => new Map(rows.map(f => [f.path, f])), [rows])

    const stats = useMemo(() => {
        const cat = Object.fromEntries(CATS.map(c => [c.id, 0])) as Record<Cat, number>
        let total = 0
        let large = 0
        for (const f of rows) {
            cat[f.cat] += f.size
            total += f.size
            if (f.size >= LARGE) large++
        }
        return {cat, total, large}
    }, [rows])

    const chats = useMemo(() => {
        const map = new Map<string, { chat: string; count: number; size: number; first: number; last: number }>()
        for (const f of rows) {
            if (!f.chat) continue
            let c = map.get(f.chat)
            if (!c) {
                c = {chat: f.chat, count: 0, size: 0, first: f.mtime, last: f.mtime}
                map.set(f.chat, c)
            }
            c.count++
            c.size += f.size
            c.first = Math.min(c.first, f.mtime)
            c.last = Math.max(c.last, f.mtime)
        }
        return [...map.values()].sort((a, b) => b.size - a.size)
    }, [rows])

    const chatName = (hash: string) => aliases[hash] || `聊天 ${hash.slice(0, 6)}`
    const contact = (f: WeChatFile) => f.chat ? chatName(f.chat) : '未归属'

    const isFileView = view !== 'dups' && view !== 'chats'

    const filtered = useMemo(() => {
        if (!isFileView) return []
        const now = Date.now() / 1000
        const months = Number(timeF.slice(1)) || 0
        const edge = now - months * 30 * DAY
        const q = query.trim().toLowerCase()
        const out = rows.filter(f =>
            (view === 'all' || (view === 'large' ? f.size >= LARGE : f.cat === view)) &&
            (chatF === 'all' || (chatF === NO_CHAT ? !f.chat : f.chat === chatF)) &&
            (acctF === 'all' || f.account === acctF) &&
            f.size >= sizeF &&
            (!timeF || (timeF[0] === 'r' ? f.mtime >= edge : f.mtime < edge)) &&
            (!q || f.path.toLowerCase().includes(q) ||
                (f.chat !== '' && (aliases[f.chat] ?? '').toLowerCase().includes(q))))
        const {key, dir} = sort
        out.sort((a, b) => dir * (key === 'name' ? a.name.localeCompare(b.name) : a[key] - b[key]))
        return out
    }, [rows, view, isFileView, chatF, acctF, sizeF, timeF, query, sort, aliases])

    useEffect(() => {
        setLimit(STEP)
        if (listRef.current) listRef.current.scrollTop = 0
    }, [view, chatF, acctF, sizeF, timeF, query, sort])

    const filteredSize = useMemo(() => filtered.reduce((s, f) => s + f.size, 0), [filtered])
    const filteredPicked = useMemo(() => filtered.reduce((n, f) => n + (selected.has(f.path) ? 1 : 0), 0), [filtered, selected])
    const allPicked = filtered.length > 0 && filteredPicked === filtered.length

    useEffect(() => {
        if (headBox.current) headBox.current.indeterminate = filteredPicked > 0 && !allPicked
    }, [filteredPicked, allPicked])

    const picked = useMemo(() => {
        let size = 0
        let chat: string | null = null
        let sameChat = true
        selected.forEach(p => {
            const f = byPath.get(p)
            if (!f) return
            size += f.size
            if (chat === null) chat = f.chat
            else if (chat !== f.chat) sameChat = false
        })
        const one = selected.size === 1 ? byPath.get([...selected][0]) ?? null : null
        return {size, one, chat: sameChat && chat ? chat as string : ''}
    }, [selected, byPath])

    const toggle = (path: string) => {
        setResult(null)
        setSelected(prev => {
            const next = new Set(prev)
            if (next.has(path)) next.delete(path)
            else next.add(path)
            return next
        })
    }
    const addAll = (paths: string[]) => setSelected(prev => {
        const next = new Set(prev)
        paths.forEach(p => next.add(p))
        return next
    })
    const toggleAll = () => {
        setResult(null)
        setSelected(prev => {
            const next = new Set(prev)
            filtered.forEach(f => allPicked ? next.delete(f.path) : next.add(f.path))
            return next
        })
    }

    const fail = (e: unknown) => setError(errText(e))
    const preview = (f: Row) => {
        setError('')
        api.previewWechat(f.path).catch(fail)
    }

    const trash = async () => {
        setBusy(true)
        setError('')
        try {
            const res = await api.wechatTrash([...selected])
            if (!res.dryRun) await load()
            setResult(res)
        } catch (e) {
            fail(e)
        } finally {
            setBusy(false)
        }
    }

    const findDups = async () => {
        setDupLoading(true)
        setDupProgress('')
        setError('')
        try {
            setDups(await api.wechatDups(dupMin))
        } catch (e) {
            fail(e)
        } finally {
            setDupLoading(false)
        }
    }

    // Keep the newest copy of each group, select the rest.
    const extras = (g: DupGroup) => {
        const sorted = [...g.paths].sort((a, b) => (byPath.get(b)?.mtime ?? 0) - (byPath.get(a)?.mtime ?? 0))
        return sorted.slice(1)
    }
    const dupWaste = (dups ?? []).reduce((s, g) => s + g.size * (g.paths.length - 1), 0)

    const saveName = async () => {
        if (!naming) return
        const {hash, value} = naming
        setNaming(null)
        try {
            await api.setWechatAlias(hash, value)
            setAliases(await api.wechatAliases() ?? {})
        } catch (e) {
            fail(e)
        }
    }

    const anyFilter = timeF !== '' || chatF !== 'all' || sizeF !== 0 || acctF !== 'all' || query !== ''
    const clearFilters = () => {
        setTimeF('')
        setChatF('all')
        setSizeF(0)
        setAcctF('all')
        setQuery('')
    }

    const sortBy = (key: SortKey) => setSort(s => s.key === key
        ? {key, dir: s.dir === 1 ? -1 : 1}
        : {key, dir: key === 'name' ? 1 : -1})
    const arrow = (key: SortKey) => sort.key === key ? (sort.dir === 1 ? ' ↑' : ' ↓') : ''

    const item = (id: View, icon: string, label: string, count: string) => (
        <button key={id} className={view === id ? 'wx-item active' : 'wx-item'} onClick={() => setView(id)}>
            <Icon name={icon}/>{label}<span className="count">{count}</span>
        </button>
    )

    const fileRow = (f: Row) => (
        <tr key={f.path} className={selected.has(f.path) ? 'sel' : ''} title={f.path}
            onClick={() => toggle(f.path)} onDoubleClick={() => preview(f)}>
            <td className="c-check">
                <input type="checkbox" checked={selected.has(f.path)} readOnly aria-label={`选择 ${f.name}`}/>
            </td>
            <td>
                <div className="wx-file">
                    <span className={`ticon ${f.cat}`}><Icon name={f.cat}/></span>
                    <div className="text">
                        <div>{f.name}</div>
                        <div className="sub">{CAT_LABEL[f.cat]}{f.kind === 'cover' ? '（视频封面）' : ''} · {subPath(f.path)}</div>
                    </div>
                </div>
            </td>
            <td className="c-chat">{contact(f)}</td>
            <td className="c-time">{dateOf(f.mtime)} <span className="sub">{timeOf(f.mtime)}</span></td>
            <td className="c-size">{bytes(f.size)}</td>
        </tr>
    )

    return (
        <div className="wx">
            <aside className="wx-side">
                {item('all', 'files', '全部文件', scan ? rows.length.toLocaleString() : '')}
                {item('large', 'large', '大文件', scan ? stats.large.toLocaleString() : '')}
                {item('dups', 'dup', '重复文件', dups ? dups.length.toLocaleString() : '')}
                {item('chats', 'chat', '聊天', scan ? chats.length.toLocaleString() : '')}
                <div className="wx-label">文件类型 · 按大小统计</div>
                {CATS.map(c => item(c.id, c.id, c.label, scan ? bytes(stats.cat[c.id]) : ''))}
                <div className="wx-total">
                    附件总大小
                    <strong>{scan ? bytes(stats.total) : '--'}</strong>
                    {scan && <>
                        {scan.accounts?.length ?? 0} 个账号{scan.unread > 0 && ` · ${scan.unread} 项无法读取`}
                        <br/>
                        {(scan.others?.length ?? 0) > 0 && <span
                            title={'以下内容只统计大小，不会列出也不会清理：\n' + scan.others!.map(o => `${o.name}  ${bytes(o.size)}${o.note ? '  ' + o.note : ''}`).join('\n')}>
                            另有 {bytes(scan.others!.reduce((n, o) => n + o.size, 0))} 不在清理范围（数据库、缓存等）
                            <br/>
                        </span>}
                        <a onClick={() => api.reveal(scan.base).catch(fail)} title={scan.base}>默认微信目录 ›</a>
                    </>}
                </div>
            </aside>

            <section className="wx-main">
                <div className="wx-head">
                    <h1>{TITLES[view]}</h1>
                    {isFileView && <div className="wx-search">
                        <Icon name="search" size={14}/>
                        <input placeholder="搜索文件名、联系人或扩展名" value={query} onChange={e => setQuery(e.target.value)}/>
                    </div>}
                    {!isFileView && <span className="grow"/>}
                    {loading
                        ? <button onClick={() => api.cancelJob('wechat-scan')}>取消扫描</button>
                        : <button className="primary with-ico" onClick={probe}><Icon name="refresh" size={14}/>重新扫描</button>}
                </div>

                {error && <div className="error wx-banner">{error}</div>}
                {scan?.running && <div className="note wx-banner">⚠ 微信正在运行。可以浏览和预览，真正移入废纸篓前需要先退出微信。</div>}
                {result && <div className="note wx-banner">
                    {result.dryRun
                        ? `◎ 只读模拟：会把 ${result.count.toLocaleString()} 个文件（${bytes(result.bytes)}）移入废纸篓。没有改动任何文件。`
                        : `✓ 已把 ${result.count.toLocaleString()} 个文件（${bytes(result.bytes)}）移入废纸篓，清空废纸篓前可以恢复。` +
                        (result.failed.length ? ` ${result.failed.length} 个失败，仍在原处。` : '')}
                    {result.kept > 0 && ` 另有 ${result.kept} 个在 Mole 白名单内，已保留。`}
                    {result.logFailed && ' ⚠ Mole 操作日志写入失败，这次没有留下记录。'}
                </div>}

                {!scan && access && !access.granted && <div className="wx-empty grow wx-perm">
                    {access.installed ? <>
                        <h2>需要「完全磁盘访问权限」</h2>
                        <p>MoleLab 要读取微信收到的图片、视频和文件来统计和清理。macOS 默认禁止应用访问其他 App 的数据，所以需要你手动授权——这个权限没法由应用弹窗申请。</p>
                        <p>在打开的设置里把 <b>MoleLab</b> 勾上，然后<b>重新打开 MoleLab</b>（完全磁盘访问权限授权后必须重启应用才生效）。</p>
                        <div className="wx-perm-actions">
                            <button className="primary" onClick={() => api.openPrivacySettings().catch(fail)}>打开系统设置</button>
                            <button onClick={probe}>我已授权，重试</button>
                        </div>
                    </> : <>
                        <h2>没有找到微信 4.x 的存储</h2>
                        <p>{access.reason}</p>
                        <button onClick={probe}>重试</button>
                    </>}
                </div>}

                {!scan && (!access || access.granted) && <div className="wx-empty grow">
                    {loading ? '正在扫描微信文件…（只读取目录，不改动任何文件）' : '还没有扫描结果，点右上角「重新扫描」。'}
                </div>}

                {scan && isFileView && <>
                    <div className="wx-filters">
                        <select className={timeF ? 'pill on' : 'pill'} value={timeF} onChange={e => setTimeF(e.target.value)}>
                            <option value="">修改时间</option>
                            <option value="r1">最近 1 个月内</option>
                            <option value="o1">1 个月以前</option>
                            <option value="o3">3 个月以前</option>
                            <option value="o6">6 个月以前</option>
                            <option value="o12">1 年以前</option>
                        </select>
                        <select className={chatF !== 'all' ? 'pill on' : 'pill'} value={chatF} onChange={e => setChatF(e.target.value)}>
                            <option value="all">联系人</option>
                            <option value={NO_CHAT}>未归属聊天（视频 / 文件）</option>
                            {chats.map(c => <option key={c.chat} value={c.chat}>{chatName(c.chat)} · {bytes(c.size)}</option>)}
                        </select>
                        <select className={sizeF ? 'pill on' : 'pill'} value={sizeF} onChange={e => setSizeF(Number(e.target.value))}>
                            <option value={0}>文件大小</option>
                            <option value={1_000_000}>大于 1 MB</option>
                            <option value={10_000_000}>大于 10 MB</option>
                            <option value={100_000_000}>大于 100 MB</option>
                        </select>
                        <select className={acctF !== 'all' ? 'pill on' : 'pill'} value={acctF} onChange={e => setAcctF(e.target.value)}>
                            <option value="all">微信账号</option>
                            {(scan.accounts ?? []).map(a => <option key={a} value={a}>{a}</option>)}
                        </select>
                        {anyFilter && <button className="linkish" onClick={clearFilters}>清除筛选</button>}
                    </div>
                    <div className="wx-count">
                        <span><strong>{filtered.length.toLocaleString()}</strong> 项 · {bytes(filteredSize)}</span>
                        <span className="hint">单击选择 · 双击或按空格键预览</span>
                    </div>
                    <div className="wx-list" ref={listRef} tabIndex={0}
                         onScroll={e => {
                             const el = e.currentTarget
                             if (limit < filtered.length && el.scrollTop + el.clientHeight > el.scrollHeight - 600) setLimit(l => l + STEP)
                         }}
                         onKeyDown={e => {
                             if (e.key === ' ' && picked.one) {
                                 e.preventDefault()
                                 preview(picked.one)
                             }
                         }}>
                        <table className="wx-table">
                            <thead>
                            <tr>
                                <th className="c-check">
                                    <input type="checkbox" ref={headBox} checked={allPicked} disabled={!filtered.length}
                                           onChange={toggleAll} aria-label="选择全部筛选结果"/>
                                </th>
                                <th className={sort.key === 'name' ? 'sortable sorted' : 'sortable'} onClick={() => sortBy('name')}>文件名{arrow('name')}</th>
                                <th className="c-chat">联系人</th>
                                <th className={`c-time sortable${sort.key === 'mtime' ? ' sorted' : ''}`} onClick={() => sortBy('mtime')}>修改时间{arrow('mtime')}</th>
                                <th className={`c-size sortable${sort.key === 'size' ? ' sorted' : ''}`} onClick={() => sortBy('size')}>大小{arrow('size')}</th>
                            </tr>
                            </thead>
                            <tbody>{filtered.slice(0, limit).map(fileRow)}</tbody>
                        </table>
                        {!filtered.length && <div className="wx-empty">没有符合条件的文件。</div>}
                    </div>
                </>}

                {scan && view === 'chats' && <div className="wx-list">
                    <div className="wx-pad">
                        <p className="muted">
                            微信的联系人数据库是加密的，这里只能显示聊天编号。点「查看文件」按时间回忆是哪个聊天，再给它起个名字。
                            只有图片按聊天存放，视频和文件不分聊天。
                        </p>
                        <table className="table">
                            <thead>
                            <tr>
                                <th>聊天</th>
                                <th className="num">文件数</th>
                                <th className="num">大小</th>
                                <th>时间范围</th>
                                <th/>
                            </tr>
                            </thead>
                            <tbody>
                            {chats.map(c => (
                                <tr key={c.chat}>
                                    <td className="name" title={c.chat}>{chatName(c.chat)}</td>
                                    <td className="num">{c.count.toLocaleString()}</td>
                                    <td className="num">{bytes(c.size)}</td>
                                    <td className="nowrap">{dateOf(c.first)} – {dateOf(c.last)}</td>
                                    <td className="num">
                                        <button className="small" onClick={() => setNaming({hash: c.chat, value: aliases[c.chat] ?? ''})}>命名</button>
                                        {' '}
                                        <button className="small" onClick={() => {
                                            clearFilters()
                                            setChatF(c.chat)
                                            setView('all')
                                        }}>查看文件
                                        </button>
                                    </td>
                                </tr>
                            ))}
                            </tbody>
                        </table>
                    </div>
                </div>}

                {scan && view === 'dups' && <div className="wx-list">
                    <div className="wx-pad">
                        <div className="row">
                            <select className="pill" value={dupMin} onChange={e => setDupMin(Number(e.target.value))}>
                                <option value={1}>所有大小</option>
                                <option value={100_000}>只查大于 100 KB</option>
                                <option value={1_000_000}>只查大于 1 MB</option>
                            </select>
                            <button className="primary" onClick={findDups} disabled={dupLoading}>查找重复文件</button>
                            {dupLoading && <>
                                <button onClick={() => api.cancelJob('wechat-dups')}>取消</button>
                                <span className="muted">正在比对内容 {dupProgress}</span>
                            </>}
                        </div>
                        <div className="muted">内容完全相同（SHA-256 一致）才算重复。只读取文件，不改动。</div>
                        {dups && <>
                            <div className="row">
                                <span><strong>{dups.length.toLocaleString()}</strong> 组重复 · 可腾出 {bytes(dupWaste)}</span>
                                <button className="small" disabled={!dups.length}
                                        onClick={() => addAll(dups.flatMap(extras))}>每组保留最新一份，选中其余</button>
                            </div>
                            {dups.slice(0, 200).map(g => (
                                <div className="card" key={g.hash}>
                                    <div className="row" style={{margin: '8px 12px'}}>
                                        <span>{g.paths.length} 份相同 · 每份 {bytes(g.size)}</span>
                                        <span className="grow"/>
                                        <button className="small" onClick={() => addAll(extras(g))}>保留最新，选中其余</button>
                                    </div>
                                    <table className="wx-table">
                                        <tbody>{g.paths.map(p => byPath.get(p)).filter((f): f is Row => !!f).map(fileRow)}</tbody>
                                    </table>
                                </div>
                            ))}
                            {dups.length > 200 && <div className="muted">只显示前 200 组（按可腾出空间排序）。</div>}
                        </>}
                    </div>
                </div>}

                <div className="wx-bar">
                    <span className="status">
                        {selected.size
                            ? <>已选 <strong>{selected.size.toLocaleString()}</strong> 项 · {bytes(picked.size)}</>
                            : <span className="muted">未选择文件</span>}
                    </span>
                    {selected.size > 0 && <button className="linkish" onClick={() => {
                        setSelected(new Set())
                        setResult(null)
                    }}>取消选择</button>}
                    <span className="grow"/>
                    <button className="icon" disabled={!picked.one || picked.one.ext.toLowerCase() === 'dat'}
                            title={picked.one?.ext.toLowerCase() === 'dat' ? '微信把聊天图片加密保存为 .dat，无法预览' : '预览（选中一个文件）'}
                            aria-label="预览" onClick={() => picked.one && preview(picked.one)}>
                        <Icon name="eye"/>
                    </button>
                    <button className="icon" disabled={!picked.one} title="在 Finder 中显示（选中一个文件）" aria-label="在 Finder 中显示"
                            onClick={() => picked.one && api.revealWechat(picked.one.path).catch(fail)}>
                        <Icon name="folder"/>
                    </button>
                    <button className="with-ico" disabled={!picked.chat}
                            title={picked.chat ? '给这个聊天起名' : '选中同一个聊天里的文件后可以标注'}
                            onClick={() => setNaming({hash: picked.chat, value: aliases[picked.chat] ?? ''})}>
                        <Icon name="tag" size={14}/>标注联系人
                    </button>
                    <label className={forced ? 'switch locked' : 'switch'}
                           title={forced ? '只读已被环境变量锁定' : safeMode ? '只读：不会改动任何文件' : '只读已关闭：可以真正移入废纸篓'}>
                        只读
                        <input type="checkbox" checked={safeMode} disabled={forced} onChange={() => onReadOnly(!safeMode)}/>
                        <span className="knob"/>
                    </label>
                    {safeMode
                        ? <button disabled={!selected.size || busy} onClick={trash}
                                  title="只读：只检查并统计，不改动任何文件">模拟移入废纸篓</button>
                        : <button className="danger solid" disabled={!selected.size || busy} onClick={() => setConfirm(true)}>
                            移入废纸篓…</button>}
                </div>
            </section>

            {naming && <div className="overlay">
                <div className="dialog">
                    <h2>标注联系人</h2>
                    <div className="muted">聊天编号 {naming.hash}。留空则恢复显示编号。名称只保存在 MoleLab 自己的配置里。</div>
                    <div className="row">
                        <input className="grow" autoFocus maxLength={60} value={naming.value}
                               onChange={e => setNaming({...naming, value: e.target.value})}
                               onKeyDown={e => e.key === 'Enter' && saveName()}/>
                    </div>
                    <div className="row end">
                        <button onClick={() => setNaming(null)}>取消</button>
                        <button className="primary" onClick={saveName}>保存</button>
                    </div>
                </div>
            </div>}

            {confirm && <Confirm
                title="移入废纸篓？"
                body={<p>将把选中的 <strong>{selected.size.toLocaleString()}</strong> 个微信文件（{bytes(picked.size)}）移入废纸篓。
                    微信里对应的图片、视频或文件会显示为已过期或无法打开。清空废纸篓之前可以恢复。</p>}
                okLabel="移入废纸篓"
                onCancel={() => setConfirm(false)}
                onOk={() => {
                    setConfirm(false)
                    trash()
                }}/>}
        </div>
    )
}
