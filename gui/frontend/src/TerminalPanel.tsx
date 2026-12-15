import {useEffect, useRef, useState} from 'react'
import {ITheme, Terminal} from '@xterm/xterm'
import {FitAddon} from '@xterm/addon-fit'
import {api, errText, Task} from './api'

function decode(b64: string): Uint8Array {
    const bin = atob(b64)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
}

// Terminal colours that match the app. Mole prints yellow, green and dim text;
// the light palette darkens them so they stay readable on white.
const LIGHT: ITheme = {
    background: '#fbfbfa', foreground: '#1d1d1f', cursor: '#0f9d6e', cursorAccent: '#fbfbfa',
    selectionBackground: 'rgba(15,157,110,0.22)',
    black: '#1d1d1f', red: '#c4302b', green: '#0a7d3b', yellow: '#9a6700', blue: '#1f62c4',
    magenta: '#8a3fb8', cyan: '#0b7a8a', white: '#6e6e73',
    brightBlack: '#8e8e93', brightRed: '#d0342c', brightGreen: '#0f9d6e', brightYellow: '#b07800',
    brightBlue: '#2f6fc4', brightMagenta: '#9b4fd0', brightCyan: '#108a9c', brightWhite: '#3a3a3c',
}
const DARK: ITheme = {
    background: '#151517', foreground: '#e9e9ec', cursor: '#2bbf8c', cursorAccent: '#151517',
    selectionBackground: 'rgba(43,191,140,0.28)',
    black: '#2c2c2e', red: '#ff6961', green: '#32c759', yellow: '#f0b232', blue: '#6aa8f0',
    magenta: '#c08cf0', cyan: '#5ad1e0', white: '#d1d1d6',
    brightBlack: '#8e8e93', brightRed: '#ff8a80', brightGreen: '#5fe08a', brightYellow: '#ffd060',
    brightBlue: '#8cbcf5', brightMagenta: '#d4a8f5', brightCyan: '#86e3ee', brightWhite: '#ffffff',
}

const termTheme = () => document.documentElement.dataset.theme === 'dark' ? DARK : LIGHT

type Phase = 'starting' | 'running' | 'done' | 'failed'

const KINDS: Record<string, string> = {
    clean: '清理', uninstall: '卸载', optimize: '优化', purge: '项目清理',
}

// Runs one Mole task in a real terminal. Mole's own prompts ask for
// confirmation here; this panel only relays keys the person types.
export default function TerminalPanel({task, onClose}: { task: Task; onClose: () => void }) {
    const host = useRef<HTMLDivElement>(null)
    const termRef = useRef<Terminal | null>(null)
    const idRef = useRef(0)
    const [phase, setPhase] = useState<Phase>('starting')
    const [command, setCommand] = useState('')
    const [dryRun, setDryRun] = useState(task.dryRun)
    const [exitCode, setExitCode] = useState<number | null>(null)
    const [error, setError] = useState('')
    const [started] = useState(() => Date.now())
    const [elapsed, setElapsed] = useState(0)

    useEffect(() => {
        const term = new Terminal({
            fontFamily: '"SF Mono", Menlo, Monaco, monospace',
            fontSize: 12.5,
            lineHeight: 1.25,
            cursorBlink: true,
            cursorStyle: 'bar',
            scrollback: 5000,
            theme: termTheme(),
        })
        termRef.current = term
        const fit = new FitAddon()
        term.loadAddon(fit)
        term.open(host.current!)
        fit.fit()

        // Follow the app's light/dark switch while the panel is open.
        const themeWatch = new MutationObserver(() => {
            term.options.theme = termTheme()
        })
        themeWatch.observe(document.documentElement, {attributes: true, attributeFilter: ['data-theme']})

        let alive = true
        const pending: { id: number; data?: string; code?: number }[] = []
        const handle = (ev: { id: number; data?: string; code?: number }) => {
            if (ev.id !== idRef.current) return
            if (ev.data !== undefined) term.write(decode(ev.data))
            if (ev.code !== undefined) {
                term.options.cursorBlink = false
                term.write('\x1b[?25l') // hide the cursor: nothing more to type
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
            themeWatch.disconnect()
            input.dispose()
            offData()
            offExit()
            if (idRef.current) api.termStop(idRef.current)
            term.dispose()
            termRef.current = null
        }
    }, [task])

    const running = phase === 'starting' || phase === 'running'

    useEffect(() => {
        if (!running) return
        const t = window.setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000)
        return () => window.clearInterval(t)
    }, [running, started])

    // Once finished, Esc or Enter closes, like a sheet.
    useEffect(() => {
        if (running) return
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape' || e.key === 'Enter') onClose()
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [running, onClose])

    const ok = phase === 'done' && exitCode === 0
    const state = phase === 'failed' ? 'fail' : running ? 'run' : ok ? 'ok' : 'fail'
    const time = elapsed >= 60 ? `${Math.floor(elapsed / 60)} 分 ${elapsed % 60} 秒` : `${elapsed} 秒`
    const kind = KINDS[task.kind] ?? task.kind

    return (
        <div className="overlay">
            <div className="term-panel">
                <div className="term-head">
                    <span className={`term-state ${state}`} aria-hidden>
                        {state === 'run' ? <span className="spinner"/> : state === 'ok' ? '✓' : '!'}
                    </span>
                    <div className="term-title">
                        <strong>{task.title}</strong>
                        <div className="term-sub">
                            <span className={dryRun ? 'chip safe' : 'chip real'}>{dryRun ? '预览 · 不改动文件' : '真实执行'}</span>
                            {command && <code title="实际运行的 Mole 命令">{command}</code>}
                        </div>
                    </div>
                    <span className="grow"/>
                    {running && idRef.current !== 0 &&
                        <button onClick={() => api.termStop(idRef.current)}>停止</button>}
                    {running && <button onClick={onClose}>停止并关闭</button>}
                </div>
                {error && <div className="error">无法启动：{error}</div>}
                <div className="term-body" onMouseDown={() => termRef.current?.focus()}>
                    <div className="term-host" ref={host}/>
                </div>
                {running
                    ? <div className="term-foot">
                        <span className="muted">Mole 正在{dryRun ? '预览' : ''}{kind} · {time}</span>
                        <span className="grow"/>
                        <span className="keys">
                            <kbd>↑</kbd><kbd>↓</kbd> 选择 <kbd>Space</kbd> 勾选 <kbd>Enter</kbd> 确认 <kbd>⌃C</kbd> 取消
                        </span>
                    </div>
                    : <div className={`term-foot result ${state}`}>
                        <span>
                            {phase === 'failed' ? '没有启动'
                                : ok ? (dryRun ? `预览完成，没有改动任何文件（${time}）` : `${kind}完成（${time}）`)
                                    : exitCode === 130 ? '已取消' : `Mole 结束时报告了问题（退出码 ${exitCode}），详情见上方输出`}
                        </span>
                        <span className="grow"/>
                        <button className="primary" autoFocus onClick={onClose}>完成</button>
                    </div>}
            </div>
        </div>
    )
}
