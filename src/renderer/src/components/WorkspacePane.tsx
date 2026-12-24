import { useMemo, useState, type ReactNode } from 'react'
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileCode2,
  Folder,
  FolderOpen,
  FolderTree,
  Lock,
  RefreshCw,
  Search,
  ShieldCheck,
  X
} from 'lucide-react'
import type { FileNode, WorkspaceTreeResult } from '@shared/ipc'
import { formatRangeToken, parseRangeTokens } from './FilePreviewPane'

interface WorkspacePaneProps {
  workspace: WorkspaceTreeResult | null
  loading: boolean
  error: string | null
  selectedRanges: Map<string, string>
  onOpenFolder: () => void
  onRefresh: () => void
  onToggleSelect: (relPath: string) => void
  onRemoveRangeToken: (relPath: string, token: string) => void
  onClearSelection: () => void
  onCopyContext: () => Promise<void>
  onPreviewFile: (relPath: string, jumpToLine?: number) => void
  bottomSlot?: ReactNode
}

function formatTokens(tokens: number): string {
  if (tokens >= 1000) return `${(tokens / 1000).toFixed(1)}k`
  return String(tokens)
}

function collectTokenMap(nodes: FileNode[], map: Map<string, number> = new Map()): Map<string, number> {
  for (const node of nodes) {
    if (node.kind === 'file') {
      map.set(node.relPath, node.tokenEstimate ?? 0)
    } else if (node.children) {
      collectTokenMap(node.children, map)
    }
  }
  return map
}

function filterTree(nodes: FileNode[], query: string): FileNode[] {
  if (!query) return nodes
  const q = query.toLowerCase()
  const out: FileNode[] = []
  for (const node of nodes) {
    if (node.kind === 'file') {
      if (node.relPath.toLowerCase().includes(q)) out.push(node)
    } else if (node.children) {
      const matchedChildren = filterTree(node.children, q)
      if (matchedChildren.length > 0 || node.name.toLowerCase().includes(q)) {
        out.push({ ...node, children: matchedChildren })
      }
    }
  }
  return out
}

