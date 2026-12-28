import { useEffect, useRef, useState } from 'react'
import { Check, ChevronRight } from 'lucide-react'
import { THEMES, type ThemeId } from '../themes'

type MenuId = 'file' | 'edit' | 'view' | 'terminal' | 'help'

interface MenuBarProps {
  themeId: ThemeId
  hasActiveEditor: boolean
  terminalOpen: boolean
  onSelectTheme: (themeId: ThemeId) => void
  onOpenFolder: () => void
  onRefreshWorkspace: () => void
  onCloseOverlayPane: () => void
  onToggleDevTools: () => void
  onToggleTerminal: () => void
  onOpenAbout: () => void
  onExit: () => void
  onOpenChange: (isOpen: boolean) => void
}

function runEditCommand(cmd: 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'selectAll'): void {
  try {
    if (cmd === 'paste') {
      void navigator.clipboard.readText().then((text) => {
        const active = document.activeElement
        if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
          const start = active.selectionStart ?? active.value.length
          const end = active.selectionEnd ?? active.value.length
          active.setRangeText(text, start, end, 'end')
          active.dispatchEvent(new Event('input', { bubbles: true }))
        } else {
          document.execCommand('insertText', false, text)
        }
      })
      return
    }
    document.execCommand(cmd)
  } catch {
    // Ignore unsupported edit command contexts.
  }
}

