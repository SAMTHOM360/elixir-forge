import * as monaco from 'monaco-editor'
import EditorWorker from 'monaco-editor/editor/editor.worker?worker'

let initialized = false

export function ensureMonacoSetup(): typeof monaco {
  if (!initialized) {
    initialized = true

    const g = self as typeof globalThis & {
      MonacoEnvironment?: { getWorker: (_moduleId: string, _label: string) => Worker }
    }
    g.MonacoEnvironment = {
      getWorker: () => new EditorWorker()
    }

    monaco.editor.defineTheme('elixir-dark', {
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
