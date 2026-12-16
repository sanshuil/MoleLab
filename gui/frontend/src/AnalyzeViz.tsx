import {MouseEvent as ReactMouseEvent, useEffect, useRef, useState} from 'react'
import {AnalyzeEntry, bytes} from './api'

// One mark in the chart: a single entry, or every entry past the colored
// slots folded into "其他". Colors are assigned by size order within the
// folder and never cycle: eight slots at most, the rest share one gray.
export interface Slice {
    key: string
    name: string
    size: number
    share: number
    color: string
    entry?: AnalyzeEntry
    count?: number
}

export const OTHER = '__other'
const SLOTS = 8

export function buildSlices(entries: AnalyzeEntry[], total: number): Slice[] {
    const sized = entries.filter(e => e.size > 0)
    const base = total > 0 ? total : sized.reduce((s, e) => s + e.size, 0) || 1
    const colored = sized.length <= SLOTS ? sized : sized.slice(0, SLOTS - 1)
    const rest = sized.slice(colored.length)
    const out: Slice[] = colored.map((e, i) => ({
        key: e.path, name: e.name, size: e.size, share: e.size / base, color: `var(--s${i + 1})`, entry: e,
    }))
    if (rest.length) {
        const size = rest.reduce((s, e) => s + e.size, 0)
        out.push({key: OTHER, name: `其他 ${rest.length} 项`, size, share: size / base, color: 'var(--s-other)', count: rest.length})
    }
    return out
}

export function percent(share: number) {
    if (share <= 0) return '0%'
    if (share < 0.001) return '<0.1%'
    return share < 0.1 ? `${(share * 100).toFixed(1)}%` : `${Math.round(share * 100)}%`
}

export interface VizProps {
    slices: Slice[]
    hover: string | null
    onHover: (key: string | null) => void
    onPick: (s: Slice) => void
    onMenu: (e: ReactMouseEvent, s: Slice) => void
}

interface Tip {
    x: number
    y: number
    slice: Slice
}

function Tooltip({tip}: { tip: Tip | null }) {
    if (!tip) return null
    const s = tip.slice
    const left = Math.min(tip.x + 14, window.innerWidth - 240)
    return (
        <div className="viz-tip" style={{left, top: tip.y + 16}}>
            <div className="viz-tip-name"><i style={{background: s.color}}/>{s.name}</div>
            <div className="viz-tip-num">{bytes(s.size)} · {percent(s.share)}</div>
            <div className="viz-tip-hint">
                {s.entry?.is_dir ? '点击进入' : s.count ? '在下方列表中查看' : '文件'}
            </div>
        </div>
    )
}

function useTip(onHover: (key: string | null) => void) {
    const [tip, setTip] = useState<Tip | null>(null)
    return {
        tip,
        move: (e: ReactMouseEvent, slice: Slice) => {
            setTip({x: e.clientX, y: e.clientY, slice})
            onHover(slice.key)
        },
        leave: () => {
            setTip(null)
            onHover(null)
        },
    }
}

interface Rect {
    x: number
    y: number
    w: number
    h: number
}

function worst(row: number[], side: number) {
    const s = row.reduce((a, b) => a + b, 0)
    const max = Math.max(...row)
    const min = Math.min(...row)
    return Math.max((side * side * max) / (s * s), (s * s) / (side * side * min))
}

// Squarified treemap layout (Bruls, Huizing, van Wijk) over sizes sorted
// largest first, so tiles stay close to square and easy to compare.
function squarify(sizes: number[], width: number, height: number): Rect[] {
    const total = sizes.reduce((a, b) => a + b, 0)
    if (!total || width <= 0 || height <= 0) return []
    const scaled = sizes.map(s => (s * width * height) / total)
    const out: Rect[] = []
    let x = 0, y = 0, w = width, h = height, i = 0
    while (i < scaled.length) {
        const side = Math.min(w, h)
        let row = [scaled[i]]
        let j = i + 1
        while (j < scaled.length) {
            const next = [...row, scaled[j]]
            if (worst(next, side) > worst(row, side)) break
            row = next
            j++
        }
        const sum = row.reduce((a, b) => a + b, 0)
        if (w >= h) {
            const cw = sum / h
            let yy = y
            for (const r of row) {
                out.push({x, y: yy, w: cw, h: r / cw})
                yy += r / cw
            }
            x += cw
            w -= cw
        } else {
            const rh = sum / w
            let xx = x
            for (const r of row) {
                out.push({x: xx, y, w: r / rh, h: rh})
                xx += r / rh
            }
            y += rh
            h -= rh
        }
        i = j
    }
    return out
}

