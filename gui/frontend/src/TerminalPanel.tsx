import {useEffect, useRef, useState} from 'react'
import {ITheme, Terminal} from '@xterm/xterm'
import {FitAddon} from '@xterm/addon-fit'
import {api, errText, Task} from './api'
import {humanBytes, parseTaskScreen, sectionName, sectionTotal, sizeBytes, TaskItem, TaskModel, TaskPrompt} from './taskModel'
import {RevealButton} from './ui'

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
type View = 'overview' | 'terminal'

const KINDS: Record<string, string> = {
    clean: '清理', uninstall: '卸载', optimize: '优化', purge: '项目清理', update: '更新 Mole',
}

// Mole's wording, in the app's language. Anything not listed stays as Mole wrote it.
const PHRASES: [RegExp, string][] = [
    [/^Dry run complete - no changes made$/i, '预览完成，没有改动任何文件'],
    [/^Dry run complete;.*$/i, '预览完成，以上就是计划，没有移除任何应用'],
    [/^Cleanup complete$/i, '清理完成'],
    [/^Uninstall complete$/i, '卸载完成'],
    [/^Optimization complete$/i, '优化完成'],
    [/^Clean Your Mac$/i, '清理 Mac'],
    [/^Dry Run Mode, Preview only, no deletions$/i, '预览模式：只列出，不删除'],
    [/^DRY RUN MODE, No app files or settings will be modified$/i, '预览模式：不会改动任何应用文件或设置'],
    [/^Potential space:/i, '预计可释放：'],
    [/^Space freed:/i, '已释放：'],
    [/^Detailed file list:/i, '详细清单：'],
    [/^Skipped in this preview/i, '本次预览跳过'],
    [/^Matched (\d+) app\(s\):?$/i, '匹配到 $1 个应用'],
    [/^Whitelist: (\d+) core patterns active$/i, '白名单：$1 条核心规则生效'],
    [/^Apple Silicon \| Free space:/i, 'Apple 芯片 · 可用空间：'],
    [/^Intel \| Free space:/i, 'Intel · 可用空间：'],
    [/^System caches need sudo, run .*$/i, '系统级缓存需要管理员权限，本次预览未包含'],
]

function zh(s: string) {
    for (const [re, to] of PHRASES) if (re.test(s)) return s.replace(re, to)
    return s
}

function detailText(it: TaskItem) {
    return it.detail
        .replace(it.size, '')
        .replace(/(\d+\+?) items?/g, '$1 项')
        .replace(/(\d+\+?) dirs?/g, '$1 个目录')
        .replace(/\bwould clean\b/g, '可清理')
        .replace(/\bwould empty\b/g, '将清空')
        .replace(/\bmanual review\b/g, '需手动查看')
        .replace(/\s*\bdry\b\s*$/, '')
        .replace(/^Last: Unknown$/i, '上次使用：未知')
        .replace(/^Last: (\d+)y ago$/i, '上次使用：$1 年前')
        .replace(/^Last: (\d+)mo ago$/i, '上次使用：$1 个月前')
        .replace(/^Last: (\d+)d ago$/i, '上次使用：$1 天前')
        .replace(/^Last: (\d+)h ago$/i, '上次使用：$1 小时前')
        .replace(/^[\s,·]+|[\s,·]+$/g, '')
}

const ACTIVITY: [RegExp, string][] = [
    [/^Scanning\b/i, '正在扫描'], [/^Cleaning\b/i, '正在清理'], [/^Removing\b/i, '正在移除'],
    [/^Checking\b/i, '正在检查'], [/^Analyzing\b/i, '正在分析'], [/^Calculating\b/i, '正在计算'],
]
const activityText = (s: string) => {
    for (const [re, to] of ACTIVITY) if (re.test(s)) return s.replace(re, to)
    return s
}

const TONE_GLYPH: Record<string, string> = {
    ok: '✓', dry: '○', warn: '◎', review: '⊙', err: '!', info: '•', plain: '',
}

function Item({it}: { it: TaskItem }) {
    const detail = detailText(it)
    return (
        <div className={`task-item ${it.tone}${!it.sub && it.tone === 'warn' ? ' group' : ''}`}>
            <span className="glyph" aria-hidden>{TONE_GLYPH[it.tone]}</span>
            <span className="label" title={it.label}>{zh(it.label)}</span>
            {detail && <span className="detail">{detail}</span>}
            <span className="size">{it.size}</span>
            {it.label.startsWith('/') && <RevealButton path={it.label}/>}
        </div>
    )
}

