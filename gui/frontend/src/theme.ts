export type ThemePref = 'system' | 'light' | 'dark'

const KEY = 'molelab-theme'
const dark = window.matchMedia('(prefers-color-scheme: dark)')

export function themePref(): ThemePref {
    const v = localStorage.getItem(KEY)
    return v === 'light' || v === 'dark' ? v : 'system'
}

function apply() {
    const pref = themePref()
    document.documentElement.dataset.theme = pref === 'system' ? (dark.matches ? 'dark' : 'light') : pref
}

export function setThemePref(pref: ThemePref) {
    if (pref === 'system') localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, pref)
    apply()
}

dark.addEventListener('change', apply)
apply()
