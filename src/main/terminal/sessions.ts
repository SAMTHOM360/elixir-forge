import { TerminalSessionManager } from '@core/terminal-sessions'

export * from '@core/terminal-sessions'

const sharedManager = new TerminalSessionManager()

export function getSharedTerminalSessionManager(): TerminalSessionManager {
  return sharedManager
}

export function disposeAllTerminalSessions(): void {
  sharedManager.disposeAll()
}
