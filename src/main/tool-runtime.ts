import { ipcMain } from 'electron'
import { spawn } from 'node:child_process'
import {
  detectDefaultShell,
  evaluateCommandRisk,
  truncateCommandOutput,
  type CommandAssessment
} from '@core/command-guard'
import { formatMcpResults } from '@core/tool-protocol'
import { ToolRegistry, type EditExecutionMode } from '@core/tool-registry'
import { assertInsideJail } from '@core/workspace-jail'
import { IPC_CHANNELS, type EditExecutionModeDto } from '@shared/ipc'
import { getActiveBrain } from './brain-manager'
import { getSharedMemoryStore } from './ipc/memory'
import { getSharedApprovalStore } from './ipc/terminal'
import { getActiveWorkspaceRoot } from './ipc/workspace'
import {
  getSharedTerminalSessionManager,
  type ManageTerminalSessionInput,
  type StartTerminalSessionInput
} from './terminal/sessions'

const sharedRegistry = new ToolRegistry()
let editExecutionMode: EditExecutionMode = 'stage'

export function getSharedToolRegistry(): ToolRegistry {
  return sharedRegistry
}

export function getEditExecutionMode(): EditExecutionMode {
  return editExecutionMode
}

export function setEditExecutionMode(mode: EditExecutionMode): EditExecutionMode {
  editExecutionMode = mode === 'auto-apply-checkpoint' ? 'auto-apply-checkpoint' : 'stage'
  return editExecutionMode
}

export async function recordBrainFileRead(
  rootDir: string | null,
  relPath: string
): Promise<void> {
  if (!rootDir) return
  const brain = getActiveBrain()
  if (brain?.isOpen() && brain.workspaceRoot === rootDir) {
    await brain.markFileRead(relPath, { includeSymbolHash: true }).catch(() => {})
  }
}

export async function recordBrainFileEdited(
  rootDir: string | null,
  relPath: string,
  editor: 'ai' | 'user' = 'ai'
): Promise<void> {
  if (!rootDir) return
  const brain = getActiveBrain()
  if (brain?.isOpen() && brain.workspaceRoot === rootDir) {
    await brain.markFileEdited(relPath, editor, { includeSymbolHash: true }).catch(() => {})
  }
}

export interface GuardedRunArgs {
  command: string
  path?: string
  timeout?: number
}

export async function runSafeWorkspaceCommand(
  rootDir: string,
  args: GuardedRunArgs,
  opts?: {
    approvedTokenValid?: boolean
    onNeedsApproval?: (assessment: CommandAssessment, cwd: string) => void
  }
): Promise<string> {
  const command = args.command.trim()
  const subPath = args.path?.trim() || ''
  const { absPath: cwd } = await assertInsideJail(rootDir, subPath)
  const assessment = evaluateCommandRisk(command)

  if (assessment.risk === 'blocked') {
    throw new Error(`Blocked by CommandGuard: ${assessment.reasons.join('; ')}`)
  }

  if (assessment.requiresApproval && !opts?.approvedTokenValid) {
    opts?.onNeedsApproval?.(assessment, cwd)
    throw new Error(
      `Approval required (${assessment.reasons.join('; ')}). Waiting for user approval in ElixirForge.`
    )
  }

  const shell = detectDefaultShell()
  const timeoutMs = Math.max(1000, Math.min(args.timeout ?? 60_000, 120_000))

  return new Promise<string>((resolve, reject) => {
    let stdoutBuf = ''
    let stderrBuf = ''
    let settled = false
    let timedOut = false

    const child = spawn(shell.executable, [...shell.argsPrefix, command], {
      cwd,
      env: { ...process.env, NO_COLOR: '1' },
      stdio: ['ignore', 'pipe', 'pipe']
    })

    const timer = setTimeout(() => {
      timedOut = true
      try {
        child.kill('SIGTERM')
      } catch {
        // Ignore.
      }
    }, timeoutMs)

    const finish = (exitCode: number | null, errMsg?: string) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (errMsg) {
        reject(new Error(errMsg))
        return
      }
      const outTrim = truncateCommandOutput(stdoutBuf, 6000)
      const errTrim = truncateCommandOutput(stderrBuf, 3000)
      resolve(
        JSON.stringify(
          {
            cwd: subPath || '.',
            exitCode,
            timedOut,
            truncated: outTrim.truncated || errTrim.truncated,
            stdout: outTrim.text,
            stderr: errTrim.text
          },
          null,
          2
        )
      )
    }

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdoutBuf.length < 200_000) stdoutBuf += chunk.toString('utf8')
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderrBuf.length < 200_000) stderrBuf += chunk.toString('utf8')
    })
    child.on('error', (err) => finish(null, err.message))
    child.on('close', (code) => finish(code))
  })
}

