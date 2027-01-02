import { spawn } from 'node:child_process'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { resolveJailedPath } from '../security/folder-jail.js'
import { assertNotAborted, BrainError } from '../types/contracts.js'
import type { WorktreeDiffReport } from './worktree-manager.js'

export interface GateCommandSpec {
  name: string
  command: string
  args?: string[]
  /** Optional relative subdirectory inside worktreePath. */
  cwdRel?: string
  timeoutMs?: number
  env?: Record<string, string>
  /** Defaults to false when args[] is supplied, true when running a raw command string. */
  shell?: boolean
}

export interface GateStepResult {
  name: string
  command: string
  passed: boolean
  exitCode: number | null
  signal?: string | null
  timedOut: boolean
  durationMs: number
  stdoutTail: string
  stderrTail: string
  failureSummary?: string
}

export interface DeterministicGateOptions {
  worktreePath: string
  taskId?: string
  steps?: GateCommandSpec[]
  /** Convenience single verification command string (used if steps is omitted or empty). */
  verifyCmd?: string
  /** Optional zero-AI ownedFiles[] compliance check executed before/with command gates. */
  inspectDiff?: () => Promise<WorktreeDiffReport>
  /** Reject gate immediately if worktree edited files outside ownedFiles[]. Default: true when inspectDiff is supplied. */
  enforceOwnedFiles?: boolean
  /** Stop on first failing step. Default: true. */
  failFast?: boolean
  /** Maximum UTF-8 bytes kept from the tail of stdout/stderr per step. Default: 16384. */
  maxOutputBytes?: number
  signal?: AbortSignal
}

export interface DeterministicGateResult {
  passed: boolean
  worktreePath: string
  taskId?: string
  llmCallsMade: 0
  totalDurationMs: number
  steps: GateStepResult[]
  failedStep?: GateStepResult
  ownershipViolations: string[]
  handoverSummary: string
  checkedAt: string
}

const DEFAULT_TIMEOUT_MS = 120_000
const DEFAULT_MAX_OUTPUT_BYTES = 16 * 1024

function appendTail(existing: string, chunk: string, maxBytes: number): string {
  const combined = existing + chunk
  if (Buffer.byteLength(combined, 'utf8') <= maxBytes) {
    return combined
  }
  const buf = Buffer.from(combined, 'utf8')
  const sliced = buf.subarray(Math.max(0, buf.length - maxBytes))
  return sliced.toString('utf8')
}

function summarizeFailureOutput(stdoutTail: string, stderrTail: string): string {
  const combined = [stderrTail.trim(), stdoutTail.trim()].filter(Boolean).join('\n')
  if (!combined) return 'Command exited with non-zero status and no output.'
  const lines = combined
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter(Boolean)
  return lines.slice(-12).join('\n')
}

const WINDOWS_CMD_SHIMS = new Set(['npm', 'npx', 'pnpm', 'yarn'])

