import { randomBytes } from 'node:crypto'

export type CommandRiskLevel = 'safe' | 'caution' | 'blocked'

export interface CommandAssessment {
  command: string
  risk: CommandRiskLevel
  reasons: string[]
  requiresApproval: boolean
}

export interface DetectedShell {
  executable: string
  argsPrefix: string[]
  label: string
  kind: 'posix' | 'powershell' | 'cmd'
}

interface GuardRule {
  level: 'blocked' | 'caution'
  reason: string
  pattern: RegExp
}

const GUARD_RULES: readonly GuardRule[] = [
  // Catastrophic / hard-blocked POSIX & cross-OS patterns
  {
    level: 'blocked',
    reason: 'Recursive forced deletion targeting root, home, or wildcard',
    pattern: /\brm\s+(-[a-zA-Z]*r[a-zA-Z]*f|-[a-zA-Z]*f[a-zA-Z]*r|--recursive\s+--force)\s+(\/|~|\*|\.\.(\/|\s|$))/i
  },
  {
    level: 'blocked',
    reason: 'Filesystem formatting command detected',
    pattern: /\b(mkfs(\.[a-z0-9]+)?|format-volume|diskpart|fdisk|parted)\b/i
  },
  {
    level: 'blocked',
    reason: 'Raw block-device write via dd',
    pattern: /\bdd\b[^\n]*\bof=\/dev\//i
  },
  {
    level: 'blocked',
    reason: 'System shutdown or reboot command',
    pattern: /\b(shutdown|reboot|poweroff|halt|restart-computer|stop-computer)\b/i
  },
  {
    level: 'blocked',
    reason: 'Fork bomb pattern detected',
    pattern: /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/
  },
  {
    level: 'blocked',
    reason: 'Remote script piped directly into shell execution',
    pattern: /\b(curl|wget)\b[^\n|]*\|\s*(sudo\s+)?(sh|bash|zsh|pwsh|powershell)\b/i
  },
  {
    level: 'blocked',
    reason: 'PowerShell remote Invoke-Expression pattern',
    pattern: /\b(iex|invoke-expression)\b[^\n]*(irm|invoke-restmethod|iwr|invoke-webrequest|downloadstring)/i
  },
  {
    level: 'blocked',
    reason: 'Privilege escalation via sudo / su / runas',
    pattern: /(^|[;&|]\s*)(sudo|su|runas)\b/i
  },
  {
    level: 'blocked',
    reason: 'Windows recursive drive/root deletion',
    pattern: /\b(rd|rmdir)\s+\/s\s+\/q\s+[a-z]:\\?\s*($|[;&|])/i
  },
  {
    level: 'blocked',
    reason: 'PowerShell recursive forced deletion of root or wildcard',
    pattern: /\bremove-item\b[^\n]*-recurse[^\n]*-force[^\n]*(\s+[a-z]:\\|\s+\/|\s+\*)/i
  },
  {
    level: 'blocked',
    reason: 'Destructive git force-push is blocked',
    pattern: /\bgit\s+push\b[^\n]*(--force-with-lease|--force|-f\b)/i
  },

  // Caution / require explicit one-use approval
  {
    level: 'caution',
    reason: 'Deletes files recursively or forcefully',
    pattern: /\b(rm\s+-[a-zA-Z]*[rf]|del\s+\/s|remove-item\b[^\n]*-(recurse|force))/i
  },
  {
    level: 'caution',
    reason: 'Hard git reset or clean discards uncommitted changes',
    pattern: /\bgit\s+(reset\s+--hard|clean\s+-[a-zA-Z]*f|checkout\s+--\s+\.|restore\s+\.)/i
  },
  {
    level: 'caution',
    reason: 'Git commit or push modifies repository history/remote',
    pattern: /\bgit\s+(commit|push|rebase|merge|cherry-pick|tag\s+-d)\b/i
  },
  {
    level: 'caution',
    reason: 'Package installation or npx execution may download/run external code',
    pattern: /\b(npm\s+(install|i|uninstall|ci)|npx|pnpm\s+(add|install|dlx)|yarn\s+(add|install)|pip\s+install|apt(-get)?\s+install|winget\s+install|choco\s+install)\b/i
  },
  {
    level: 'caution',
    reason: 'Permission or ownership modification',
    pattern: /\b(chmod|chown|icacls|takeown)\b/i
  },
  {
    level: 'caution',
    reason: 'Process termination command',
    pattern: /\b(killall|pkill|taskkill|stop-process)\b/i
  }
]