// Turns Mole's prompt into buttons. Each button sends exactly the key Mole
// asks for, so Mole's own confirmation and sudo logic stay in charge.
function PromptCard({prompt, send, showTerminal, real}: {
    prompt: TaskPrompt; send: (s: string) => void; showTerminal: () => void; real: boolean
}) {
    const [pw, setPw] = useState('')
    if (prompt.kind === 'sudo-gate') return (
        <div className="prompt-card">
            <div className="prompt-icon">⚙</div>
            <div className="prompt-body">
                <strong>系统级缓存需要管理员权限</strong>
                <p>授权后 Mole 会一并清理系统缓存；跳过则只清理你自己的文件。授权用 Touch ID 或登录密码，在 macOS 自己的窗口里完成。</p>
                <div className="row">
                    <button className="primary" autoFocus onClick={() => send('\r')}>授权并继续</button>
                    <button onClick={() => send(' ')}>跳过系统缓存</button>
                    <span className="grow"/>
                    <button onClick={() => send('\x1b')}>取消</button>
                </div>
            </div>
        </div>
    )
    if (prompt.kind === 'auth') return (
        <div className="prompt-card">
            <div className="prompt-icon"><span className="spinner"/></div>
            <div className="prompt-body">
                <strong>等待授权</strong>
                <p>请在系统弹出的窗口中用 Touch ID 或登录密码授权。如果取消了弹窗，这里会改为输入密码。</p>
            </div>
        </div>
    )
    if (prompt.kind === 'password') return (
        <div className="prompt-card">
            <div className="prompt-icon">🔑</div>
            <form className="prompt-body" onSubmit={e => {
                e.preventDefault()
                send(pw + '\r')
                setPw('')
            }}>
                <strong>输入登录密码</strong>
                <p>密码直接交给 macOS 的 sudo，MoleLab 不保存。</p>
                <div className="row">
                    <input type="password" autoFocus className="grow" value={pw} placeholder="登录密码"
                           onChange={e => setPw(e.target.value)}/>
                    <button className="primary" type="submit">授权</button>
                    <button type="button" onClick={() => send('\x03')}>取消</button>
                </div>
            </form>
        </div>
    )
    if (prompt.kind === 'confirm') {
        const m = /Remove (\d+) apps?\(?s?\)?,\s*([\d.]+\s?[KMGT]?B)/i.exec(prompt.text)
        return (
            <div className="prompt-card danger">
                <div className="prompt-icon">!</div>
                <div className="prompt-body">
                    <strong>{m ? `确认卸载 ${m[1]} 个应用，共 ${m[2]}` : '确认卸载'}</strong>
                    <p>
                        {/personal data/i.test(prompt.text) ? '包含上方列出的个人数据。' : ''}
                        {/Running/i.test(prompt.text) ? '有应用正在运行，Mole 会先让它退出。' : ''}
                        {real ? '文件会移到废纸篓，可以恢复。' : ''}
                    </p>
                    <div className="row">
                        <button className="danger" onClick={() => send('\r')}>确认卸载</button>
                        <button autoFocus onClick={() => send('\x1b')}>取消</button>
                        <span className="grow"/>
                        {prompt.personal && <button className="linkish" onClick={() => {
                            showTerminal()
                            send('d')
                        }}>选择要移除的个人数据…</button>}
                    </div>
                </div>
            </div>
        )
    }
    return (
        <div className="prompt-card">
            <div className="prompt-icon">?</div>
            <div className="prompt-body">
                <strong>Mole 在等你回应</strong>
                <p><code>{prompt.text}</code></p>
                <div className="row">
                    <button className="primary" onClick={showTerminal}>到终端里回应</button>
                </div>
            </div>
        </div>
    )
}

function readScreen(term: Terminal): TaskModel {
    const b = term.buffer.active
    const lines: string[] = []
    let cursor = 0
    for (let i = 0; i < b.length; i++) {
        const line = b.getLine(i)
        if (!line) continue
        const text = line.translateToString(true)
        if (line.isWrapped && lines.length) lines[lines.length - 1] += text
        else lines.push(text)
        if (i === b.baseY + b.cursorY) cursor = lines.length - 1
    }
    return parseTaskScreen(lines, cursor)
}