/** Quotes a single argument safely for Windows cmd.exe invocation (rejects NUL/newlines). */
export function quoteWindowsCmdArg(arg: string): string {
  if (/[\0\r\n]/.test(arg)) {
    throw new BrainError(
      'VALIDATION_ERROR',
      'Gate command argument cannot contain NUL or newline characters.'
    )
  }
  if (arg.length === 0) return '""'
  if (!/[\s"&|<>^()%!]/.test(arg)) return arg
  // Escape backslashes before double-quotes and double-quotes themselves, then wrap in quotes.
  const escaped = arg.replace(/(\\*)(")/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')
  return `"${escaped}"`
}

/** Builds a cross-OS spawn invocation (uses cmd.exe /d /s /c with quoted args for Win32 .cmd shims). */
export function resolveGateInvocation(
  command: string,
  args: string[],
  useShell: boolean,
  platform: NodeJS.Platform = process.platform
): {
  cmd: string
  args: string[]
  shell: boolean
  windowsVerbatimArguments?: boolean
} {
  if (useShell) {
    if (args.length > 0) {
      const joined = platform === 'win32'
        ? [command, ...args.map(quoteWindowsCmdArg)].join(' ')
        : [command, ...args].join(' ')
      return { cmd: joined, args: [], shell: true }
    }
    return { cmd: command, args: [], shell: true }
  }
  if (platform === 'win32' && WINDOWS_CMD_SHIMS.has(command.toLowerCase())) {
    const quotedLine = [`${command}.cmd`, ...args.map(quoteWindowsCmdArg)].join(' ')
    return {
      cmd: 'cmd.exe',
      args: ['/d', '/s', '/c', `"${quotedLine}"`],
      shell: false,
      windowsVerbatimArguments: true
    }
  }
  return { cmd: command, args, shell: false }
}

async function runSingleStep(
  worktreePath: string,
  spec: GateCommandSpec,
  maxOutputBytes: number,
  signal?: AbortSignal
): Promise<GateStepResult> {
  assertNotAborted(signal)

  const stepName = spec.name?.trim() || 'verify'
  const rawCommand = spec.command?.trim()
  if (!rawCommand) {
    throw new BrainError('VALIDATION_ERROR', `Gate step "${stepName}" has an empty command.`)
  }

  let stepCwd = worktreePath
  if (spec.cwdRel) {
    const jailed = await resolveJailedPath(worktreePath, spec.cwdRel, {
      allowRoot: true,
      signal
    })
    stepCwd = jailed.absPath
  }

  const args = spec.args ?? []
  const useShell = spec.shell ?? (spec.args === undefined)
  const resolved = resolveGateInvocation(rawCommand, args, useShell)
  const displayCmd = args.length > 0 ? `${rawCommand} ${args.join(' ')}` : rawCommand
  const timeoutMs = Math.max(100, Math.floor(spec.timeoutMs ?? DEFAULT_TIMEOUT_MS))

  const startedAt = Date.now()

  return new Promise<GateStepResult>((resolve, reject) => {
    let stdoutTail = ''
    let stderrTail = ''
    let timedOut = false
    let aborted = false
    let settled = false

    const child = spawn(resolved.cmd, resolved.args, {
      cwd: stepCwd,
      env: spec.env ? { ...process.env, ...spec.env } : process.env,
      shell: resolved.shell,
      ...(resolved.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    })

    const killChild = () => {
      try {
        child.kill('SIGTERM')
      } catch {
        // Ignore already-exited errors.
      }
      const forceTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL')
        } catch {
          // Ignore already-exited errors.
        }
      }, 500)
      forceTimer.unref()
    }

    const onAbort = () => {
      aborted = true
      killChild()
    }

    if (signal) {
      if (signal.aborted) {
        onAbort()
      } else {
        signal.addEventListener('abort', onAbort, { once: true })
      }
    }

    const timer = setTimeout(() => {
      timedOut = true
      killChild()
    }, timeoutMs)
    timer.unref()

    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => {
      stdoutTail = appendTail(stdoutTail, chunk, maxOutputBytes)
    })
    child.stderr?.on('data', (chunk: string) => {
      stderrTail = appendTail(stderrTail, chunk, maxOutputBytes)
    })

    const cleanup = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }

    child.once('error', (err) => {
      if (settled) return
      settled = true
      cleanup()
      if (aborted) {
        reject(new BrainError('ABORTED', 'Deterministic gate aborted.', { cause: err }))
        return
      }
      const durationMs = Date.now() - startedAt
      resolve({
        name: stepName,
        command: displayCmd,
        passed: false,
        exitCode: null,
        timedOut,
        durationMs,
        stdoutTail,
        stderrTail: appendTail(stderrTail, err.message, maxOutputBytes),
        failureSummary: err.message
      })
    })

    child.once('close', (code, exitSignal) => {
      if (settled) return
      settled = true
      cleanup()
      if (aborted) {
        reject(new BrainError('ABORTED', 'Deterministic gate aborted.'))
        return
      }
      const durationMs = Date.now() - startedAt
      const passed = !timedOut && code === 0
      resolve({
        name: stepName,
        command: displayCmd,
        passed,
        exitCode: code,
        ...(exitSignal ? { signal: exitSignal } : {}),
        timedOut,
        durationMs,
        stdoutTail,
        stderrTail,
        ...(!passed
          ? {
              failureSummary: timedOut
                ? `Timed out after ${timeoutMs}ms.\n${summarizeFailureOutput(stdoutTail, stderrTail)}`
                : summarizeFailureOutput(stdoutTail, stderrTail)
            }
          : {})
      })
    })
  })
}

