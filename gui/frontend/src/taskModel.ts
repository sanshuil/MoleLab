// Reads the screen Mole draws in the pty and turns it into a model the task
// panel renders natively. The terminal stays the source of truth: anything
// this parser does not recognise is still shown, as a plain line, and the
// raw terminal view is one click away.

export type Tone = 'ok' | 'dry' | 'warn' | 'review' | 'err' | 'info' | 'plain'

export interface TaskItem {
    tone: Tone
    label: string
    detail: string
    size: string
    sub: boolean
}

export interface TaskSection {
    title: string
    items: TaskItem[]
    // A "➤" step Mole works through, as opposed to a heading over a list.
    step: boolean
}

export type TaskPrompt =
    | { kind: 'sudo-gate'; text: string }
    | { kind: 'auth'; text: string }
    | { kind: 'password'; text: string }
    | { kind: 'confirm'; text: string; personal: boolean }
    | { kind: 'other'; text: string }

export interface TaskModel {
    heading: string
    notes: TaskItem[]
    sections: TaskSection[]
    activity: string
    summary: { heading: string; lines: TaskItem[] } | null
    prompt: TaskPrompt | null
}

// Mole's icons (lib/core/base.sh) and what each one means here.
const ICONS: Record<string, Tone> = {
    '✓': 'ok', '●': 'ok', '○': 'dry', '◎': 'warn', '⚙': 'info', '☻': 'err', '✗': 'err',
    '⊙': 'review', '•': 'info', '↳': 'info', '➤': 'info',
}

const SECTION_NAMES: Record<string, string> = {
    'External volume': '外接磁盘',
    'System': '系统',
    'User essentials': '用户基础项',
    'App caches': '应用缓存',
    'Browsers': '浏览器',
    'Cloud & Office': '云盘与办公',
    'Developer tools': '开发工具',
    'Apps & utilities': '应用与工具',
    'Virtualization': '虚拟化',
    'Application Support': '应用支持文件',
    'App leftovers': '应用残留',
    'Apple Silicon updates': 'Apple 芯片更新',
    'Device backups & firmware': '设备备份与固件',
    'Time Machine': '时间机器',
    'Large files': '大文件',
    'Project artifacts': '项目构建产物',
    'Files to be removed': '将移除的文件',
    'Personal data to remove': '将移除的个人数据',
    'Personal data kept': '保留的个人数据',
}

export const sectionName = (t: string) => SECTION_NAMES[t] ?? t

const SIZE = /(\d+(?:\.\d+)?)\s?(B|KB|MB|GB|TB)\b/i
const UNITS: Record<string, number> = {B: 1, KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12}

// sizeBytes reads Mole's decimal sizes ("4.8MB", "1.11GB"); 0 when none.
export function sizeBytes(s: string): number {
    const m = SIZE.exec(s)
    return m ? parseFloat(m[1]) * (UNITS[m[2].toUpperCase()] ?? 0) : 0
}

export function humanBytes(n: number): string {
    if (n >= 1e9) return `${(n / 1e9).toFixed(2)}GB`
    if (n >= 1e6) return `${(n / 1e6).toFixed(1)}MB`
    if (n >= 1e3) return `${Math.round(n / 1e3)}KB`
    return `${Math.round(n)}B`
}

const PROMPT_LINE = /Enter continue, Space skip|Enter confirm, ESC cancel|Touch ID or password|^Password:|^Sorry, try again|^\[sudo\]/i

const isSpinner = (c: string) => c >= '⠀' && c <= '⣿'

function item(text: string, sub: boolean): TaskItem {
    const first = text[0]
    const tone = ICONS[first]
    const body = tone ? text.slice(1).trim() : text
    const parts = body.split(' · ')
    const label = parts[0]
    const detail = parts.slice(1).join(' · ')
    const m = SIZE.exec(detail)
    return {tone: tone ?? 'plain', label, detail, size: m ? m[0].replace(/\s/, '') : '', sub}
}

