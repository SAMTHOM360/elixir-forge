import { spawn } from 'node:child_process'
import {
  detectDefaultShell,
  evaluateCommandRisk,
  truncateCommandOutput,
  type CommandAssessment
} from '@core/command-guard'
import { ToolRegistry, type EditExecutionMode } from '@core/tool-registry'
import { assertInsideJail } from '@core/workspace-jail'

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
