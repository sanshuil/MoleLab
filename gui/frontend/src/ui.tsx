import {MouseEvent as ReactMouseEvent, ReactNode, useEffect, useLayoutEffect, useRef, useState} from 'react'
import {api} from './api'

export function Confirm({title, body, okLabel, onOk, onCancel}: {
    title: string; body: ReactNode; okLabel: string; onOk: () => void; onCancel: () => void
}) {
    // Escape always means "no": the safe answer is one key away.
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onCancel()
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [onCancel])
    return (
        <div className="overlay">
            <div className="dialog">
                <h2>{title}</h2>
                <div>{body}</div>
                <div className="row end">
                    <button className="primary" autoFocus onClick={onCancel}>取消</button>
                    <button className="danger" onClick={onOk}>{okLabel}</button>
                </div>
            </div>
        </div>
    )
}

const ICONS: Record<string, ReactNode> = {
    files: <><path d="M3 4.5h4l1.5 2H15v8.5H3z"/></>,
    large: <><path d="M4 2.5h7l3 3v10H4z"/><path d="M9 8v5M6.8 10.8 9 13l2.2-2.2"/></>,
    dup: <><rect x="6" y="6" width="9" height="9" rx="1.5"/><path d="M12 6V4.5A1.5 1.5 0 0 0 10.500 3h-6A1.500 1.500 0 0 0 3 4.500v6A1.500 1.500 0 0 0 4.500 12H6"/></>,
    chat: <><path d="M3 4h12v8.500H8.500L5 15v-2.500H3z"/></>,
    doc: <><path d="M4.500 2.500h6l3 3v10h-9z"/><path d="M10.500 2.500v3h3M6.800 9.500h4.400M6.800 12h4.400"/></>,
    image: <><rect x="2.500" y="3.500" width="13" height="11" rx="1.500"/><circle cx="6.500" cy="7.500" r="1.200"/><path d="m3 13 3.500-3.500 2.500 2.500 2-2 4 4"/></>,
    video: <><rect x="2.500" y="4.500" width="9" height="9" rx="1.500"/><path d="m11.500 8 4-2.500v7l-4-2.500"/></>,
    audio: <><path d="M7 13V4l7-1.500V11.500"/><circle cx="5" cy="13" r="2"/><circle cx="12" cy="11.500" r="2"/></>,
    archive: <><rect x="3" y="3" width="12" height="12" rx="1.500"/><path d="M9 3v2M9 6.500v2M9 10v1.500"/></>,
    other: <><path d="M4.500 2.500h6l3 3v10h-9z"/><path d="M10.500 2.500v3h3"/></>,
    search: <><circle cx="8" cy="8" r="4.500"/><path d="m11.500 11.500 3.500 3.500"/></>,
    eye: <><path d="M1.500 9S4.500 4 9 4s7.500 5 7.500 5-3 5-7.500 5S1.500 9 1.500 9z"/><circle cx="9" cy="9" r="2"/></>,
    folder: <><path d="M2.500 4.500h4.500l1.500 2h7v8h-13z"/></>,
    tag: <><path d="M2.500 9.500V3h6.500l6.500 6.500-6.500 6.500z"/><circle cx="6" cy="6.500" r="1"/></>,
    refresh: <><path d="M14.500 9A5.500 5.500 0 1 1 12.800 5"/><path d="M13 2v3.500H9.500"/></>,
    status: <><path d="M3 12.500a6 6 0 1 1 12 0"/><path d="m9 12.500 3-4"/></>,
    process: <><rect x="4.500" y="4.500" width="9" height="9" rx="1.500"/><path d="M7 2v2.500M11 2v2.500M7 13.500V16M11 13.500V16M2 7h2.500M2 11h2.500M13.500 7H16M13.500 11H16"/></>,
    analyze: <><circle cx="9" cy="9" r="6.500"/><path d="M9 2.500V9l4.600 4.600"/></>,
    trash: <><path d="M3.500 5h11M7 5V3h4v2M5 5l.700 10h6.600L13 5"/></>,
    wrench: <><path d="M11.500 2.500a3.500 3.500 0 0 0-3.300 4.700L3 12.400 5.600 15l5.200-5.200a3.500 3.500 0 0 0 4.700-3.300l-2.200 2.200-2.300-.700-.700-2.300z"/></>,
    clock: <><circle cx="9" cy="9" r="6.500"/><path d="M9 5.500V9l2.500 1.500"/></>,
    chevron: <><path d="m7 4.500 4.500 4.500L7 13.500"/></>,
    home: <><path d="M3 8.500 9 3.500l6 5V15H3z"/><path d="M7.500 15v-4h3v4"/></>,
    download: <><path d="M9 3v8M5.800 8 9 11.200 12.200 8"/><path d="M3.500 13.500v1.500h11v-1.500"/></>,
    apps: <><rect x="3" y="3" width="5" height="5" rx="1.200"/><rect x="10" y="3" width="5" height="5" rx="1.200"/><rect x="3" y="10" width="5" height="5" rx="1.200"/><rect x="10" y="10" width="5" height="5" rx="1.200"/></>,
    gear: <><circle cx="9" cy="9" r="2.300"/><path d="M9 1.800v2M9 14.200v2M1.800 9h2M14.200 9h2M3.900 3.900l1.400 1.400M12.700 12.700l1.400 1.400M3.900 14.100l1.400-1.400M12.700 5.300l1.400-1.400"/></>,
    broom: <><path d="M11 2.500 9 8M5 8h8l1.500 7.500h-11z"/><path d="M7.500 15.500v-3M10.500 15.500v-3"/></>,
}