export default function WorkspacePane({
  workspace,
  loading,
  error,
  selectedRanges,
  onOpenFolder,
  onRefresh,
  onToggleSelect,
  onRemoveRangeToken,
  onClearSelection,
  onCopyContext,
  onPreviewFile,
  bottomSlot
}: WorkspacePaneProps) {
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set(['src', 'docs']))
  const [filter, setFilter] = useState('')
  const [copied, setCopied] = useState(false)

  const tokenMap = useMemo(
    () => (workspace ? collectTokenMap(workspace.entries) : new Map<string, number>()),
    [workspace]
  )

  const selectedSummary = useMemo(() => {
    let fullTokens = 0
    let sliceCount = 0
    for (const [rel, range] of selectedRanges.entries()) {
      const tokens = range.trim() ? parseRangeTokens(range) : []
      if (tokens.length > 0) sliceCount += tokens.length
      else fullTokens += tokenMap.get(rel) ?? 0
    }
    return { fullTokens, sliceCount }
  }, [selectedRanges, tokenMap])

  const visibleEntries = useMemo(
    () => (workspace ? filterTree(workspace.entries, filter.trim()) : []),
    [workspace, filter]
  )

  const toggleDir = (relPath: string) => {
    setExpandedDirs((prev) => {
      const next = new Set(prev)
      if (next.has(relPath)) next.delete(relPath)
      else next.add(relPath)
      return next
    })
  }

  const handleCopy = async () => {
    await onCopyContext()
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  const renderNodes = (nodes: FileNode[], depth: number) => {
    const forceOpen = filter.trim().length > 0
    return nodes.map((node) => {
      if (node.kind === 'dir') {
        const isOpen = forceOpen || expandedDirs.has(node.relPath)
        return (
          <div key={node.relPath}>
            <button
              type="button"
              onClick={() => toggleDir(node.relPath)}
              className="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left text-[11px] text-slate-300 hover:bg-forge-elevated/70"
              style={{ paddingLeft: `${depth * 12 + 6}px` }}
            >
              {isOpen ? (
                <ChevronDown className="h-3 w-3 shrink-0 text-slate-500" />
              ) : (
                <ChevronRight className="h-3 w-3 shrink-0 text-slate-500" />
              )}
              {isOpen ? (
                <FolderOpen className="h-3.5 w-3.5 shrink-0 text-indigo-300/80" />
              ) : (
                <Folder className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              )}
              <span className="truncate">{node.name}</span>
            </button>
            {isOpen && node.children && node.children.length > 0 && (
              <div>{renderNodes(node.children, depth + 1)}</div>
            )}
          </div>
        )
      }

      const checked = selectedRanges.has(node.relPath)
      return (
        <div
          key={node.relPath}
          className={`group flex items-center gap-1.5 rounded px-1.5 py-0.5 text-[11px] transition ${
            checked ? 'bg-indigo-500/15 text-indigo-100' : 'text-slate-300 hover:bg-forge-elevated/60'
          }`}
          style={{ paddingLeft: `${depth * 12 + 12}px` }}
        >
          <input
            type="checkbox"
            checked={checked}
            disabled={node.sensitive}
            onChange={() => onToggleSelect(node.relPath)}
            title={
              node.sensitive
                ? 'Sensitive file blocked from AI context'
                : 'Include in AI context bundle'
            }
            className="h-3 w-3 shrink-0 cursor-pointer accent-indigo-400 disabled:cursor-not-allowed disabled:opacity-40"
          />
          <button
            type="button"
            onClick={() => onPreviewFile(node.relPath)}
            className="flex min-w-0 flex-1 items-center gap-1.5 py-0.5 text-left"
            title={`${node.relPath} (~${formatTokens(node.tokenEstimate ?? 0)} tokens)`}
          >
            {node.sensitive ? (
              <Lock className="h-3 w-3 shrink-0 text-amber-400" />
            ) : (
              <FileCode2 className="h-3 w-3 shrink-0 text-slate-500 group-hover:text-indigo-300" />
            )}
            <span className="truncate">{node.name}</span>
          </button>
          <span className="shrink-0 font-mono text-[9px] text-slate-500">
            {formatTokens(node.tokenEstimate ?? 0)}
          </span>
        </div>
      )
    })
  }

  return (
    <aside className="flex w-68 shrink-0 flex-col border-r border-forge-border bg-forge-panel">
      {/* Header */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-forge-border px-3">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
          <FolderTree className="h-3.5 w-3.5" />
          <span className="truncate">{workspace ? workspace.rootName : 'Workspace'}</span>
        </div>
        <div className="flex items-center gap-1.5">
          {workspace && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="rounded p-1 text-slate-400 hover:bg-forge-elevated hover:text-slate-100 disabled:opacity-40"
              title="Refresh file tree"
            >
              <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
            </button>
          )}
          <span className="flex items-center gap-1 rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
            <ShieldCheck className="h-3 w-3" />
            Jail
          </span>
        </div>
      </div>

      {/* Actions / Search */}
      {workspace && (
        <div className="space-y-1.5 border-b border-forge-border p-2">
          <div className="flex items-center gap-1.5 rounded-md border border-forge-border bg-forge-bg px-2 py-1">
            <Search className="h-3 w-3 shrink-0 text-slate-500" />
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter files..."
              className="w-full bg-transparent text-[11px] text-slate-200 placeholder:text-slate-500 focus:outline-none"
            />
          </div>
          <div className="flex items-center justify-between text-[10px] text-slate-500">
            <span>
              {workspace.totalFiles} files{workspace.truncated ? ' (capped)' : ''}
            </span>
            <button
              type="button"
              onClick={onOpenFolder}
              className="text-indigo-300 hover:text-indigo-200"
            >
              Change folder
            </button>
          </div>
        </div>
      )}

      {/* Error banner */}
      {error && (
        <div className="m-2 rounded-md border border-rose-500/30 bg-rose-500/10 p-2 text-[11px] text-rose-200">
          {error}
        </div>
      )}

      {/* Tree Body */}
      {!workspace ? (
        <div className="flex flex-1 flex-col items-center justify-center p-5 text-center">
          <div className="mb-3 rounded-xl border border-dashed border-forge-border bg-forge-bg/60 p-3">
            <FolderTree className="h-5 w-5 text-slate-500" />
          </div>
          <p className="text-xs font-medium text-slate-300">No project open yet</p>
          <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
            Pick a local folder to lock ElixirForge inside a safe Folder Jail.
          </p>
          <button
            type="button"
            onClick={onOpenFolder}
            disabled={loading}
            className="mt-4 flex items-center gap-1.5 rounded-md bg-indigo-500/20 px-3 py-1.5 text-xs font-medium text-indigo-200 ring-1 ring-indigo-400/30 transition hover:bg-indigo-500/30 disabled:opacity-50"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            <span>{loading ? 'Opening...' : 'Open Folder'}</span>
          </button>
        </div>
      ) : ((
        <div className="min-h-0 flex-1 overflow-y-auto px-1 py-1.5">
          {visibleEntries.length === 0 ? (
            <p className="p-3 text-center text-[11px] text-slate-500">No matching files.</p>
          ) : (
            renderNodes(visibleEntries, 0)
          )}
        </div>
      ))
      }

      {/* Context Summary + Per-File Slice Chips Footer */}
      <div className="border-t border-forge-border p-2.5">
        <div className="flex items-center justify-between text-[10px]">
          <span className="font-semibold tracking-wider text-slate-400 uppercase">
            Context Selected
          </span>
          <span className="font-mono text-indigo-300">
            {selectedRanges.size} file{selectedRanges.size === 1 ? '' : 's'}
            {selectedSummary.sliceCount > 0
              ? ` · ${selectedSummary.sliceCount} slice${selectedSummary.sliceCount === 1 ? '' : 's'}`
              : ` · ~${formatTokens(selectedSummary.fullTokens)} tok`}
          </span>
        </div>
        {selectedRanges.size > 0 ? (
          <div className="mt-2 space-y-1.5">
            <div className="max-h-32 space-y-1 overflow-y-auto pr-0.5">
              {Array.from(selectedRanges.entries()).map(([rel, range]) => {
                const shortName = rel.split('/').pop() || rel
                const ranges = range.trim() ? parseRangeTokens(range) : []
                return (
                  <div
                    key={rel}
                    className="rounded border border-forge-border bg-forge-bg px-1.5 py-1"
                  >
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onPreviewFile(rel, ranges[0]?.start)}
                        className="min-w-0 flex-1 truncate text-left font-mono text-[10px] text-slate-300 hover:text-indigo-200"
                        title={rel}
                      >
                        {shortName}
                      </button>
                      {ranges.length === 0 && (
                        <span className="shrink-0 rounded bg-forge-elevated px-1 py-0.5 font-mono text-[8px] text-slate-400">
                          full
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => onToggleSelect(rel)}
                        className="shrink-0 text-slate-500 hover:text-rose-300"
                        title="Remove file from context"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                    {ranges.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {ranges.map((r) => {
                          const token = formatRangeToken(r)
                          return (
                            <span
                              key={token}
                              className="inline-flex items-center gap-0.5 rounded bg-indigo-500/20 px-1.5 py-0.5 font-mono text-[9px] text-indigo-200 ring-1 ring-indigo-400/25"
                            >
                              <button
                                type="button"
                                onClick={() => onPreviewFile(rel, r.start)}
                                className="hover:text-white"
                                title={`Jump to line ${r.start} in ${rel}`}
                              >
                                L{token}
                              </button>
                              <button
                                type="button"
                                onClick={() => onRemoveRangeToken(rel, token)}
                                className="ml-0.5 text-indigo-300/70 hover:text-rose-300"
                                title={`Remove L${token}`}
                              >
                                <X className="h-2.5 w-2.5" />
                              </button>
                            </span>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-md bg-indigo-500/20 px-2 py-1 text-[11px] font-medium text-indigo-200 ring-1 ring-indigo-400/30 transition hover:bg-indigo-500/30"
              >
                {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                <span>{copied ? 'Copied!' : 'Copy Context'}</span>
              </button>
              <button
                type="button"
                onClick={onClearSelection}
                className="rounded-md border border-forge-border bg-forge-elevated px-2 py-1 text-[11px] text-slate-400 hover:text-slate-200"
              >
                Clear
              </button>
            </div>
          </div>
        ) : (
          <p className="mt-1 text-[10px] text-slate-500">
            Open a file, highlight code, and right-click to add slices (or check a file for full context).
          </p>
        )}
      </div>
      {bottomSlot}
    </aside>
  )
}