function promptOf(line: string): TaskPrompt | null {
    const text = line.replace(/^[➤\s]+/, '')
    if (/Enter continue, Space skip/i.test(line)) return {kind: 'sudo-gate', text}
    if (/Enter confirm, ESC cancel/i.test(line)) {
        return {kind: 'confirm', text, personal: /press\s*D\b/i.test(line) || /\bD to choose/i.test(line)}
    }
    if (/password:\s*$/i.test(line)) return {kind: 'password', text}
    if (/Touch ID or password/i.test(line)) {
        return {kind: 'auth', text}
    }
    if (/\[y\/n\]|\(y\/n\)|press enter|enter to|esc to/i.test(line)) return {kind: 'other', text}
    return null
}

// parseTaskScreen turns the rendered terminal lines (oldest first) into a
// model. `cursorLine` is the line holding the cursor; a prompt only counts
// when Mole is waiting on that line.
export function parseTaskScreen(lines: string[], cursorLine: number): TaskModel {
    const model: TaskModel = {heading: '', notes: [], sections: [], activity: '', summary: null, prompt: null}
    let section: TaskSection | null = null
    let inSummary = false
    let summaryDone = false
    let lastText = -1
    let personal = false

    lines.forEach((raw, i) => {
        const line = raw.replace(/\s+$/, '')
        if (!line.trim()) return
        lastText = i
        const trimmed = line.trimStart()
        const indented = trimmed.length !== line.length

        if (/^={10,}$/.test(trimmed)) {
            if (inSummary) {
                inSummary = false
                summaryDone = true
            } else {
                inSummary = true
                model.summary = {heading: '', lines: []}
            }
            return
        }
        if (inSummary && model.summary) {
            if (!model.summary.heading) model.summary.heading = trimmed
            else model.summary.lines.push(item(trimmed, indented))
            return
        }
        // Answered prompts and sudo chatter are not part of the result.
        if (PROMPT_LINE.test(trimmed)) return
        if (isSpinner(trimmed[0])) {
            model.activity = trimmed.slice(1).trim()
            return
        }
        // A section header: "➤ Title", or an unindented "Title:" (uninstall).
        const header = /^➤\s+(.+)$/.exec(trimmed)
        if (!indented && header && !/[:：]\s*$/.test(header[1]) && !/Enter|ESC|Space/.test(header[1])) {
            section = {title: header[1], items: [], step: true}
            model.sections.push(section)
            return
        }
        if (!indented && /^[A-Z][^·:]*:$/.test(trimmed)) {
            // Mole puts the D-key hint on the first personal-data heading.
            if (/press D to choose:$/i.test(trimmed)) personal = true
            section = {title: trimmed.replace(/,?\s*press D to choose:$/i, '').replace(/:$/, ''), items: [], step: false}
            model.sections.push(section)
            return
        }
        if (!section && !summaryDone) {
            if (!model.heading && !ICONS[trimmed[0]] && model.notes.length === 0) {
                model.heading = trimmed
                return
            }
            // Numbered match list ("1. Flux   4.8MB | Last: 3y ago").
            const n = /^\d+\.\s+(.+?)\s{2,}(\S+)\s*(?:\|\s*(.*))?$/.exec(trimmed)
            if (n) {
                model.notes.push({tone: 'info', label: n[1], detail: n[3] ?? '', size: n[2], sub: true})
                return
            }
            model.notes.push(item(trimmed, indented))
            return
        }
        if (section) {
            // "◎ Name · size" inside a section is an app's subtotal.
            section.items.push(item(trimmed, indented))
            return
        }
        model.notes.push(item(trimmed, indented))
    })

    // Only the last line can be a live spinner or a prompt.
    const tail = lastText >= 0 ? lines[lastText].trim() : ''
    if (!isSpinner(tail[0])) model.activity = ''
    if (lastText >= 0 && lastText >= cursorLine - 1) {
        model.prompt = promptOf(tail)
        if (model.prompt?.kind === 'confirm') model.prompt.personal ||= personal
    }
    return model
}

// sectionTotal sums the sizes Mole printed for a section's items.
export function sectionTotal(s: TaskSection): number {
    // Indented ✓/○ lines are what goes; ◎ subtotals and ⊙ review lines are not.
    return s.items.reduce((n, it) => n + (it.sub && (it.tone === 'ok' || it.tone === 'dry') ? sizeBytes(it.size) : 0), 0)
}