// Runs one Mole task in a pty and shows it as a native progress view. The
// terminal stays mounted underneath: it is what Mole draws into, the
// overview is read from it, and it is one click away for anything the
// overview does not understand (menus, pickers).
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
    const [view, setView] = useState<View>('overview')
    const [model, setModel] = useState<TaskModel | null>(null)
    const [status, setStatus] = useState('')
    const [alt, setAlt] = useState(false)
    const [quiet, setQuiet] = useState(false)
    const [open, setOpen] = useState<Record<string, boolean>>({})
    const lastData = useRef(Date.now())
    const viewRef = useRef(view)
    viewRef.current = view
    // Mole exits 0 when its own prompt is cancelled (ESC at the uninstall
    // confirmation or the sudo gate) and prints nothing, so remember the
    // last answer given to a prompt to tell a cancel from a finished run.
    const promptRef = useRef<TaskPrompt | null>(null)
    promptRef.current = model?.prompt ?? null
    const cancelledRef = useRef(false)
    const noteAnswer = (data: string) => {
        if (!promptRef.current) return
        cancelledRef.current = data === '\x1b' || data === '\x03'
    }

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

        // Mole reports working / blocked / done over OSC 7501 (lib/core/ui.sh).
        const osc = term.parser.registerOscHandler(7501, data => {
            setStatus(data)
            return true
        })

        // Full-screen menus (pickers, purge, the personal-data chooser) are
        // only usable as a terminal; follow them there and back.
        let autoSwitched = false
        const bufWatch = term.buffer.onBufferChange(buf => {
            const isAlt = buf.type === 'alternate'
            setAlt(isAlt)
            if (isAlt && viewRef.current === 'overview') {
                autoSwitched = true
                setView('terminal')
                term.focus()
            } else if (!isAlt && autoSwitched) {
                autoSwitched = false
                setView('overview')
            }
        })

        let parseTimer = 0
        const scheduleParse = () => {
            if (parseTimer) return
            parseTimer = window.setTimeout(() => {
                parseTimer = 0
                setModel(readScreen(term))
            }, 120)
        }

        const themeWatch = new MutationObserver(() => {
            term.options.theme = termTheme()
        })
        themeWatch.observe(document.documentElement, {attributes: true, attributeFilter: ['data-theme']})

        let alive = true
        const pending: { id: number; data?: string; code?: number }[] = []
        const handle = (ev: { id: number; data?: string; code?: number }) => {
            if (ev.id !== idRef.current) return
            if (ev.data !== undefined) {
                lastData.current = Date.now()
                setQuiet(false)
                term.write(decode(ev.data), scheduleParse)
            }
            if (ev.code !== undefined) {
                term.options.cursorBlink = false
                term.write('\x1b[?25l', () => setModel(readScreen(term)))
                setExitCode(ev.code)
                setElapsed(Math.round((Date.now() - started) / 1000))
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
        }).catch(e => {
            setError(errText(e))
            setPhase('failed')
        })

        const input = term.onData(data => {
            noteAnswer(data)
            if (idRef.current) api.termWrite(idRef.current, data)
        })
        const observer = new ResizeObserver(() => {
            fit.fit()
            if (idRef.current) api.termResize(idRef.current, term.cols, term.rows)
        })
        observer.observe(host.current!)

        return () => {
            alive = false
            window.clearTimeout(parseTimer)
            observer.disconnect()
            themeWatch.disconnect()
            osc.dispose()
            bufWatch.dispose()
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
        const t = window.setInterval(() => {
            setElapsed(Math.floor((Date.now() - started) / 1000))
            setQuiet(Date.now() - lastData.current > 4000)
        }, 1000)
        return () => window.clearInterval(t)
    }, [running, started])

    useEffect(() => {
        if (view === 'terminal') termRef.current?.focus()
    }, [view])

    // Once finished, Esc or Enter closes, like a sheet.
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (viewRef.current === 'terminal' && running) return
            if (!running && (e.key === 'Escape' || e.key === 'Enter')) onClose()
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [running, onClose])

    const send = (s: string) => {
        noteAnswer(s)
        if (idRef.current) api.termWrite(idRef.current, s)
    }

    const cancelled = phase === 'done' && (exitCode === 130 || (exitCode === 0 && cancelledRef.current && !model?.summary))
    const ok = phase === 'done' && exitCode === 0 && !cancelled
    const state = phase === 'failed' ? 'fail' : running ? 'run' : cancelled ? 'cancel' : ok ? 'ok' : 'fail'
    const time = elapsed >= 60 ? `${Math.floor(elapsed / 60)} 分 ${elapsed % 60} 秒` : `${elapsed} 秒`
    const kind = KINDS[task.kind] ?? task.kind

    // A prompt read from the screen wins; otherwise Mole's own status says
    // when it waits for macOS authorization.
    let prompt: TaskPrompt | null = running ? model?.prompt ?? null : null
    if (running && !prompt && /state=blocked/.test(status) && /kind=auth/.test(status)) {
        prompt = {kind: 'auth', text: ''}
    }
    const blockedUnknown = running && !prompt && !model?.activity && quiet && !alt

    const sections = model?.sections ?? []
    const summary = model?.summary
    const headline = summary?.lines.find(l => sizeBytes(l.label + ' ' + l.detail) > 0)
    const headSize = headline ? (/\d+(?:\.\d+)?\s?[KMGT]?B/i.exec(headline.label + ' ' + headline.detail)?.[0] ?? '') : ''
    const headText = headline ? `${headline.label} · ${headline.detail}` : ''
    const headLabel = !headline ? '' : dryRun || /potential|would/i.test(headText) ? '预计可释放'
        : /trash/i.test(headText) ? '已移到废纸篓' : /freed/i.test(headText) ? '已释放' : '合计'
    const headSub = headText.replace(headSize, '')
        .replace(/^(Potential space|Space freed):?/i, '')
        .replace(/Removed (\d+) apps?/i, '已移除 $1 个应用')
        .replace(/\b(moved to Trash|freed)\b/gi, '')
        .replace(/(\d+\+?) items?/g, '$1 项')
        .replace(/^[\s,·]+|[\s,·]+$/g, '').replace(/\s*·\s*·\s*/g, ' · ')

    return (
        <div className="overlay">
            <div className="term-panel">
                <div className="term-head">
                    <span className={`term-state ${state}`} aria-hidden>
                        {state === 'run' ? <span className="spinner"/> : state === 'ok' ? '✓' : state === 'cancel' ? '–' : '!'}
                    </span>
                    <div className="term-title">
                        <strong>{task.title}</strong>
                        <div className="term-sub">
                            <span className={dryRun ? 'chip safe' : 'chip real'}>{dryRun ? '预览 · 不改动文件' : '真实执行'}</span>
                            {command && <code title="实际运行的 Mole 命令">{command}</code>}
                        </div>
                    </div>
                    <span className="grow"/>
                    <div className="seg seg-inline" role="tablist">
                        <button role="tab" aria-selected={view === 'overview'} className={view === 'overview' ? 'active' : ''}
                                onClick={() => setView('overview')}>概览</button>
                        <button role="tab" aria-selected={view === 'terminal'} className={view === 'terminal' ? 'active' : ''}
                                onClick={() => setView('terminal')}>终端输出</button>
                    </div>
                    {running && idRef.current !== 0 &&
                        <button onClick={() => api.termStop(idRef.current)}>停止</button>}
                </div>
                {error && <div className="error">无法启动：{error}</div>}
                <div className="term-body">
                    <div className={view === 'terminal' ? 'term-host' : 'term-host hidden'} ref={host}
                         onMouseDown={() => termRef.current?.focus()}/>
                    {view === 'overview' && <div className="task-overview">
                        {running && (model?.activity || phase === 'starting' || (!prompt && !blockedUnknown)) &&
                            <div className="task-activity">
                                <span className="spinner"/>
                                <span className="grow ellipsis">
                                    {phase === 'starting' ? '正在启动 Mole…' : activityText(model?.activity || '正在处理…')}
                                </span>
                                <span className="muted">{time}</span>
                            </div>}
                        {prompt && <PromptCard prompt={prompt} send={send} real={!dryRun}
                                               showTerminal={() => setView('terminal')}/>}
                        {blockedUnknown && <div className="prompt-card">
                            <div className="prompt-icon">…</div>
                            <div className="prompt-body">
                                <strong>Mole 已经 {Math.round((Date.now() - lastData.current) / 1000)} 秒没有输出</strong>
                                <p>它可能在等待输入，或者在处理较大的目录。</p>
                                <div className="row">
                                    <button onClick={() => setView('terminal')}>查看终端</button>
                                </div>
                            </div>
                        </div>}

                        {cancelled && exitCode === 0 && <div className="prompt-card cancelled">
                            <div className="prompt-icon">–</div>
                            <div className="prompt-body">
                                <strong>已取消{kind}</strong>
                                <p>Mole 在确认这一步停下了，下面列出的内容都没有动过。</p>
                            </div>
                        </div>}
                        {summary && <div className={`task-summary ${ok ? 'ok' : running ? '' : 'fail'}`}>
                            <div className="grow">
                                <div className="heading">{zh(summary.heading)}</div>
                                {summary.lines.filter(l => l !== headline).map((l, i) => {
                                    const text = zh(l.label + (l.detail ? ' · ' + l.detail : ''))
                                    const file = /(\/\S+)$/.exec(l.label)?.[1]
                                    return <div key={i} className="line">
                                        <span className="ellipsis" title={text}>{text}</span>
                                        {file && <RevealButton path={file}/>}
                                    </div>
                                })}
                            </div>
                            {headSize && <div className="big">
                                <span className="muted">{headLabel}</span>
                                <strong>{headSize}</strong>
                                {headSub && <span className="muted">{headSub}</span>}
                            </div>}
                        </div>}

                        {model?.heading || (model?.notes.length ?? 0) > 0 ? <div className="task-notes">
                            {model?.heading && <div className="task-heading">{zh(model.heading)}</div>}
                            {model?.notes.map((n, i) => <Item key={i} it={n}/>)}
                        </div> : null}

                        <div className={cancelled ? 'task-sections cancelled' : 'task-sections'}>
                            {sections.map((s, i) => {
                                const active = running && !summary && !prompt && s.step && i === sections.length - 1
                                const total = sectionTotal(s)
                                const key = `${i}:${s.title}`
                                const expanded = open[key] ?? (s.items.length <= 6 || active)
                                return (
                                    <div key={key} className={active ? 'task-section active' : 'task-section'}>
                                        <button className="task-section-head" aria-expanded={expanded}
                                                onClick={() => setOpen({...open, [key]: !expanded})}>
                                            <span className="dot">{active ? <span className="spinner"/> : '✓'}</span>
                                            <span className="grow">{sectionName(s.title)}</span>
                                            <span className="muted">{s.items.length ? `${s.items.length} 项` : active ? '扫描中' : '无'}</span>
                                            {total > 0 && <span className="size">{humanBytes(total)}</span>}
                                        </button>
                                        {expanded && s.items.length > 0 && <div className="task-items">
                                            {s.items.map((it, j) => <Item key={j} it={it}/>)}
                                        </div>}
                                    </div>
                                )
                            })}
                        </div>
                        {!model && phase === 'failed' && <div className="muted">Mole 没有启动。</div>}
                    </div>}
                </div>
                {running
                    ? <div className="term-foot">
                        <span className="muted">Mole 正在{dryRun ? '预览' : ''}{kind} · {time}</span>
                        <span className="grow"/>
                        {view === 'terminal'
                            ? <span className="keys"><kbd>↑</kbd><kbd>↓</kbd> 选择 <kbd>Space</kbd> 勾选 <kbd>Enter</kbd> 确认 <kbd>⌃C</kbd> 取消</span>
                            : <span className="keys">需要时会在这里请你确认；菜单类操作会自动切到终端</span>}
                        <button onClick={onClose}>停止并关闭</button>
                    </div>
                    : <div className={`term-foot result ${state}`}>
                        <span>
                            {phase === 'failed' ? '没有启动'
                                : cancelled ? (exitCode === 130 ? '已取消' : `已取消${kind}，没有改动任何文件`)
                                : ok ? (dryRun ? `预览完成，没有改动任何文件（${time}）` : `${kind}完成（${time}）`)
                                    : `Mole 结束时报告了问题（退出码 ${exitCode}），详情见终端输出`}
                        </span>
                        <span className="grow"/>
                        <button className="primary" autoFocus onClick={onClose}>完成</button>
                    </div>}
            </div>
        </div>
    )
}
