import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  detectDefaultShell,
  evaluateCommandRisk,
  type CommandAssessment,
  type DetectedShell
} from './command-guard'
import { assertInsideJail, normalizeRelPath } from './workspace-jail'

export const DEFAULT_TERMINAL_RING_LINES = 2000
export const DEFAULT_MAX_TERMINAL_SESSIONS = 50

export type TerminalSessionStatus = 'running' | 'stopped' | 'exited'

export interface StartTerminalSessionInput {
  command: string
  path?: string
  profile?: string
  auto_focus?: boolean
}

export interface StartTerminalSessionResult {
  session_id: string
  command: string
  cwd: string
  profile: string
  status: TerminalSessionStatus
  pid?: number
}

export interface ManageTerminalSessionInput {
  action: 'list' | 'read' | 'stop' | 'close'
  session_id?: string
  tail_lines?: number
  delay_seconds?: number
}

export interface TerminalSessionSummary {
  session_id: string
  command: string
  cwd: string
  profile: string
  status: TerminalSessionStatus
  exit_code: number | null
  pid?: number
  uptime_ms: number
  buffered_lines: number
}

export class LineRingBuffer {
  private readonly capacity: number
  private readonly buffer: string[] = []
  private partial = ''

  constructor(capacity = DEFAULT_TERMINAL_RING_LINES) {
    this.capacity = Math.max(10, Math.floor(capacity))
  }

  pushChunk(chunkText: string): void {
    if (!chunkText) return
    const normalized = chunkText.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
    const combined = this.partial + normalized
    const parts = combined.split('\n')
    this.partial = parts.pop() ?? ''
    for (const line of parts) {
      this.pushLine(line)
    }
  }

  pushLine(line: string): void {
    if (this.buffer.length >= this.capacity) {
      this.buffer.shift()
    }
    this.buffer.push(line)
  }

  flush(): void {
    if (this.partial.length > 0) {
      this.pushLine(this.partial)
      this.partial = ''
    }
  }

  size(): number {
    return this.buffer.length + (this.partial.length > 0 ? 1 : 0)
  }

  getTail(tailLines = 200): { totalLines: number; lines: string[] } {
    const all = this.partial.length > 0 ? [...this.buffer, this.partial] : [...this.buffer]
    const limit = Math.max(1, Math.min(Math.floor(tailLines), this.capacity))
    const sliced = all.length > limit ? all.slice(all.length - limit) : all
    return {
      totalLines: all.length,
      lines: sliced
    }
  }
}

export function resolveShellProfile(
  profile?: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env
): DetectedShell {
  const clean = profile?.trim().toLowerCase()
  if (!clean || clean === 'default') {
    return detectDefaultShell(platform, env)
  }
  if (clean === 'powershell' || clean === 'pwsh') {
    return {
      executable: platform === 'win32' ? 'powershell.exe' : 'pwsh',
      argsPrefix: ['-NoProfile', '-NonInteractive', '-Command'],
      label: clean,
      kind: 'powershell'
    }
  }
  if (clean === 'cmd') {
    return {
      executable: env['ComSpec'] || 'cmd.exe',
      argsPrefix: ['/d', '/s', '/c'],
      label: 'cmd',
      kind: 'cmd'
    }
  }
  if (clean === 'bash') {
    return {
      executable: platform === 'win32' ? 'bash.exe' : '/bin/bash',
      argsPrefix: ['-lc'],
      label: 'bash',
      kind: 'posix'
    }
  }
  if (clean === 'zsh') {
    return {
      executable: 'zsh',
      argsPrefix: ['-lc'],
      label: 'zsh',
      kind: 'posix'
    }
  }
  if (clean === 'sh') {
    return {
      executable: platform === 'win32' ? 'sh.exe' : '/bin/sh',
      argsPrefix: ['-lc'],
      label: 'sh',
      kind: 'posix'
    }
  }
  return detectDefaultShell(platform, env)
}

function validateSubPath(rawPath?: string): string {
  if (!rawPath || !rawPath.trim()) return ''
  const trimmed = rawPath.trim()
  if (trimmed.includes('\\')) {
    throw new Error('Paths must use POSIX "/" separators; backslashes are rejected.')
  }
  if (trimmed.startsWith('~') || trimmed.startsWith('/')) {
    throw new Error('Absolute and home paths are rejected; use workspace-relative paths.')
  }
  return normalizeRelPath(trimmed)
}

interface ManagedSession {
  id: string
  command: string
  cwdRel: string
  cwdAbs: string
  profile: string
  startedAt: number
  status: TerminalSessionStatus
  exitCode: number | null
  stopRequested: boolean
  ring: LineRingBuffer
  child: ChildProcess | null
  killTimer?: ReturnType<typeof setTimeout>
}