export async function runTerminalSessionCommand(
  rootDir: string,
  args: StartTerminalSessionInput,
  opts?: {
    approvedTokenValid?: boolean
    onNeedsApproval?: (assessment: CommandAssessment, cwd: string) => void
  }
): Promise<string> {
  const res = await getSharedTerminalSessionManager().startSession(rootDir, args, opts)
  return JSON.stringify(res, null, 2)
}

export async function manageTerminalSession(args: ManageTerminalSessionInput): Promise<string> {
  return getSharedTerminalSessionManager().manageSession(args)
}

export function registerToolIpcHandlers(): void {
  ipcMain.handle(IPC_CHANNELS.TOOLS_GET_EDIT_MODE, (): EditExecutionModeDto => {
    return getEditExecutionMode()
  })

  ipcMain.handle(
    IPC_CHANNELS.TOOLS_SET_EDIT_MODE,
    (_event, mode: EditExecutionModeDto): EditExecutionModeDto => {
      return setEditExecutionMode(mode)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.TOOLS_APPROVE_EXECUTE,
    async (
      _event,
      input: {
        command: string
        path?: string
        approvalToken: string
        callName?: string
        toolArgs?: Record<string, unknown>
      }
    ): Promise<{ ok: boolean; resultMarkdown: string; error?: string }> => {
      const rawName = String(input?.callName ?? '').trim()
      const isMcpCall = rawName.includes(':')
      const callName = isMcpCall
        ? rawName
        : rawName === 'run_in_terminal'
          ? 'run_in_terminal'
          : 'execute_command'
      const rootDir = getActiveWorkspaceRoot()
      if (!rootDir && !isMcpCall) {
        const error = 'Open a workspace folder before executing AI commands.'
        return {
          ok: false,
          resultMarkdown: formatMcpResults([
            { mcp_action: 'result', name: callName, status: 'error', error }
          ]),
          error
        }
      }

      const command = String(input?.command ?? '').trim()
      const token = String(input?.approvalToken ?? '').trim()
      const valid = token ? getSharedApprovalStore().consume(token, command, rootDir ?? '') : false
      if (!valid) {
        const error = 'Approval token is invalid, expired, or does not match this command.'
        return {
          ok: false,
          resultMarkdown: formatMcpResults([
            { mcp_action: 'result', name: callName, status: 'error', error }
          ]),
          error
        }
      }

      try {
        if (isMcpCall) {
          const toolRes = await getSharedToolRegistry().executeCall(
            {
              mcp_action: 'call',
              name: callName,
              purpose: 'Approved external MCP tool call',
              arguments: input?.toolArgs ?? {}
            },
            {
              rootDir,
              source: 'McpApproval',
              onFileRead: (relPath) => recordBrainFileRead(rootDir, relPath),
              onFileEdited: (relPath, editor) => recordBrainFileEdited(rootDir, relPath, editor)
            }
          )
          if (rootDir) {
            await getSharedMemoryStore()
              .appendEvent(rootDir, {
                kind: 'note',
                summary: `Approved MCP tool: ${callName}`,
                source: 'CommandApproval'
              })
              .catch(() => {})
          }
          return {
            ok: toolRes.status === 'success',
            resultMarkdown: formatMcpResults([toolRes]),
            ...(toolRes.error ? { error: toolRes.error } : {})
          }
        }

        const output =
          callName === 'run_in_terminal'
            ? await runTerminalSessionCommand(
                rootDir!,
                { command, path: input?.path },
                { approvedTokenValid: true }
              )
            : await runSafeWorkspaceCommand(
                rootDir!,
                { command, path: input?.path },
                { approvedTokenValid: true }
              )
        await getSharedMemoryStore()
          .appendEvent(rootDir!, {
            kind: 'note',
            summary: `Approved AI ${callName}: ${command.slice(0, 100)}`,
            source: 'CommandApproval'
          })
          .catch(() => {})
        return {
          ok: true,
          resultMarkdown: formatMcpResults([
            { mcp_action: 'result', name: callName, status: 'success', output }
          ])
        }
      } catch (err: unknown) {
        const error = err instanceof Error ? err.message : 'Command execution failed'
        return {
          ok: false,
          resultMarkdown: formatMcpResults([
            { mcp_action: 'result', name: callName, status: 'error', error }
          ]),
          error
        }
      }
    }
  )
}
