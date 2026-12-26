import { ipcMain } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import {
  ApprovalTokenStore,
  detectDefaultShell,
  evaluateCommandRisk,
  truncateCommandOutput
} from '@core/command-guard'
import {
  IPC_CHANNELS,
  type CommandAssessmentDto,
  type TerminalRunInputDto,
  type TerminalRunResultDto,
  type TerminalShellInfoDto
} from '@shared/ipc'
import { getActiveWorkspaceRoot } from './workspace'

const approvals = new ApprovalTokenStore()
const activeProcesses = new Map<string, ChildProcess>()
const DEFAULT_TIMEOUT_MS = 60_000

export function getSharedApprovalStore(): ApprovalTokenStore {
  return approvals
}

function requireActiveRoot(): string {
  const root = getActiveWorkspaceRoot()
  if (!root) {
    throw new Error('Open a workspace folder before running terminal commands.')
  }
  return root
}

export function registerTerminalIpcHandlers(): void {
  ipcMain.handle(IPC_CHANNELS.TERMINAL_GET_SHELL, (): TerminalShellInfoDto => {
    const shell = detectDefaultShell()
    return {
      executable: shell.executable,
      label: shell.label,
      kind: shell.kind,
      cwd: getActiveWorkspaceRoot()
    }
  })

  ipcMain.handle(
    IPC_CHANNELS.TERMINAL_EVALUATE,
    (_event, command: string): CommandAssessmentDto => {
      return evaluateCommandRisk(String(command ?? ''))
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.TERMINAL_APPROVE_ONCE,
    (_event, command: string): { token: string; cwd: string } => {
      const cwd = requireActiveRoot()
      const assessment = evaluateCommandRisk(String(command ?? ''))
      if (assessment.risk === 'blocked') {
        throw new Error(`Command is blocked: ${assessment.reasons.join('; ')}`)
      }
      return {
        token: approvals.issue(assessment.command, cwd),
        cwd
      }
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.TERMINAL_RUN,
    async (_event, input: TerminalRunInputDto): Promise<TerminalRunResultDto> => {
      const cwd = requireActiveRoot()
      const command = String(input?.command ?? '').trim()
      const startedAt = Date.now()
      const assessment = evaluateCommandRisk(command)

      if (assessment.risk === 'blocked') {
        return {
          ok: false,
          command,
          cwd,
          exitCode: null,
          stdout: '',
          stderr: '',
          truncated: false,
          durationMs: 0,
          error: `Blocked by CommandGuard: ${assessment.reasons.join('; ')}`
        }
      }

      const mustApprove = Boolean(input?.fromAi) || assessment.requiresApproval
      if (mustApprove) {
        const valid = input?.approvalToken
          ? approvals.consume(input.approvalToken, command, cwd)
          : false
        if (!valid) {
          return {
            ok: false,
            command,
            cwd,
            exitCode: null,
            stdout: '',
            stderr: '',
            truncated: false,
            durationMs: 0,
            error: `Approval required: ${assessment.reasons.join('; ') || 'Explicit user confirmation required.'}`
          }
        }
      }

      const shell = detectDefaultShell()
      const timeoutMs = Math.max(1000, Math.min(input?.timeoutMs ?? DEFAULT_TIMEOUT_MS, 180_000))
      const runId = input?.runId || `cmd-${Date.now()}`

      return new Promise<TerminalRunResultDto>((resolve) => {
        let stdoutBuf = ''
        let stderrBuf = ''
        let settled = false
        let timedOut = false

        const child = spawn(shell.executable, [...shell.argsPrefix, command], {
          cwd,
          env: { ...process.env, NO_COLOR: '1' },
          stdio: ['ignore', 'pipe', 'pipe']
        })
        activeProcesses.set(runId, child)

        const timer = setTimeout(() => {
          timedOut = true
          try {
            child.kill('SIGTERM')
          } catch {
            // Ignore kill error.
          }
        }, timeoutMs)

        const finish = (exitCode: number | null, errMsg?: string) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          activeProcesses.delete(runId)
          const outTrim = truncateCommandOutput(stdoutBuf, 6000)
          const errTrim = truncateCommandOutput(stderrBuf, 4000)
          resolve({
            ok: exitCode === 0 && !errMsg && !timedOut,
            command,
            cwd,
            exitCode,
            stdout: outTrim.text,
            stderr: errTrim.text,
            truncated: outTrim.truncated || errTrim.truncated,
            durationMs: Date.now() - startedAt,
            error: timedOut ? `Command timed out after ${timeoutMs}ms` : errMsg
          })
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
  )

  ipcMain.handle(IPC_CHANNELS.TERMINAL_ABORT, (_event, runId: string): boolean => {
    const child = activeProcesses.get(runId)
    if (!child) return false
    try {
      child.kill('SIGTERM')
      activeProcesses.delete(runId)
      return true
    } catch {
      return false
    }
  })
}
