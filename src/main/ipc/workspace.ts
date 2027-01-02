import { dialog, ipcMain, type BrowserWindow } from 'electron'
import { realpath } from 'node:fs/promises'
import path from 'node:path'
import { buildFileTree, readTextPreserveEol, sliceContentByLineRanges } from '@core/workspace-jail'
import { getActiveBrain } from '../brain-manager'
import {
  IPC_CHANNELS,
  type ContextBundleResult,
  type ContextFileSpec,
  type WorkspaceFileResult,
  type WorkspaceInfo,
  type WorkspaceTreeResult
} from '@shared/ipc'

const MAX_CONTEXT_FILES = 60

let currentRootReal: string | null = null

export function getActiveWorkspaceRoot(): string | null {
  return currentRootReal
}

function requireActiveRoot(): string {
  if (!currentRootReal) {
    throw new Error('No workspace folder is currently open.')
  }
  return currentRootReal
}

function languageHintFromPath(relPath: string): string {
  const ext = path.posix.extname(relPath).slice(1).toLowerCase()
  const map: Record<string, string> = {
    ts: 'ts',
    tsx: 'tsx',
    js: 'js',
    jsx: 'jsx',
    mjs: 'js',
    cjs: 'js',
    json: 'json',
    md: 'markdown',
    css: 'css',
    html: 'html',
    py: 'python',
    rs: 'rust',
    go: 'go',
    yml: 'yaml',
    yaml: 'yaml',
    sh: 'bash',
    ps1: 'powershell'
  }
  return map[ext] ?? ''
}

export function registerWorkspaceIpcHandlers(
  getWindow: () => BrowserWindow | null,
  onWorkspaceChanged?: (newRootReal: string) => void | Promise<void>
): void {
  ipcMain.handle(IPC_CHANNELS.WORKSPACE_PICK_FOLDER, async (): Promise<WorkspaceInfo | null> => {
    const win = getWindow()
    const options = {
      title: 'Select Project Folder (ElixirForge Folder Jail)',
      properties: ['openDirectory'] as Array<'openDirectory'>
    }
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)

    if (result.canceled || result.filePaths.length === 0) {
      return null
    }

    const chosen = await realpath(result.filePaths[0])
    if (chosen !== currentRootReal) {
      currentRootReal = chosen
      await onWorkspaceChanged?.(chosen)
    }
    return {
      name: path.basename(chosen),
      rootPath: chosen
    }
  })

  ipcMain.handle(IPC_CHANNELS.WORKSPACE_LIST_TREE, async (): Promise<WorkspaceTreeResult> => {
    const root = requireActiveRoot()
    const tree = await buildFileTree(root)
    return {
      rootPath: root,
      rootName: path.basename(root),
      entries: tree.entries,
      totalFiles: tree.totalFiles,
      truncated: tree.truncated
    }
  })

  ipcMain.handle(
    IPC_CHANNELS.WORKSPACE_READ_FILE,
    async (_event, relPath: string): Promise<WorkspaceFileResult> => {
      const root = requireActiveRoot()
      const file = await readTextPreserveEol(root, relPath)
      if (!file.sensitive) {
        const brain = getActiveBrain()
        if (brain?.isOpen() && brain.workspaceRoot === root) {
          await brain.markFileRead(file.relPath, { includeSymbolHash: true }).catch(() => {})
        }
      }
      return file
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.WORKSPACE_BUILD_CONTEXT,
    async (_event, items: Array<string | ContextFileSpec>): Promise<ContextBundleResult> => {
      const root = requireActiveRoot()
      if (!Array.isArray(items)) {
        throw new Error('items must be an array.')
      }

      // Merge multiple selections targeting the same file (empty range = full file).
      const deduped = new Map<string, string | undefined>()
      for (const item of items) {
        const rel = typeof item === 'string' ? item : item?.relPath
        if (!rel) continue
        const range = typeof item === 'string' ? undefined : item.lineRange?.trim()
        if (!deduped.has(rel)) {
          deduped.set(rel, range || undefined)
        } else {
          const existing = deduped.get(rel)
          if (!existing || !range) {
            deduped.set(rel, undefined)
          } else {
            deduped.set(rel, `${existing}, ${range}`)
          }
        }
      }

      const sections: string[] = []
      const includedFiles: string[] = []
      const includedRelPaths: string[] = []
      const includedRelSet = new Set<string>()
      const skippedFiles: Array<{ relPath: string; reason: string }> = []
      let totalTokens = 0

      for (const [candidate, lineRange] of Array.from(deduped.entries()).slice(0, MAX_CONTEXT_FILES)) {
        try {
          const file = await readTextPreserveEol(root, candidate)
          if (file.sensitive) {
            skippedFiles.push({ relPath: file.relPath, reason: 'Sensitive file blocked from context' })
            continue
          }
          const lang = languageHintFromPath(file.relPath)
          const sliced = lineRange ? sliceContentByLineRanges(file.content, lineRange) : null
          const useSlice = Boolean(sliced && sliced.ranges.length > 0)
          const body = useSlice && sliced ? sliced.sliced : file.content
          const tokens = useSlice && sliced ? sliced.tokenEstimate : file.tokenEstimate
          const rangeLabel =
            useSlice && sliced
              ? ` (${sliced.ranges.map((r) => `L${r.start}-${r.end}`).join(', ')} of ${sliced.totalLines})`
              : ''
          sections.push(`### \`${file.relPath}${rangeLabel}\`\n\`\`${lang}\n${body}\n\`\``)
          includedFiles.push(`${file.relPath}${rangeLabel}`)
          if (!includedRelSet.has(file.relPath)) {
            includedRelSet.add(file.relPath)
            includedRelPaths.push(file.relPath)
          }
          totalTokens += tokens
        } catch (err: unknown) {
          skippedFiles.push({
            relPath: String(candidate),
            reason: err instanceof Error ? err.message : 'Unreadable file'
          })
        }
      }

      const brain = getActiveBrain()
      if (brain?.isOpen() && brain.workspaceRoot === root && includedRelPaths.length > 0) {
        for (const rel of includedRelPaths) {
          await brain.markFileRead(rel, { includeSymbolHash: true }).catch(() => {})
        }
      }

      const hasSliced = includedFiles.some((entry) => entry.includes(' (L'))
      const rootHeader = `Workspace root: \`${path.basename(root)}\` (paths below are exact workspace-relative paths — use them verbatim in \`path:\` and \`elixir-read\`.${hasSliced ? ' Do NOT copy `43: ` line-number prefixes into `SEARCH`/`REPLACE`.' : ''})`
      const markdown = sections.length > 0 ? `${rootHeader}\n\n${sections.join('\n\n')}` : ''
      return { markdown, includedFiles, skippedFiles, totalTokens }
    }
  )
}
