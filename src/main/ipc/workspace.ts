import { dialog, ipcMain, type BrowserWindow } from 'electron'
import { realpath } from 'node:fs/promises'
import path from 'node:path'
import { buildFileTree, readTextPreserveEol } from '@core/workspace-jail'
import {
  IPC_CHANNELS,
  type ContextBundleResult,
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
  onWorkspaceChanged?: () => void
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
      onWorkspaceChanged?.()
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
      return readTextPreserveEol(root, relPath)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.WORKSPACE_BUILD_CONTEXT,
    async (_event, relPaths: string[]): Promise<ContextBundleResult> => {
      const root = requireActiveRoot()
      if (!Array.isArray(relPaths)) {
        throw new Error('relPaths must be an array.')
      }

      const uniquePaths = Array.from(new Set(relPaths)).slice(0, MAX_CONTEXT_FILES)
      const sections: string[] = []
      const includedFiles: string[] = []
      const skippedFiles: Array<{ relPath: string; reason: string }> = []
      let totalTokens = 0

      for (const candidate of uniquePaths) {
        try {
          const file = await readTextPreserveEol(root, candidate)
          if (file.sensitive) {
            skippedFiles.push({ relPath: file.relPath, reason: 'Sensitive file blocked from context' })
            continue
          }
          const lang = languageHintFromPath(file.relPath)
          sections.push(`### \`${file.relPath}\`\n\`\`${lang}\n${file.content}\n\`\``)
          includedFiles.push(file.relPath)
          totalTokens += file.tokenEstimate
        } catch (err: unknown) {
          skippedFiles.push({
            relPath: String(candidate),
            reason: err instanceof Error ? err.message : 'Unreadable file'
          })
        }
      }

      const markdown = sections.join('\n\n')
      return { markdown, includedFiles, skippedFiles, totalTokens }
    }
  )
}
