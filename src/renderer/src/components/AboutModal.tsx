import { Sparkles, X } from 'lucide-react'
import type { AppInfo } from '@shared/ipc'
import type { ThemeDefinition } from '../themes'

interface AboutModalProps {
  appInfo: AppInfo | null
  activeTheme: ThemeDefinition
  onClose: () => void
}

export default function AboutModal({ appInfo, activeTheme, onClose }: AboutModalProps) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-md rounded-2xl border border-forge-border bg-forge-panel p-5 shadow-2xl shadow-black/60">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-forge-accent-soft text-forge-accent ring-1 ring-forge-border">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-forge-text">ElixirForge</h2>
              <p className="text-[11px] text-forge-muted">
                v{appInfo?.version ?? '0.1.0'} · Free-Tier AI Coding IDE
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-forge-muted hover:bg-forge-elevated hover:text-forge-text"
            title="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-2 rounded-xl border border-forge-border bg-forge-bg p-3 font-mono text-[11px] text-forge-text">
          <div className="flex justify-between">
            <span className="text-forge-muted">Electron</span>
            <span>{appInfo?.electron ?? '—'}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-forge-muted">Chromium</span>
            <span>{appInfo?.chrome ?? '—'}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-forge-muted">Node.js</span>
            <span>{appInfo?.node ?? '—'}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-forge-muted">Platform</span>
            <span>{appInfo ? `${appInfo.platform}/${appInfo.arch}` : '—'}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-forge-muted">Active Theme</span>
            <span>{activeTheme.label}</span>
          </div>
        </div>

        <p className="mt-3 text-[11px] leading-relaxed text-forge-muted">
          MIT License · Author: <span className="text-forge-text">SAMTHOM360</span>. Structured{' '}
          <code className="rounded bg-forge-elevated px-1 py-0.5 font-mono text-[10px] text-forge-text">
            mcp_action
          </code>{' '}
          tool protocol &amp; skill patterns adapted with attribution from{' '}
          <span className="text-forge-text">three-water666/webcode</span> (MIT).
        </p>

        <div className="mt-4 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-forge-border bg-forge-elevated px-3.5 py-1.5 text-xs font-medium text-forge-text transition hover:border-forge-accent"
          >
            OK
          </button>
        </div>
      </div>
    </div>
  )
}