export class TerminalSessionManager {
  private readonly sessions = new Map<string, ManagedSession>()
  private readonly maxBufferLines: number
  private readonly maxSessions: number

  constructor(opts?: { maxBufferLines?: number; maxSessions?: number }) {
    this.maxBufferLines = Math.max(10, opts?.maxBufferLines ?? DEFAULT_TERMINAL_RING_LINES)
    this.maxSessions = Math.max(2, opts?.maxSessions ?? DEFAULT_MAX_TERMINAL_SESSIONS)
  }

  async startSession(
    rootDir: string,
    input: StartTerminalSessionInput,
    opts?: {
      approvedTokenValid?: boolean
      onNeedsApproval?: (assessment: CommandAssessment, cwd: string) => void
    }
  ): Promise<StartTerminalSessionResult> {
    const command = (input.command ?? '').trim()
    if (!command) {
      throw new Error('Argument "command" cannot be empty.')
    }

    const subPath = validateSubPath(input.path)
    const { absPath: cwdAbs } = await assertInsideJail(rootDir, subPath)
    const assessment = evaluateCommandRisk(command)

    if (assessment.risk === 'blocked') {
      throw new Error(`Blocked by CommandGuard: ${assessment.reasons.join('; ')}`)
    }

    if (assessment.requiresApproval && !opts?.approvedTokenValid) {
      opts?.onNeedsApproval?.(assessment, cwdAbs)
      throw new Error(
        `Approval required (${assessment.reasons.join('; ')}). Waiting for user approval in ElixirForge.`
      )
    }

    this.evictFinishedIfNeeded()

    const shell = resolveShellProfile(input.profile)
    const id = `term_${randomBytes(4).toString('hex')}`
    const ring = new LineRingBuffer(this.maxBufferLines)

    const child = spawn(shell.executable, [...shell.argsPrefix, command], {
      cwd: cwdAbs,
      env: { ...process.env, NO_COLOR: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: process.platform !== 'win32'
    })

    const session: ManagedSession = {
      id,
      command,
      cwdRel: subPath || '.',
      cwdAbs,
      profile: shell.label,
      startedAt: Date.now(),
      status: 'running',
      exitCode: null,
      stopRequested: false,
      ring,
      child
    }
    this.sessions.set(id, session)

    child.stdout?.on('data', (chunk: Buffer) => {
      ring.pushChunk(chunk.toString('utf8'))
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      ring.pushChunk(chunk.toString('utf8'))
    })
    child.on('error', (err) => {
      ring.pushChunk(`\n[spawn error: ${err.message}]\n`)
      ring.flush()
      session.status = session.stopRequested ? 'stopped' : 'exited'
      session.child = null
    })
    child.on('close', (code) => {
      if (session.killTimer) {
        clearTimeout(session.killTimer)
        session.killTimer = undefined
      }
      ring.flush()
      session.exitCode = code
      session.status = session.stopRequested ? 'stopped' : 'exited'
      session.child = null
    })

    return {
      session_id: id,
      command,
      cwd: session.cwdRel,
      profile: shell.label,
      status: session.status,
      pid: child.pid
    }
  }

  listSessions(): TerminalSessionSummary[] {
    const now = Date.now()
    return Array.from(this.sessions.values()).map((s) => ({
      session_id: s.id,
      command: s.command,
      cwd: s.cwdRel,
      profile: s.profile,
      status: s.status,
      exit_code: s.exitCode,
      pid: s.child?.pid,
      uptime_ms: Math.max(0, now - s.startedAt),
      buffered_lines: s.ring.size()
    }))
  }

  async readSession(
    sessionId: string,
    opts?: { tail_lines?: number; delay_seconds?: number }
  ): Promise<{
    session_id: string
    status: TerminalSessionStatus
    exit_code: number | null
    uptime_ms: number
    total_lines: number
    returned_lines: number
    output: string
  }> {
    const session = this.requireSession(sessionId)
    const delaySec = Math.max(0, Math.min(Number(opts?.delay_seconds ?? 0) || 0, 10))
    if (delaySec > 0) {
      await new Promise((r) => setTimeout(r, delaySec * 1000))
    }
    const tailLines = Math.max(1, Math.min(Number(opts?.tail_lines ?? 200) || 200, this.maxBufferLines))
    const { totalLines, lines } = session.ring.getTail(tailLines)
    return {
      session_id: session.id,
      status: session.status,
      exit_code: session.exitCode,
      uptime_ms: Math.max(0, Date.now() - session.startedAt),
      total_lines: totalLines,
      returned_lines: lines.length,
      output: lines.join('\n')
    }
  }

  stopSession(sessionId: string): {
    session_id: string
    status: TerminalSessionStatus
    stop_requested: boolean
    kept_open: boolean
  } {
    const session = this.requireSession(sessionId)
    session.stopRequested = true
    const child = session.child
    if (child && session.status === 'running') {
      this.sendInterruptSignal(child)
      session.ring.flush()
      session.ring.pushLine('[SIGINT sent — session remains open]')
    }
    return {
      session_id: session.id,
      status: session.status,
      stop_requested: true,
      kept_open: true
    }
  }

  closeSession(sessionId: string): { session_id: string; closed: boolean } {
    const session = this.requireSession(sessionId)
    this.terminateChild(session)
    this.sessions.delete(session.id)
    return {
      session_id: session.id,
      closed: true
    }
  }

  writeToSession(sessionId: string, data: string): boolean {
    const session = this.requireSession(sessionId)
    if (!session.child?.stdin || session.child.stdin.destroyed || !session.child.stdin.writable) {
      return false
    }
    session.child.stdin.write(data)
    return true
  }

  async manageSession(input: ManageTerminalSessionInput): Promise<string> {
    switch (input.action) {
      case 'list': {
        return JSON.stringify({ sessions: this.listSessions() }, null, 2)
      }
      case 'read': {
        const id = this.requireSessionId(input.session_id, 'read')
        const res = await this.readSession(id, {
          tail_lines: input.tail_lines,
          delay_seconds: input.delay_seconds
        })
        return JSON.stringify(res, null, 2)
      }
      case 'stop': {
        const id = this.requireSessionId(input.session_id, 'stop')
        return JSON.stringify(this.stopSession(id), null, 2)
      }
      case 'close': {
        const id = this.requireSessionId(input.session_id, 'close')
        return JSON.stringify(this.closeSession(id), null, 2)
      }
      default:
        throw new Error(`Unsupported terminal_session action: ${String(input.action)}`)
    }
  }

  disposeAll(): void {
    for (const session of this.sessions.values()) {
      this.terminateChild(session)
    }
    this.sessions.clear()
  }

  private requireSessionId(sessionId: string | undefined, action: string): string {
    const clean = (sessionId ?? '').trim()
    if (!clean) {
      throw new Error(`Argument "session_id" is required for terminal_session action "${action}".`)
    }
    return clean
  }

  private requireSession(sessionId: string): ManagedSession {
    const session = this.sessions.get(sessionId.trim())
    if (!session) {
      throw new Error(`Terminal session not found: "${sessionId}".`)
    }
    return session
  }

  private sendInterruptSignal(child: ChildProcess): void {
    try {
      if (child.stdin && !child.stdin.destroyed && child.stdin.writable) {
        child.stdin.write('\x03')
      }
    } catch {
      // Ignore stdin write errors.
    }

    if (process.platform !== 'win32' && child.pid) {
      try {
        process.kill(-child.pid, 'SIGINT')
        return
      } catch {
        // Fallback to direct child signal below.
      }
    }
    try {
      child.kill('SIGINT')
    } catch {
      // Ignore if already exited.
    }
  }

  private terminateChild(session: ManagedSession): void {
    if (session.killTimer) {
      clearTimeout(session.killTimer)
      session.killTimer = undefined
    }
    const child = session.child
    if (!child) return

    try {
      if (child.stdin && !child.stdin.destroyed) {
        child.stdin.end()
      }
    } catch {
      // Ignore.
    }

    if (process.platform === 'win32' && child.pid) {
      try {
        spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
          stdio: 'ignore',
          windowsHide: true
        })
      } catch {
        try {
          child.kill('SIGKILL')
        } catch {
          // Ignore.
        }
      }
      session.child = null
      return
    }

    const targetPid = child.pid
    try {
      if (targetPid) {
        process.kill(-targetPid, 'SIGTERM')
      } else {
        child.kill('SIGTERM')
      }
    } catch {
      try {
        child.kill('SIGTERM')
      } catch {
        // Ignore.
      }
    }

    session.killTimer = setTimeout(() => {
      try {
        if (targetPid) {
          process.kill(-targetPid, 'SIGKILL')
        } else {
          child.kill('SIGKILL')
        }
      } catch {
        // Process already exited.
      }
    }, 600)
    session.killTimer.unref?.()
    session.child = null
  }

  private evictFinishedIfNeeded(): void {
    if (this.sessions.size < this.maxSessions) return
    for (const [id, session] of this.sessions.entries()) {
      if (session.status !== 'running') {
        this.sessions.delete(id)
        if (this.sessions.size < this.maxSessions) return
      }
    }
  }
}