// "Show in Finder" on a row: an icon button, so long tables are not a column
// of identical labels. The person decides in Finder what to do with the item.
export function RevealButton({path}: { path: string }) {
    return (
        <button className="icon small" title="在 Finder 中显示" aria-label="在 Finder 中显示"
                onClick={() => api.reveal(path).catch(() => {
                })}>
            <Icon name="folder"/>
        </button>
    )
}

// What a page shows before it has anything to list.
export function Empty({icon, title, children}: { icon: string; title: string; children?: ReactNode }) {
    return (
        <div className="empty">
            <span className="empty-icon"><Icon name={icon} size={22}/></span>
            <h2>{title}</h2>
            {children}
        </div>
    )
}

export function Icon({name, size = 16}: { name: string; size?: number }) {
    return (
        <svg className="ico" width={size} height={size} viewBox="0 0 18 18" fill="none" stroke="currentColor"
             strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            {ICONS[name] ?? ICONS.other}
        </svg>
    )
}

// ---- right-click menus ----

export type MenuItem =
    | { label: string; onClick?: () => void; danger?: boolean; disabled?: boolean; hint?: string; key?: string }
    | 'sep'

interface MenuState {
    x: number
    y: number
    items: MenuItem[]
}

let showMenu: ((m: MenuState) => void) | null = null
let showToast: ((text: string) => void) | null = null

// openMenu shows a context menu at the pointer. Use it as an onContextMenu
// handler; one host (ContextMenuHost) draws every menu in the app.
export function openMenu(e: ReactMouseEvent, items: MenuItem[]) {
    e.preventDefault()
    e.stopPropagation()
    showMenu?.({x: e.clientX, y: e.clientY, items})
}

export function toast(text: string) {
    showToast?.(text)
}

export function copyText(text: string, what = '') {
    api.copy(text).then(ok => toast(ok ? `已复制${what}` : '复制失败')).catch(() => toast('复制失败'))
}

export function ContextMenuHost() {
    const [menu, setMenu] = useState<MenuState | null>(null)
    const [pos, setPos] = useState({x: 0, y: 0})
    const [focus, setFocus] = useState(-1)
    const [note, setNote] = useState('')
    const ref = useRef<HTMLDivElement>(null)
    const noteTimer = useRef(0)

    useEffect(() => {
        showMenu = m => {
            setMenu(m)
            setFocus(-1)
        }
        showToast = text => {
            setNote(text)
            clearTimeout(noteTimer.current)
            noteTimer.current = window.setTimeout(() => setNote(''), 1600)
        }
        return () => {
            showMenu = null
            showToast = null
        }
    }, [])

    // Keep the menu inside the window.
    useLayoutEffect(() => {
        if (!menu || !ref.current) return
        const r = ref.current.getBoundingClientRect()
        setPos({
            x: Math.max(4, Math.min(menu.x, window.innerWidth - r.width - 4)),
            y: Math.max(4, Math.min(menu.y, window.innerHeight - r.height - 4)),
        })
    }, [menu])

    useEffect(() => {
        if (!menu) return
        const close = () => setMenu(null)
        const onDown = (e: MouseEvent) => {
            if (!ref.current?.contains(e.target as Node)) close()
        }
        const live = menu.items.map((it, i) => it !== 'sep' && !it.disabled ? i : -1).filter(i => i >= 0)
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.stopPropagation()
                close()
            } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault()
                if (!live.length) return
                const at = live.indexOf(focus)
                const step = e.key === 'ArrowDown' ? 1 : -1
                setFocus(live[(at + step + live.length) % live.length] ?? live[0])
            } else if (e.key === 'Enter' && focus >= 0) {
                e.preventDefault()
                const it = menu.items[focus]
                close()
                if (it !== 'sep') it.onClick?.()
            }
        }
        window.addEventListener('mousedown', onDown, true)
        window.addEventListener('keydown', onKey, true)
        window.addEventListener('blur', close)
        window.addEventListener('resize', close)
        document.addEventListener('scroll', close, true)
        return () => {
            window.removeEventListener('mousedown', onDown, true)
            window.removeEventListener('keydown', onKey, true)
            window.removeEventListener('blur', close)
            window.removeEventListener('resize', close)
            document.removeEventListener('scroll', close, true)
        }
    }, [menu, focus])

    return <>
        {menu && <div className="ctx" ref={ref} role="menu" style={{left: pos.x, top: pos.y}}
                      onContextMenu={e => e.preventDefault()}>
            {menu.items.map((it, i) => it === 'sep'
                ? <div key={`sep${i}`} className="ctx-sep"/>
                : <button key={it.key ?? it.label} role="menuitem" disabled={it.disabled}
                          className={(it.danger ? 'danger ' : '') + (focus === i ? 'focus' : '')}
                          title={it.hint ?? ''} onMouseEnter={() => setFocus(i)}
                          onClick={() => {
                              setMenu(null)
                              it.onClick?.()
                          }}>
                    {it.label}
                    {it.disabled && it.hint && <span className="ctx-hint">{it.hint}</span>}
                </button>)}
        </div>}
        {note && <div className="toast" role="status">{note}</div>}
    </>
}
