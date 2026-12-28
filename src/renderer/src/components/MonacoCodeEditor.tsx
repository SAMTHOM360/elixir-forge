import { useEffect, useRef } from 'react'
import type * as Monaco from 'monaco-editor'
import type { ThemeId } from '../themes'
import { detectMonacoLanguage, ensureMonacoSetup, getMonacoThemeName } from './monaco-setup'

export interface EditorLineRange {
  start: number
  end: number
}

export interface EditorContextMenuPayload {
  x: number
  y: number
  selectedRange: EditorLineRange | null
  selectedText: string
}

interface MonacoCodeEditorProps {
  relPath: string
  value: string
  readOnly: boolean
  themeId?: ThemeId
  highlightedRanges: EditorLineRange[]
  highlightAll: boolean
  scrollToLine: { line: number; nonce: number } | null
  onChange: (nextValue: string) => void
  onSaveShortcut: () => void
  onContextMenuRequest: (payload: EditorContextMenuPayload) => void
  onUserInteract?: () => void
}

export default function MonacoCodeEditor({
  relPath,
  value,
  readOnly,
  themeId = 'midnight-cobalt',
  highlightedRanges,
  highlightAll,
  scrollToLine,
  onChange,
  onSaveShortcut,
  onContextMenuRequest,
  onUserInteract
}: MonacoCodeEditorProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null)
  const modelRef = useRef<Monaco.editor.ITextModel | null>(null)
  const decorationsRef = useRef<Monaco.editor.IEditorDecorationsCollection | null>(null)
  const activePathRef = useRef<string>('')

  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const onSaveRef = useRef(onSaveShortcut)
  onSaveRef.current = onSaveShortcut
  const onContextMenuRef = useRef(onContextMenuRequest)
  onContextMenuRef.current = onContextMenuRequest
  const onInteractRef = useRef(onUserInteract)
  onInteractRef.current = onUserInteract
  const readOnlyRef = useRef(readOnly)
  readOnlyRef.current = readOnly

  // Create & dispose the Monaco editor once per mount.
  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const monaco = ensureMonacoSetup()
    const editor = monaco.editor.create(container, {
      theme: getMonacoThemeName(themeId),
      readOnly: readOnlyRef.current,
      domReadOnly: readOnlyRef.current,
      contextmenu: false,
      automaticLayout: true,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      fontSize: 12,
      lineHeight: 20,
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
      renderLineHighlight: 'line',
      wordWrap: 'off'
    })
    editorRef.current = editor
    decorationsRef.current = editor.createDecorationsCollection([])

    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      if (!readOnlyRef.current) {
        onSaveRef.current()
      }
    })

    const changeDisp = editor.onDidChangeModelContent(() => {
      const model = editor.getModel()
      if (model) {
        onChangeRef.current(model.getValue())
      }
    })

    const scrollDisp = editor.onDidScrollChange(() => {
      onInteractRef.current?.()
    })

    const ctxDisp = editor.onContextMenu((e) => {
      e.event.preventDefault()
      e.event.stopPropagation()
      let selectedRange: EditorLineRange | null = null
      let selectedText = ''
      const sel = editor.getSelection()
      const model = editor.getModel()
      if (sel && !sel.isEmpty() && model) {
        selectedText = model.getValueInRange(sel)
        if (selectedText.trim()) {
          const start = sel.startLineNumber
          let end = sel.endLineNumber
          if (end > start && sel.endColumn === 1) {
            end -= 1
          }
          selectedRange = { start: Math.min(start, end), end: Math.max(start, end) }
        }
      }
      onContextMenuRef.current({
        x: e.event.posx,
        y: e.event.posy,
        selectedRange,
        selectedText
      })
    })

    return () => {
      changeDisp.dispose()
      scrollDisp.dispose()
      ctxDisp.dispose()
      decorationsRef.current?.clear()
      decorationsRef.current = null
      editorRef.current = null
      editor.setModel(null)
      modelRef.current?.dispose()
      modelRef.current = null
      activePathRef.current = ''
      editor.dispose()
    }
  }, [])

  // Update read-only flag when file sensitivity changes.
  useEffect(() => {
    editorRef.current?.updateOptions({
      readOnly,
      domReadOnly: readOnly
    })
  }, [readOnly])

  // Keep Monaco theme synced when active ElixirForge theme changes.
  useEffect(() => {
    const monaco = ensureMonacoSetup()
    monaco.editor.setTheme(getMonacoThemeName(themeId))
  }, [themeId])

  // Swap or sync model cleanly when relPath or external value changes.
  useEffect(() => {
    const editor = editorRef.current
    if (!editor) return

    const monaco = ensureMonacoSetup()
    if (activePathRef.current !== relPath || !modelRef.current) {
      const prev = modelRef.current
      const language = detectMonacoLanguage(relPath)
      const nextModel = monaco.editor.createModel(value, language)
      editor.setModel(nextModel)
      modelRef.current = nextModel
      activePathRef.current = relPath
      prev?.dispose()
    } else if (modelRef.current.getValue() !== value) {
      modelRef.current.setValue(value)
    }
  }, [relPath, value])

  // Apply context-line highlight decorations.
  useEffect(() => {
    const collection = decorationsRef.current
    const model = modelRef.current
    if (!collection || !model) return

    const lineCount = Math.max(1, model.getLineCount())
    const nextDecorations: Monaco.editor.IModelDeltaDecoration[] = []

    if (highlightAll) {
      nextDecorations.push({
        range: {
          startLineNumber: 1,
          startColumn: 1,
          endLineNumber: lineCount,
          endColumn: 1
        },
        options: {
          isWholeLine: true,
          className: 'elixir-context-line',
          linesDecorationsClassName: 'elixir-context-gutter'
        }
      })
    } else {
      for (const r of highlightedRanges) {
        const start = Math.max(1, Math.min(r.start, lineCount))
        const end = Math.max(start, Math.min(r.end, lineCount))
        nextDecorations.push({
          range: {
            startLineNumber: start,
            startColumn: 1,
            endLineNumber: end,
            endColumn: 1
          },
          options: {
            isWholeLine: true,
            className: 'elixir-context-line',
            linesDecorationsClassName: 'elixir-context-gutter'
          }
        })
      }
    }

    collection.set(nextDecorations)
  }, [highlightAll, highlightedRanges, relPath])

  // Scroll to requested line.
  useEffect(() => {
    const editor = editorRef.current
    const model = modelRef.current
    if (!editor || !model || !scrollToLine) return
    const targetLine = Math.max(1, Math.min(scrollToLine.line, model.getLineCount()))
    editor.revealLineInCenter(targetLine)
    editor.setPosition({ lineNumber: targetLine, column: 1 })
  }, [scrollToLine, relPath])

  return <div ref={containerRef} className="min-h-0 flex-1 w-full bg-[#0b0e14]" />
}
