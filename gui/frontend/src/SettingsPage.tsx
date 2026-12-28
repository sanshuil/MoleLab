import {useEffect, useState} from 'react'
import {api, AppInfo, errText, UpdateInfo} from './api'
import {setThemePref, themePref, ThemePref} from './theme'

const THEMES: [ThemePref, string][] = [['system', '跟随系统'], ['light', '浅色'], ['dark', '深色']]

interface Props {
    safeMode: boolean
    forced: boolean
    notice: string
    // on=true turns safe mode back on; on=false asks before turning it off.
    onSafe: (on: boolean) => void
    // Runs `mo update` in the embedded terminal for Mole installed outside a
    // source checkout (Homebrew or the copy inside the app bundle).
    onUpdateMole: () => void
}

export default function SettingsPage({safeMode, forced, notice, onSafe, onUpdateMole}: Props) {
    const [theme, setTheme] = useState<ThemePref>(themePref)
    const [info, setInfo] = useState<AppInfo | null>(null)
    const [barBusy, setBarBusy] = useState(false)
    const [barError, setBarError] = useState('')
    const [checking, setChecking] = useState(false)
    const [update, setUpdate] = useState<UpdateInfo | null>(null)
    const [updateError, setUpdateError] = useState('')

    useEffect(() => {
        api.appInfo().then(setInfo).catch(e => setBarError(errText(e)))
    }, [])

    const toggleBar = async () => {
        if (!info) return
        const want = !info.menuBar
        setBarBusy(true)
        setBarError('')
        try {
            const next = await api.setMenuBar(want)
            setInfo(next)
            if (want && !next.menuBar) setBarError('菜单栏被环境变量 MOLELAB_NO_MENUBAR 关闭了，这里无法打开。')
        } catch (e) {
            setBarError(errText(e))
        }
        setBarBusy(false)
    }

    // Only asks GitHub which release is newest; it never downloads or installs.
    const check = async () => {
        setChecking(true)
        setUpdateError('')
        try {
            setUpdate(await api.checkUpdate())
        } catch (e) {
            setUpdate(null)
            setUpdateError(errText(e))
        }
        setChecking(false)
    }

    const highlights = (update?.notes ?? '').split('\n').map(l => l.replace(/^\s*[-*]\s*/, '').trim()).filter(Boolean)

    return (
        <div className="page settings">
            <h1>设置</h1>

            <section className="set-group">
                <h2>外观</h2>
                <div className="set-row">
                    <div className="grow">
                        <div className="set-title">主题</div>
                        <div className="muted">跟随系统时，会随 macOS 的浅色 / 深色外观自动切换。</div>
                    </div>
                    <div className="seg" role="group" aria-label="主题">
                        {THEMES.map(([id, label]) => (
                            <button key={id} className={theme === id ? 'active' : ''} onClick={() => {
                                setThemePref(id)
                                setTheme(id)
                            }}>{label}</button>
                        ))}
                    </div>
                </div>
            </section>

            <section className="set-group">
                <h2>菜单栏</h2>
                <div className="set-row">
                    <div className="grow">
                        <div className="set-title">在菜单栏显示 MoleLab</div>
                        <div className="muted">
                            显示内存占用，点开可看系统状态、快速跳到各个页面。关闭后，关掉窗口时点 Dock 图标即可重新打开。
                        </div>
                    </div>
                    <label className={barBusy || !info ? 'switch locked' : 'switch'}>
                        {info?.menuBar ? '已开启' : '已关闭'}
                        <input type="checkbox" checked={!!info?.menuBar} disabled={barBusy || !info}
                               onChange={toggleBar}/>
                        <span className="knob"/>
                    </label>
                </div>
                {barError && <div className="error">{barError}</div>}
            </section>

            <section className="set-group">
                <h2>安全模式</h2>
                <div className={safeMode ? 'set-row' : 'set-row danger'}>
                    <div className="grow">
                        <div className="set-title">{safeMode ? '◎ 安全模式已开启' : '⚠ 安全模式已关闭'}</div>
                        <div className="muted">
                            {safeMode
                                ? '清理、卸载、删除与结束进程都只预览，不改动任何文件。'
                                : '清理、卸载、删除与结束进程会真实执行；每次执行前仍会再确认一次。'}
                            {' '}每次启动 MoleLab 时安全模式都会自动重新开启。
                        </div>
                        {forced && <div className="muted">已被环境变量 MOLELAB_FORCE_DRY_RUN 锁定，无法在这里关闭。</div>}
                    </div>
                    <label className={forced ? 'switch locked' : 'switch'}>
                        {safeMode ? '已开启' : '已关闭'}
                        <input type="checkbox" checked={safeMode} disabled={forced}
                               onChange={() => onSafe(!safeMode)}/>
                        <span className="knob"/>
                    </label>
                </div>
                {notice && <div className="error">{notice}</div>}
            </section>

            <section className="set-group">
                <h2>关于与更新</h2>
                <div className="set-row">
                    <div className="grow">
                        <div className="set-title">MoleLab {info?.version ?? '…'}</div>
                        <div className="muted">Mole {info?.moleVersion || '未知'}{moleSourceLabel(info?.moleSource)}</div>
                    </div>
                    <button onClick={check} disabled={checking}>{checking ? '正在检查…' : '检查更新'}</button>
                </div>
                {updateError && <div className="error">检查更新失败：{updateError}</div>}
                {update && (update.newer
                    ? <div className="set-update">
                        <div className="row" style={{margin: 0}}>
                            <div className="grow">
                                <div className="set-title">有新版本 {update.latest}</div>
                                <div className="muted">
                                    当前 {update.current}{update.published ? ` · 发布于 ${update.published.slice(0, 10)}` : ''}
                                </div>
                            </div>
                            <button className="primary" onClick={() => api.openURL(update.url)}>前往下载</button>
                        </div>
                        {highlights.length > 0 && <ul>{highlights.map((h, i) => <li key={i}>{h}</li>)}</ul>}
                    </div>
                    : <div className="note">MoleLab 已是最新版本（{update.current}）。</div>)}
                {update?.mole && <MoleStatus mole={update.mole} source={info?.moleSource} onUpdateMole={onUpdateMole}/>}
                <div className="muted small-note">
                    只在你点「检查更新」时联网询问 GitHub，不会自动下载或安装。电脑上通过 Homebrew 装了 Mole 且版本不低于内置时，
                    MoleLab 会优先使用它。新版本可以点「在终端更新 Mole」：Homebrew 的走 <code>mo update</code>（内部是 <code>brew upgrade mole</code>），
                    内置的在应用包里原地更新，完成后重启 MoleLab 生效。更新 Mole 不需要更新 MoleLab。
                </div>
            </section>
        </div>
    )
}

