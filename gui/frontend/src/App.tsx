import {useEffect, useState} from 'react'
import {api, Config, errText, Task} from './api'
import StatusPage from './StatusPage'
import AnalyzePage from './AnalyzePage'
import {CleanPage, HistoryPage, MaintainPage, RunTask, UninstallPage} from './pages'
import TerminalPanel from './TerminalPanel'
import WeChatPage from './WeChatPage'
import ProcessPage from './ProcessPage'
import SettingsPage from './SettingsPage'
import {Confirm, ContextMenuHost, Icon} from './ui'

type Page = 'status' | 'process' | 'analyze' | 'clean' | 'wechat' | 'uninstall' | 'maintain' | 'history' | 'settings'

const NAV: { id: Page; label: string; icon: string }[] = [
    {id: 'status', label: '系统状态', icon: 'status'},
    {id: 'process', label: '进程与内存', icon: 'process'},
    {id: 'analyze', label: '磁盘分析', icon: 'analyze'},
    {id: 'clean', label: '清理', icon: 'broom'},
    {id: 'wechat', label: '微信文件', icon: 'chat'},
    {id: 'uninstall', label: '卸载应用', icon: 'trash'},
    {id: 'maintain', label: '维护', icon: 'wrench'},
    {id: 'history', label: '操作历史', icon: 'clock'},
]

const SETTINGS = {id: 'settings' as Page, label: '设置', icon: 'gear'}

export default function App() {
    const [page, setPage] = useState<Page>('status')
    const [config, setConfig] = useState<Config | null>(null)
    const [task, setTask] = useState<Task | null>(null)
    const [pending, setPending] = useState<Task | null>(null)
    const [askUnlock, setAskUnlock] = useState(false)
    const [notice, setNotice] = useState('')

    const refresh = () => api.config().then(setConfig)
    useEffect(() => {
        refresh()
        // The menu bar panel asks the window to open on a page.
        return api.on('nav', (id: Page) => {
            if (NAV.some(n => n.id === id) || id === 'settings') setPage(id)
            refresh()
        })
    }, [])

    const safeMode = config?.safeMode ?? true

    const run: RunTask = (kind, arg, dryRun, title) => {
        // The backend applies the same rule; this only keeps the label honest.
        // `mo update` has no preview mode and never deletes user files, so
        // safe mode does not turn it into a preview.
        const next: Task = {kind, arg, dryRun: kind === 'update' ? false : dryRun || safeMode, title}
        if (next.dryRun) setTask(next)
        else setPending(next)
    }

    const setSafe = async (on: boolean) => {
        try {
            await api.setSafeMode(on)
            setNotice('')
        } catch (e) {
            setNotice(errText(e))
        }
        refresh()
    }

    const pages: Record<Page, React.ReactNode> = {
        status: <StatusPage active={page === 'status' && !task}/>,
        process: <ProcessPage safeMode={safeMode} active={page === 'process' && !task}/>,
        wechat: <WeChatPage safeMode={safeMode} forced={config?.forced ?? false} active={page === 'wechat'}
                            onReadOnly={on => on ? setSafe(true) : setAskUnlock(true)}/>,
        analyze: <AnalyzePage home={config?.home ?? ''}/>,
        clean: <CleanPage safeMode={safeMode} run={run}/>,
        uninstall: <UninstallPage safeMode={safeMode} run={run} active={page === 'uninstall'}/>,
        maintain: <MaintainPage safeMode={safeMode} run={run}/>,
        history: <HistoryPage active={page === 'history'}/>,
        settings: <SettingsPage safeMode={safeMode} forced={config?.forced ?? false} notice={notice}
                                onSafe={on => on ? setSafe(true) : setAskUnlock(true)}
                                onUpdateMole={() => run('update', '', false, '更新 Mole')}/>,
    }

    return (
        <div className="app">
            <div className="dragbar"/>
            <nav className="sidebar">
                <div className="brand"><span className="logo"><Icon name="broom"/></span>MoleLab</div>
                {NAV.map(n => (
                    <button key={n.id} className={page === n.id ? 'nav active' : 'nav'} onClick={() => setPage(n.id)}>
                        <Icon name={n.icon}/>{n.label}
                    </button>
                ))}
                <span className="grow"/>
                {/* Safe mode stays visible from every page; it is switched in Settings. */}
                <button className={safeMode ? 'safe-chip on' : 'safe-chip off'} onClick={() => setPage('settings')}
                        title="在设置中切换安全模式">
                    {safeMode ? '◎ 安全模式：开' : '⚠ 安全模式：关'}
                    <span className="muted">{safeMode ? '只预览，不改动文件' : '会真实执行操作'}</span>
                </button>
                <button className={page === 'settings' ? 'nav active' : 'nav'} onClick={() => setPage('settings')}>
                    <Icon name={SETTINGS.icon}/>{SETTINGS.label}
                </button>
            </nav>

            <main className="main">
                {config?.error && <div className="error">{config.error}</div>}
                {[...NAV, SETTINGS].map(n => (
                    <div key={n.id} style={{display: page === n.id ? 'block' : 'none', height: '100%'}}>{pages[n.id]}</div>
                ))}
            </main>

            {askUnlock && <Confirm
                title="关闭安全模式？"
                body={<p>关闭后，「执行清理」「卸载」「执行」按钮会运行真实的 Mole 命令，可能删除文件。
                    每次执行前仍会再次确认，Mole 自己的确认（例如卸载前、授权前）也会在执行面板里请你本人点按。下次启动时安全模式会自动重新开启。</p>}
                okLabel="关闭安全模式"
                onCancel={() => setAskUnlock(false)}
                onOk={() => {
                    setAskUnlock(false)
                    setSafe(false)
                }}/>}

            {pending && <Confirm
                title={`真实执行：${pending.title}`}
                body={<p>这不是预览。将运行 <code>mo {pending.kind}{pending.arg ? ` ${pending.arg.split('\n').join(' ')}` : ''}</code>，
                    会真实改动这台 Mac 上的文件。建议先用预览确认清单；Mole 动手前还会在执行面板里再让你确认一次。</p>}
                okLabel="我已确认，继续"
                onCancel={() => setPending(null)}
                onOk={() => {
                    setTask(pending)
                    setPending(null)
                }}/>}

            {task && <TerminalPanel task={task} onClose={() => setTask(null)}/>}
            <ContextMenuHost/>
        </div>
    )
}
