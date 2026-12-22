import { useMemo, useState } from 'react'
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
  ShieldCheck
} from 'lucide-react'
import type { FileNode, WorkspaceTreeResult } from '@shared/ipc'

interface WorkspacePaneProps {
  workspace: WorkspaceTreeResult | null
  loading: boolean
  error: string | null
  selectedPaths: Set<string>
  onOpenFolder: () => void
  onRefresh: () => void
  onToggleSelect: (relPath: string) => void
  onClearSelection: () => void
  onCopyContext: () => Promise<void>
  onPreviewFile: (relPath: string) => void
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
  selectedPaths,
  onOpenFolder,
  onRefresh,
  onToggleSelect,
  onClearSelection,
  onCopyContext,
  onPreviewFile
}: WorkspacePaneProps) {
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set(['src', 'docs']))
  const [filter, setFilter] = useState('')
  const [copied, setCopied] = useState(false)

  const tokenMap = useMemo(
    () => (workspace ? collectTokenMap(workspace.entries) : new Map<string, number>()),
    [workspace]
  )

  const selectedTokens = useMemo(() => {
    let sum = 0
    for (const rel of selectedPaths) {
      sum += tokenMap.get(rel) ?? 0
    }
    return sum
  }, [selectedPaths, tokenMap])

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

      const checked = selectedPaths.has(node.relPath)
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

      {/* Context Summary Footer */}
      <div className="border-t border-forge-border p-2.5">
        <div className="flex items-center justify-between text-[10px]">
          <span className="font-semibold tracking-wider text-slate-400 uppercase">
            Context Selected
          </span>
          <span className="font-mono text-indigo-300">
            {selectedPaths.size} files · ~{formatTokens(selectedTokens)} tok
          </span>
        </div>
        {selectedPaths.size > 0 ? (
          <div className="mt-2 flex items-center gap-1.5">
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
        ) : (
          <p className="mt-1 text-[10px] text-slate-500">
            Check files above to bundle context for any free AI tab.
          </p>
        )}
      </div>
    </aside>
  )
}
