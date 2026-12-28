import * as monaco from 'monaco-editor'
import EditorWorker from 'monaco-editor/editor/editor.worker?worker'
import { getThemeDefinition, type ThemeId } from '../themes'

let initialized = false

export function getMonacoThemeName(themeId: ThemeId = 'midnight-cobalt'): string {
  return getThemeDefinition(themeId).monacoTheme
}

export function ensureMonacoSetup(): typeof monaco {
  if (!initialized) {
    initialized = true

    const g = self as typeof globalThis & {
      MonacoEnvironment?: { getWorker: (_moduleId: string, _label: string) => Worker }
    }
    g.MonacoEnvironment = {
      getWorker: () => new EditorWorker()
    }

    monaco.editor.defineTheme('elixir-midnight-cobalt', {
      base: 'vs-dark',
      inherit: true,
      rules: [],
      colors: {
        'editor.background': '#0b0e14',
        'editorGutter.background': '#0e131b',
        'editorLineNumber.foreground': '#475569',
        'editorLineNumber.activeForeground': '#94a3b8',
        'editor.lineHighlightBackground': '#141b2880',
        'diffEditor.insertedTextBackground': '#10b98126',
        'diffEditor.removedTextBackground': '#f43f5e26',
        'diffEditor.insertedLineBackground': '#10b98118',
        'diffEditor.removedLineBackground': '#f43f5e18',
        'diffEditor.diagonalFill': '#202a3d66',
        'scrollbarSlider.background': '#29354d80',
        'scrollbarSlider.hoverBackground': '#3b4b6b99'
      }
    })

    monaco.editor.defineTheme('elixir-obsidian', {
      base: 'vs-dark',
      inherit: true,
      rules: [],
      colors: {
        'editor.background': '#060607',
        'editorGutter.background': '#0a0a0c',
        'editorLineNumber.foreground': '#52525b',
        'editorLineNumber.activeForeground': '#a1a1aa',
        'editor.lineHighlightBackground': '#14141899',
        'diffEditor.insertedTextBackground': '#22c55e24',
        'diffEditor.removedTextBackground': '#ef444424',
        'diffEditor.insertedLineBackground': '#22c55e16',
        'diffEditor.removedLineBackground': '#ef444416',
        'diffEditor.diagonalFill': '#26262c66',
        'scrollbarSlider.background': '#3f3f4680',
        'scrollbarSlider.hoverBackground': '#52525b99'
      }
    })

    monaco.editor.defineTheme('elixir-void-oled', {
      base: 'vs-dark',
      inherit: true,
      rules: [],
      colors: {
        'editor.background': '#000000',
        'editorGutter.background': '#040406',
        'editorLineNumber.foreground': '#52525b',
        'editorLineNumber.activeForeground': '#d4d4d8',
        'editor.lineHighlightBackground': '#0f0f1399',
        'diffEditor.insertedTextBackground': '#10b98126',
        'diffEditor.removedTextBackground': '#f43f5e26',
        'diffEditor.insertedLineBackground': '#10b98118',
        'diffEditor.removedLineBackground': '#f43f5e18',
        'diffEditor.diagonalFill': '#1e1e2666',
        'scrollbarSlider.background': '#27272a99',
        'scrollbarSlider.hoverBackground': '#3f3f46b3'
      }
    })

    monaco.editor.defineTheme('elixir-arctic-frost', {
      base: 'vs',
      inherit: true,
      rules: [],
      colors: {
        'editor.background': '#f8fafc',
        'editorGutter.background': '#f1f5f9',
        'editorLineNumber.foreground': '#94a3b8',
        'editorLineNumber.activeForeground': '#334155',
        'editor.lineHighlightBackground': '#e2e8f066',
        'diffEditor.insertedTextBackground': '#10b98126',
        'diffEditor.removedTextBackground': '#f43f5e26',
        'diffEditor.insertedLineBackground': '#10b98114',
        'diffEditor.removedLineBackground': '#f43f5e14',
        'diffEditor.diagonalFill': '#cbd5e166',
        'scrollbarSlider.background': '#cbd5e199',
        'scrollbarSlider.hoverBackground': '#94a3b8b3'
      }
    })
  }

  return monaco
}

const EXT_TO_LANG: Record<string, string> = {
  ts: 'typescript',
  tsx: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  json: 'json',
  md: 'markdown',
  css: 'css',
  scss: 'scss',
  html: 'html',
  htm: 'html',
  xml: 'xml',
  svg: 'xml',
  py: 'python',
  rs: 'rust',
  go: 'go',
  java: 'java',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  hpp: 'cpp',
  cs: 'csharp',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  ps1: 'powershell',
  yml: 'yaml',
  yaml: 'yaml',
  sql: 'sql',
  ini: 'ini',
  toml: 'ini',
  txt: 'plaintext'
}

export function detectMonacoLanguage(relPath: string): string {
  const lastDot = relPath.lastIndexOf('.')
  if (lastDot < 0) return 'plaintext'
  const ext = relPath.slice(lastDot + 1).toLowerCase()
  return EXT_TO_LANG[ext] ?? 'plaintext'
}
