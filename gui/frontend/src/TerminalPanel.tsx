import {useEffect, useRef, useState} from 'react'
import {Terminal} from '@xterm/xterm'
import {FitAddon} from '@xterm/addon-fit'
import {api, errText, Task} from './api'

function decode(b64: string): Uint8Array {
    const bin = atob(b64)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
}

type Phase = 'starting' | 'running' | 'done' | 'failed'

// Runs one Mole task in a real terminal. Mole's own prompts ask for
// confirmation here; this panel only relays keys the person types.
export default function TerminalPanel({task, onClose}: { task: Task; onClose: () => void }) {
    const host = useRef<HTMLDivElement>(null)
    const idRef = useRef(0)
    const [phase, setPhase] = useState<Phase>('starting')
    const [command, setCommand] = useState('')
    const [dryRun, setDryRun] = useState(task.dryRun)
    const [exitCode, setExitCode] = useState<number | null>(null)
    const [error, setError] = useState('')

    useEffect(() => {
        const term = new Terminal({
            fontFamily: 'Menlo, Monaco, "SF Mono", monospace',
            fontSize: 12.5,
            cursorBlink: true,
            scrollback: 5000,
            theme: {background: '#111214', foreground: '#e6e6e6'},
        })
        const fit = new FitAddon()
        term.loadAddon(fit)
        term.open(host.current!)
        fit.fit()

        let alive = true
        const pending: { id: number; data?: string; code?: number }[] = []
        const handle = (ev: { id: number; data?: string; code?: number }) => {
            if (ev.id !== idRef.current) return
            if (ev.data !== undefined) term.write(decode(ev.data))
            if (ev.code !== undefined) {
                setExitCode(ev.code)
                setPhase('done')
            }
        }
        const receive = (ev: { id: number; data?: string; code?: number }) => {
            if (idRef.current === 0) pending.push(ev)
            else handle(ev)
        }
        const offData = api.on('term:data', receive)
        const offExit = api.on('term:exit', receive)

        api.termStart(task, term.cols, term.rows).then(info => {
            if (!alive) {
                api.termStop(info.id)
                return
            }
            idRef.current = info.id
            setCommand(info.command)
            setDryRun(info.dryRun)
            setPhase('running')
            pending.splice(0).forEach(handle)
            term.focus()
        }).catch(e => {
            setError(errText(e))
            setPhase('failed')
        })

        const input = term.onData(data => {
            if (idRef.current) api.termWrite(idRef.current, data)
        })
        const observer = new ResizeObserver(() => {
            fit.fit()
            if (idRef.current) api.termResize(idRef.current, term.cols, term.rows)
        })
        observer.observe(host.current!)

        return () => {
            alive = false
            observer.disconnect()
            input.dispose()
            offData()
            offExit()
            if (idRef.current) api.termStop(idRef.current)
            term.dispose()
        }
    }, [task])

    const running = phase === 'starting' || phase === 'running'
    return (
        <div className="overlay">
            <div className="term-panel">
                <div className="term-head">
                    <strong>{task.title}</strong>
                    <span className={dryRun ? 'badge badge-safe' : 'badge badge-real'}>
                        {dryRun ? '◎ 预览，不会改动任何文件' : '⚠ 真实执行'}
                    </span>
                    {command && <code>{command}</code>}
                    <span className="grow"/>
                    {phase === 'done' && <span className="muted">已结束，退出码 {exitCode}</span>}
                    {running && idRef.current !== 0 &&
                        <button onClick={() => api.termStop(idRef.current)}>停止 (Ctrl-C)</button>}
                    <button onClick={onClose}>{running ? '停止并关闭' : '关闭'}</button>
                </div>
                {error && <div className="error">无法启动：{error}</div>}
                <div className="term-host" ref={host}/>
                <div className="term-foot muted">
                    在此终端里直接操作：方向键选择，Enter 确认，Ctrl-C 取消。所有确认都由你本人按键完成。
                </div>
            </div>
        </div>
    )
}