export default function MenuBar({
  themeId,
  hasActiveEditor,
  terminalOpen,
  onSelectTheme,
  onOpenFolder,
  onRefreshWorkspace,
  onCloseOverlayPane,
  onToggleDevTools,
  onToggleTerminal,
  onOpenAbout,
  onExit,
  onOpenChange
}: MenuBarProps) {
  const [openMenu, setOpenMenu] = useState<MenuId | null>(null)
  const [themeSubmenuOpen, setThemeSubmenuOpen] = useState<boolean>(false)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const submenuTimerRef = useRef<number | null>(null)

  const cancelSubmenuClose = () => {
    if (submenuTimerRef.current !== null) {
      window.clearTimeout(submenuTimerRef.current)
      submenuTimerRef.current = null
    }
  }

  const scheduleSubmenuClose = () => {
    cancelSubmenuClose()
    submenuTimerRef.current = window.setTimeout(() => {
      setThemeSubmenuOpen(false)
      submenuTimerRef.current = null
    }, 180)
  }

  useEffect(() => () => cancelSubmenuClose(), [])

  useEffect(() => {
    onOpenChange(openMenu !== null)
  }, [openMenu, onOpenChange])

  useEffect(() => {
    if (!openMenu) {
      setThemeSubmenuOpen(false)
      return
    }
    const onMouseDown = (e: MouseEvent) => {
      if (rootRef.current && e.target instanceof Node && rootRef.current.contains(e.target)) return
      setOpenMenu(null)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null)
    }
    const onBlur = () => setOpenMenu(null)
    window.addEventListener('mousedown', onMouseDown)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('blur', onBlur)
    }
  }, [openMenu])

  const runAction = (fn: () => void) => {
    setOpenMenu(null)
    fn()
  }

  const itemClass =
    'flex w-full items-center justify-between gap-4 px-3 py-1.5 text-left text-[11px] text-forge-text transition hover:bg-forge-elevated disabled:cursor-not-allowed disabled:opacity-40'
  const dropdownClass =
    'absolute left-0 top-full z-50 mt-1 rounded-lg border border-forge-border bg-forge-panel py-1 shadow-2xl shadow-black/60'

  const renderTrigger = (id: MenuId, label: string) => (
    <button
      type="button"
      onClick={() => setOpenMenu((curr) => (curr === id ? null : id))}
      onMouseEnter={() => {
        if (openMenu && openMenu !== id) {
          setOpenMenu(id)
          setThemeSubmenuOpen(false)
        }
      }}
      className={`rounded px-2 py-0.5 text-[11px] transition ${
        openMenu === id
          ? 'bg-forge-elevated text-forge-text ring-1 ring-forge-border'
          : 'text-forge-muted hover:bg-forge-elevated/70 hover:text-forge-text'
      }`}
    >
      {label}
    </button>
  )

  return (
    <div ref={rootRef} className="flex items-center gap-0.5">
      {/* File */}
      <div className="relative">
        {renderTrigger('file', 'File')}
        {openMenu === 'file' && (
          <div className={`${dropdownClass} w-52 overflow-hidden`}>
            <button type="button" className={itemClass} onClick={() => runAction(onOpenFolder)}>
              <span>Open Folder...</span>
            </button>
            <button type="button" className={itemClass} onClick={() => runAction(onRefreshWorkspace)}>
              <span>Refresh Workspace</span>
            </button>
            <button
              type="button"
              disabled={!hasActiveEditor}
              className={itemClass}
              onClick={() => runAction(onCloseOverlayPane)}
            >
              <span>Close Active Editor / Diff</span>
            </button>
            <div className="my-1 border-t border-forge-border" />
            <button type="button" className={itemClass} onClick={() => runAction(onExit)}>
              <span>Exit</span>
            </button>
          </div>
        )}
      </div>

      {/* Edit */}
      <div className="relative">
        {renderTrigger('edit', 'Edit')}
        {openMenu === 'edit' && (
          <div className={`${dropdownClass} w-48 overflow-hidden`}>
            <button type="button" className={itemClass} onClick={() => runAction(() => runEditCommand('undo'))}>
              <span>Undo</span>
              <span className="font-mono text-[10px] text-forge-muted">Ctrl+Z</span>
            </button>
            <button type="button" className={itemClass} onClick={() => runAction(() => runEditCommand('redo'))}>
              <span>Redo</span>
              <span className="font-mono text-[10px] text-forge-muted">Ctrl+Y</span>
            </button>
            <div className="my-1 border-t border-forge-border" />
            <button type="button" className={itemClass} onClick={() => runAction(() => runEditCommand('cut'))}>
              <span>Cut</span>
              <span className="font-mono text-[10px] text-forge-muted">Ctrl+X</span>
            </button>
            <button type="button" className={itemClass} onClick={() => runAction(() => runEditCommand('copy'))}>
              <span>Copy</span>
              <span className="font-mono text-[10px] text-forge-muted">Ctrl+C</span>
            </button>
            <button type="button" className={itemClass} onClick={() => runAction(() => runEditCommand('paste'))}>
              <span>Paste</span>
              <span className="font-mono text-[10px] text-forge-muted">Ctrl+V</span>
            </button>
            <div className="my-1 border-t border-forge-border" />
            <button
              type="button"
              className={itemClass}
              onClick={() => runAction(() => runEditCommand('selectAll'))}
            >
              <span>Select All</span>
              <span className="font-mono text-[10px] text-forge-muted">Ctrl+A</span>
            </button>
          </div>
        )}
      </div>

      {/* View */}
      <div className="relative">
        {renderTrigger('view', 'View')}
        {openMenu === 'view' && (
          <div className={`${dropdownClass} w-56`}>
            <div
              className="relative"
              onMouseEnter={() => {
                cancelSubmenuClose()
                setThemeSubmenuOpen(true)
              }}
              onMouseLeave={scheduleSubmenuClose}
            >
              <button
                type="button"
                className={itemClass}
                onClick={() => {
                  cancelSubmenuClose()
                  setThemeSubmenuOpen((v) => !v)
                }}
              >
                <span>Theme</span>
                <ChevronRight className="h-3.5 w-3.5 text-forge-muted" />
              </button>

              {themeSubmenuOpen && (
                <div className="absolute left-full top-0 pl-1">
                  <div className="w-60 overflow-hidden rounded-lg border border-forge-border bg-forge-panel py-1 shadow-2xl shadow-black/60">
                  {THEMES.map((t) => {
                    const active = t.id === themeId
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => runAction(() => onSelectTheme(t.id))}
                        className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-[11px] text-forge-text transition hover:bg-forge-elevated"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            className="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border border-forge-border"
                            style={{ backgroundColor: t.swatch }}
                          >
                            <span
                              className="h-1.5 w-1.5 rounded-full"
                              style={{ backgroundColor: t.accentSwatch }}
                            />
                          </span>
                          <span className="min-w-0">
                            <span className="block truncate font-medium">{t.label}</span>
                            <span className="block truncate text-[9px] text-forge-muted">
                              {t.description}
                            </span>
                          </span>
                        </span>
                        {active && <Check className="h-3.5 w-3.5 shrink-0 text-forge-accent" />}
                      </button>
                    )
                  })}
                  </div>
                </div>
              )}
            </div>
            <div className="my-1 border-t border-forge-border" />
            <button type="button" className={itemClass} onClick={() => runAction(onToggleDevTools)}>
              <span>Toggle Web Tab DevTools</span>
              <span className="font-mono text-[10px] text-forge-muted">F12</span>
            </button>
          </div>
        )}
      </div>

      {/* Terminal */}
      <div className="relative">
        {renderTrigger('terminal', 'Terminal')}
        {openMenu === 'terminal' && (
          <div className={`${dropdownClass} w-52 overflow-hidden`}>
            <button type="button" className={itemClass} onClick={() => runAction(onToggleTerminal)}>
              <span>{terminalOpen ? 'Hide Terminal Drawer' : 'Show Terminal Drawer'}</span>
            </button>
          </div>
        )}
      </div>

      {/* Help */}
      <div className="relative">
        {renderTrigger('help', 'Help')}
        {openMenu === 'help' && (
          <div className={`${dropdownClass} w-48 overflow-hidden`}>
            <button type="button" className={itemClass} onClick={() => runAction(onOpenAbout)}>
              <span>About ElixirForge</span>
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