export function detectDefaultShell(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env
): DetectedShell {
  if (platform === 'win32') {
    const comspec = env['ComSpec'] || 'cmd.exe'
    if (env['PSModulePath']) {
      return {
        executable: 'powershell.exe',
        argsPrefix: ['-NoProfile', '-NonInteractive', '-Command'],
        label: 'powershell',
        kind: 'powershell'
      }
    }
    return {
      executable: comspec,
      argsPrefix: ['/d', '/s', '/c'],
      label: 'cmd',
      kind: 'cmd'
    }
  }

  const shellEnv = env['SHELL'] || '/bin/bash'
  const lower = shellEnv.toLowerCase()
  const label = lower.includes('zsh') ? 'zsh' : lower.includes('bash') ? 'bash' : 'sh'
  return {
    executable: shellEnv,
    argsPrefix: ['-lc'],
    label,
    kind: 'posix'
  }
}

export function evaluateCommandRisk(rawCommand: string): CommandAssessment {
  const command = rawCommand.trim()
  if (!command) {
    return {
      command: '',
      risk: 'blocked',
      reasons: ['Command cannot be empty.'],
      requiresApproval: true
    }
  }

  const reasons: string[] = []
  let risk: CommandRiskLevel = 'safe'

  for (const rule of GUARD_RULES) {
    if (rule.pattern.test(command)) {
      reasons.push(rule.reason)
      if (rule.level === 'blocked') {
        risk = 'blocked'
      } else if (risk === 'safe') {
        risk = 'caution'
      }
    }
  }

  return {
    command,
    risk,
    reasons: Array.from(new Set(reasons)),
    requiresApproval: risk !== 'safe'
  }
}

interface ApprovalRecord {
  command: string
  cwd: string
  expiresAt: number
}

/**
 * Single-use approval token store bound to exact (command, cwd) pair.
 * Guarantees an approved command cannot be replayed or swapped for another command.
 */
export class ApprovalTokenStore {
  private readonly tokens = new Map<string, ApprovalRecord>()
  private readonly ttlMs: number

  constructor(ttlMs = 5 * 60 * 1000) {
    this.ttlMs = ttlMs
  }

  issue(command: string, cwd: string, now = Date.now()): string {
    this.prune(now)
    const token = `apr_${randomBytes(12).toString('hex')}`
    this.tokens.set(token, {
      command: command.trim(),
      cwd,
      expiresAt: now + this.ttlMs
    })
    return token
  }

  consume(token: string, command: string, cwd: string, now = Date.now()): boolean {
    this.prune(now)
    const record = this.tokens.get(token)
    if (!record) return false
    this.tokens.delete(token)
    if (record.expiresAt < now) return false
    return record.command === command.trim() && record.cwd === cwd
  }

  private prune(now: number): void {
    for (const [k, v] of this.tokens.entries()) {
      if (v.expiresAt < now) this.tokens.delete(k)
    }
  }
}

export function truncateCommandOutput(output: string, maxChars = 6000): {
  text: string
  truncated: boolean
  originalChars: number
} {
  const originalChars = output.length
  if (originalChars <= maxChars) {
    return { text: output, truncated: false, originalChars }
  }
  const headChars = Math.floor(maxChars * 0.6)
  const tailChars = maxChars - headChars
  const omitted = originalChars - headChars - tailChars
  return {
    text:
      output.slice(0, headChars) +
      `\n\n... [${omitted} chars truncated to protect free-tier token budget] ...\n\n` +
      output.slice(-tailChars),
    truncated: true,
    originalChars
  }
}