/**
 * Runs deterministic checks (typecheck, lint, test, ownedFiles[] diff guard) inside an isolated worktree
 * with 0 LLM calls before Critic/Arbiter review is allowed to wake.
 */
export async function runDeterministicGate(
  options: DeterministicGateOptions
): Promise<DeterministicGateResult> {
  assertNotAborted(options.signal)

  const worktreePath = path.resolve(options.worktreePath)
  try {
    const st = await stat(worktreePath)
    if (!st.isDirectory()) {
      throw new BrainError('VALIDATION_ERROR', `Worktree path is not a directory: "${worktreePath}"`)
    }
  } catch (err) {
    if (err instanceof BrainError) throw err
    throw new BrainError('NOT_FOUND', `Worktree directory does not exist: "${worktreePath}"`, {
      cause: err
    })
  }

  const startedAt = Date.now()
  let ownershipViolations: string[] = []

  if (options.inspectDiff && options.enforceOwnedFiles !== false) {
    const diff = await options.inspectDiff()
    if (!diff.ownershipCompliant) {
      ownershipViolations = diff.ownershipViolations
      const summary = `Deterministic gate FAILED ownership guard: modified files outside ownedFiles[]: [${ownershipViolations.join(', ')}].`
      return {
        passed: false,
        worktreePath,
        ...(options.taskId ? { taskId: options.taskId } : {}),
        llmCallsMade: 0,
        totalDurationMs: Date.now() - startedAt,
        steps: [],
        ownershipViolations,
        handoverSummary: summary,
        checkedAt: new Date().toISOString()
      }
    }
  }

  const specs: GateCommandSpec[] =
    options.steps && options.steps.length > 0
      ? options.steps
      : options.verifyCmd?.trim()
        ? [{ name: 'verify', command: options.verifyCmd.trim(), shell: true }]
        : []

  if (specs.length === 0) {
    throw new BrainError(
      'VALIDATION_ERROR',
      'Deterministic gate requires at least one command step or verifyCmd.'
    )
  }

  const maxOutputBytes = Math.max(1024, Math.floor(options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES))
  const failFast = options.failFast ?? true
  const stepResults: GateStepResult[] = []
  let failedStep: GateStepResult | undefined

  for (const spec of specs) {
    assertNotAborted(options.signal)
    const res = await runSingleStep(worktreePath, spec, maxOutputBytes, options.signal)
    stepResults.push(res)
    if (!res.passed) {
      if (!failedStep) failedStep = res
      if (failFast) break
    }
  }

  const totalDurationMs = Date.now() - startedAt
  const passed = ownershipViolations.length === 0 && stepResults.every((s) => s.passed)

  let handoverSummary: string
  if (passed) {
    const timings = stepResults.map((s) => `${s.name}:${s.durationMs}ms`).join(', ')
    handoverSummary = `Deterministic gate PASSED (${timings}; 0 ownership violations; 0 LLM calls).`
  } else {
    const failure = failedStep ?? stepResults.find((s) => !s.passed)
    handoverSummary = failure
      ? `Deterministic gate FAILED at step "${failure.name}" (exit=${failure.exitCode ?? 'null'}, timedOut=${failure.timedOut}): ${failure.failureSummary ?? 'failed'}`
      : 'Deterministic gate FAILED.'
  }

  return {
    passed,
    worktreePath,
    ...(options.taskId ? { taskId: options.taskId } : {}),
    llmCallsMade: 0,
    totalDurationMs,
    steps: stepResults,
    ...(failedStep ? { failedStep } : {}),
    ownershipViolations,
    handoverSummary,
    checkedAt: new Date().toISOString()
  }
}
