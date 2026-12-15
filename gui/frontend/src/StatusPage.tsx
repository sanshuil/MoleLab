import {useEffect, useRef, useState} from 'react'
import {api, bytes, errText, pct} from './api'

// warn/crit tint the fill; the Level next to it carries the same news in words.
function Meter({value, label, warn, crit}: { value: number | undefined; label: string; warn?: number; crit?: number }) {
    const v = Math.max(0, Math.min(100, value ?? 0))
    const tone = crit != null && v >= crit ? ' crit' : warn != null && v >= warn ? ' warn' : ''
    return (
        <div className="meter" role="meter" aria-label={label} aria-valuenow={Math.round(v)} aria-valuemin={0}
             aria-valuemax={100} title={`${label} ${v.toFixed(1)}%`}>
            <div className={'meter-fill' + tone} style={{width: `${v}%`}}/>
        </div>
    )
}

// A level is always an icon plus words, never a colour on its own.
function Level({value, warn, crit}: { value: number | undefined; warn: number; crit: number }) {
    if (value == null) return null
    if (value >= crit) return <span className="level level-crit">▲ 很高</span>
    if (value >= warn) return <span className="level level-warn">△ 偏高</span>
    return <span className="level level-ok">✓ 正常</span>
}

function Tile({title, value, sub, children, className}: {
    title: string; value: string; sub?: React.ReactNode; children?: React.ReactNode; className?: string
}) {
    return (
        <div className={className ? `tile ${className}` : 'tile'}>
            <div className="tile-title">{title}</div>
            <div className="tile-value">{value}</div>
            {children}
            {sub && <div className="tile-sub">{sub}</div>}
        </div>
    )
}

export default function StatusPage({active}: { active: boolean }) {
    const [data, setData] = useState<any>(null)
    const [error, setError] = useState('')
    const busy = useRef(false)

    useEffect(() => {
        if (!active) return
        let stopped = false
        const tick = async () => {
            if (busy.current) return
            busy.current = true
            try {
                const next = await api.status()
                if (!stopped) {
                    setData(next)
                    setError('')
                }
            } catch (e) {
                if (!stopped) setError(errText(e))
            } finally {
                busy.current = false
            }
        }
        tick()
        const timer = setInterval(tick, 3000)
        return () => {
            stopped = true
            clearInterval(timer)
        }
    }, [active])

    if (!data) {
        return <div className="page"><h1>系统状态</h1>
            {error ? <div className="error">{error}</div> : <div className="muted">正在读取…</div>}</div>
    }

    const hw = data.hardware ?? {}
    const cpu = data.cpu ?? {}
    const mem = data.memory ?? {}
    const disk = (data.disks ?? [])[0]
    const battery = (data.batteries ?? [])[0]
    const nets: any[] = (data.network ?? []).filter((n: any) => n.ip)
    const rx = nets.reduce((s, n) => s + (n.rx_rate_mbs ?? 0), 0)
    const tx = nets.reduce((s, n) => s + (n.tx_rate_mbs ?? 0), 0)
    const procs: any[] = data.top_processes ?? []

    return (
        <div className="page">
            <h1>系统状态</h1>
            <div className="muted">
                {hw.model} · {hw.cpu_model} · {hw.total_ram} · {hw.os_version} · 已运行 {data.uptime}
            </div>
            {error && <div className="error">刷新失败：{error}</div>}

            <div className="tiles">
                <Tile className="tile-hero" title="健康分" value={String(data.health_score ?? '--')}
                      sub={data.health_score_msg}>
                    <Meter value={data.health_score} label="健康分"/>
                </Tile>
                <Tile title="CPU" value={pct(cpu.usage)}
                      sub={<>负载 {(cpu.load1 ?? 0).toFixed(2)} · {cpu.core_count} 核 <Level value={cpu.usage}
                                                                                           warn={70} crit={90}/></>}>
                    <Meter value={cpu.usage} label="CPU 使用率" warn={70} crit={90}/>
                </Tile>
                <Tile title="内存" value={pct(mem.used_percent)}
                      sub={<>{bytes(mem.used, 1024)} / {bytes(mem.total, 1024)} <Level value={mem.used_percent}
                                                                                    warn={80} crit={92}/></>}>
                    <Meter value={mem.used_percent} label="内存使用率" warn={80} crit={92}/>
                </Tile>
                {disk && <Tile title="磁盘" value={pct(disk.used_percent)}
                               sub={<>剩余 {bytes(disk.total - disk.used)} / {bytes(disk.total)} <Level
                                   value={disk.used_percent} warn={80} crit={90}/></>}>
                    <Meter value={disk.used_percent} label="磁盘使用率" warn={80} crit={90}/>
                </Tile>}
                {battery && <Tile title="电池" value={pct(battery.percent)}
                                  sub={`${battery.status} · 健康 ${battery.health} · 循环 ${battery.cycle_count}`}>
                    <Meter value={battery.percent} label="电池电量"/>
                </Tile>}
                <Tile title="网络" value={`↓ ${rx.toFixed(2)} MB/s`} sub={`↑ ${tx.toFixed(2)} MB/s`}/>
                <Tile title="废纸篓" value={bytes(data.trash_size)}
                      sub={data.trash_approx ? '估算值' : undefined}/>
            </div>

            <h2>占用最高的进程</h2>
            <table className="table">
                <thead>
                <tr>
                    <th>进程</th>
                    <th className="num">PID</th>
                    <th className="num">CPU</th>
                    <th className="num">内存</th>
                </tr>
                </thead>
                <tbody>
                {procs.slice(0, 10).map(p => (
                    <tr key={p.pid}>
                        <td>{p.name}</td>
                        <td className="num">{p.pid}</td>
                        <td className="num">{(p.cpu ?? 0).toFixed(1)}%</td>
                        <td className="num">{p.memory_bytes ? bytes(p.memory_bytes, 1024) : `${(p.memory ?? 0).toFixed(1)}%`}</td>
                    </tr>
                ))}
                </tbody>
            </table>
        </div>
    )
}