export function Treemap({slices, hover, onHover, onPick, onMenu}: VizProps) {
    const box = useRef<HTMLDivElement>(null)
    const [width, setWidth] = useState(0)
    const {tip, move, leave} = useTip(onHover)
    const height = 280

    useEffect(() => {
        const el = box.current
        if (!el) return
        const ro = new ResizeObserver(() => setWidth(el.clientWidth))
        ro.observe(el)
        setWidth(el.clientWidth)
        return () => ro.disconnect()
    }, [])

    const rects = squarify(slices.map(s => s.size), width, height)
    return (
        <div className="treemap" ref={box} style={{height}} onMouseLeave={leave}>
            {rects.map((r, i) => {
                const s = slices[i]
                const big = r.w > 84 && r.h > 44
                const named = r.w > 46 && r.h > 22
                const cls = ['tm-tile', s.entry?.is_dir ? 'dir' : '', hover && hover !== s.key ? 'dim' : '',
                    hover === s.key ? 'on' : ''].join(' ')
                return (
                    <div key={s.key} className={cls}
                         style={{left: r.x + 1, top: r.y + 1, width: Math.max(r.w - 2, 0), height: Math.max(r.h - 2, 0),
                             ['--c' as string]: s.color}}
                         onMouseMove={e => move(e, s)} onClick={() => onPick(s)}
                         onContextMenu={e => onMenu(e, s)}>
                        {named && <div className="tm-name">{s.name}</div>}
                        {big && <div className="tm-size">{bytes(s.size)} · {percent(s.share)}</div>}
                    </div>
                )
            })}
            <Tooltip tip={tip}/>
        </div>
    )
}

function arc(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number) {
    const p = (r: number, a: number) => `${cx + r * Math.sin(a)} ${cy - r * Math.cos(a)}`
    const large = a1 - a0 > Math.PI ? 1 : 0
    return `M${p(r1, a0)} A${r1} ${r1} 0 ${large} 1 ${p(r1, a1)} L${p(r0, a1)} A${r0} ${r0} 0 ${large} 0 ${p(r0, a0)} Z`
}

export function Donut({slices, hover, onHover, onPick, onMenu, total}: VizProps & { total: number }) {
    const {tip, move, leave} = useTip(onHover)
    const size = 220, c = size / 2, r1 = 104, r0 = 66
    const sum = slices.reduce((a, s) => a + s.size, 0) || 1
    const focus = slices.find(s => s.key === hover)
    let a = 0
    return (
        <div className="donut">
            <div className="donut-chart" onMouseLeave={leave}>
                <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label="空间占比环形图">
                    {slices.map(s => {
                        const a0 = a
                        const a1 = a + (s.size / sum) * Math.PI * 2
                        a = a1
                        const end = Math.min(a1, a0 + Math.PI * 2 - 0.0001)
                        const grow = hover === s.key ? 4 : 0
                        return <path key={s.key} d={arc(c, c, r0, r1 + grow - 4, a0, end)}
                                     className={`donut-slice${s.entry?.is_dir ? ' dir' : ''}${hover && hover !== s.key ? ' dim' : ''}`}
                                     style={{fill: s.color}}
                                     onMouseMove={e => move(e, s)} onClick={() => onPick(s)}
                                     onContextMenu={e => onMenu(e, s)}/>
                    })}
                </svg>
                <div className="donut-center">
                    <div className="donut-num">{bytes(focus ? focus.size : total)}</div>
                    <div className="donut-label">{focus ? percent(focus.share) : '合计'}</div>
                </div>
            </div>
            <ul className="legend">
                {slices.map(s => (
                    <li key={s.key} className={`${s.entry?.is_dir ? 'dir' : ''}${hover === s.key ? ' on' : ''}`}
                        onMouseEnter={() => onHover(s.key)} onMouseLeave={() => onHover(null)}
                        onClick={() => onPick(s)} onContextMenu={e => onMenu(e, s)}>
                        <i style={{background: s.color}}/>
                        <span className="legend-name">{s.name}</span>
                        <span className="legend-num">{bytes(s.size)}</span>
                        <span className="legend-pct">{percent(s.share)}</span>
                    </li>
                ))}
            </ul>
            <Tooltip tip={tip}/>
        </div>
    )
}