function moleSourceLabel(source?: string): string {
    switch (source) {
        case 'homebrew':
            return '（Homebrew）'
        case 'bundled':
            return '（内置）'
        case 'checkout':
            return '（源码目录）'
    }
    return ''
}

function MoleStatus({mole, source, onUpdateMole}: { mole: UpdateInfo['mole']; source?: string; onUpdateMole: () => void }) {
    if (mole.error) return <div className="error">检查 Mole 版本失败：{mole.error}</div>
    if (!mole.newer) return <div className="note">Mole 已是上游最新版本（{mole.latest || mole.current}）。</div>
    const updatable = source === 'homebrew' || source === 'bundled'
    return (
        <div className="note">
            上游 Mole 有新版本 {mole.latest}（当前 {mole.current || '未知'}
            {mole.published ? `，发布于 ${mole.published.slice(0, 10)}` : ''}）。
            {source === 'homebrew'
                ? 'Homebrew 安装的 Mole 会通过 mo update 更新（内部走 brew upgrade mole），完成后重启 MoleLab 生效。'
                : source === 'bundled'
                    ? '内置的 Mole 会在应用包里原地更新，完成后重启 MoleLab 生效。'
                    : '开发目录里的 Mole 请用 sync-upstream.sh 更新。'}{' '}
            {updatable && <button className="small primary" onClick={onUpdateMole}>在终端更新 Mole</button>}{' '}
            <button className="small" onClick={() => api.openURL(mole.url)}>查看 Mole 更新内容</button>
        </div>
    )
}
