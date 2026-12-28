export type ThemeId = 'midnight-cobalt' | 'obsidian' | 'void-oled' | 'arctic-frost'

export interface ThemeDefinition {
  id: ThemeId
  label: string
  description: string
  swatch: string
  accentSwatch: string
  isLight: boolean
  bgHex: string
  monacoTheme: string
}

export const THEMES: ThemeDefinition[] = [
  {
    id: 'midnight-cobalt',
    label: 'Midnight Cobalt',
    description: 'Classic deep slate-navy & indigo',
    swatch: '#0b0e14',
    accentSwatch: '#7c8cff',
    isLight: false,
    bgHex: '#0b0e14',
    monacoTheme: 'elixir-midnight-cobalt'
  },
  {
    id: 'obsidian',
    label: 'Obsidian',
    description: 'Antigravity-style deep neutral charcoal',
    swatch: '#09090b',
    accentSwatch: '#8b5cf6',
    isLight: false,
    bgHex: '#09090b',
    monacoTheme: 'elixir-obsidian'
  },
  {
    id: 'void-oled',
    label: 'Void OLED',
    description: 'Pure AMOLED #000000 with crisp hairlines',
    swatch: '#000000',
    accentSwatch: '#60a5fa',
    isLight: false,
    bgHex: '#000000',
    monacoTheme: 'elixir-void-oled'
  },
  {
    id: 'arctic-frost',
    label: 'Arctic Frost',
    description: 'Clean frosted light theme',
    swatch: '#f4f6fb',
    accentSwatch: '#4f46e5',
    isLight: true,
    bgHex: '#f4f6fb',
    monacoTheme: 'elixir-arctic-frost'
  }
]

const THEME_STORAGE_KEY = 'elixir-forge.theme'
const DEFAULT_THEME: ThemeId = 'midnight-cobalt'

export function getThemeDefinition(id: ThemeId): ThemeDefinition {
  return THEMES.find((t) => t.id === id) ?? THEMES[0]
}

export function loadSavedTheme(): ThemeId {
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY)
    if (raw && THEMES.some((t) => t.id === raw)) {
      return raw as ThemeId
    }
  } catch {
    // Ignore storage access errors.
  }
  return DEFAULT_THEME
}

export function saveTheme(id: ThemeId): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, id)
  } catch {
    // Ignore storage access errors.
  }
}

export function applyThemeToDocument(id: ThemeId): ThemeDefinition {
  const def = getThemeDefinition(id)
  document.documentElement.dataset.theme = def.id
  document.documentElement.style.colorScheme = def.isLight ? 'light' : 'dark'
  return def
}
