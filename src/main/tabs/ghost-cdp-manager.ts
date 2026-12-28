import { app, session } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import {
  chooseBestCdpTarget,
  detectAuthRedirectUrl,
  GhostStateRegistry,
  hasAuthenticatedCookies,
  sanitizeProfileId,
  serializeElectronCookiesForCdp,
  type CdpCookieParam,
  type GhostTargetStatus
} from '@core/ghost-cdp'
import {
  applyCleanChromeUserAgentOverride,
  applyCleanScreenMetrics,
  createCdpTarget,
  detectSystemChromeExecutable,
  evalInCdpTarget,
  findFreeLoopbackPort,
  getCdpCookies,
  listCdpTargets,
  navigateCdpTarget,
  resolveCleanChromeUserAgent,
  setCdpCookies
} from './cdp-bridge'

export interface GhostSyncTabInput {
  accountId: string
  adapterId: string
  label: string
  partition: string
  targetUrl: string
}

interface ManagedGhostProcess {
  port: number
  child: ChildProcess
  profileDir: string
}

async function sleep(ms: number): Promise<void> {
  await new Promise((r) => setTimeout(r, ms))
}

export class GhostCdpManager {
  private readonly processes = new Map<string, ManagedGhostProcess>()
  private readonly loginProcesses = new Map<string, ManagedGhostProcess>()
  private readonly inFlight = new Map<string, Promise<GhostTargetStatus>>()
  private readonly registry = new GhostStateRegistry()
  private readonly onStateChanged?: (statuses: GhostTargetStatus[]) => void

  constructor(onStateChanged?: (statuses: GhostTargetStatus[]) => void) {
    this.onStateChanged = onStateChanged
  }

  private getProfileDir(accountId: string): string {
    return path.join(
      app.getPath('userData'),
      'chrome-ghost-profiles',
      sanitizeProfileId(accountId)
    )
  }

  private emit(): void {
    this.onStateChanged?.(this.registry.list())
  }

  listStatuses(): GhostTargetStatus[] {
    return this.registry.list()
  }

  getStatus(accountId: string): GhostTargetStatus | undefined {
    return this.registry.get(accountId)
  }

  private async waitForCdpReady(port: number, timeoutMs = 12000): Promise<void> {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      try {
        await listCdpTargets(port)
        return
      } catch {
        await sleep(250)
      }
    }
    throw new Error(`Ghost Chrome CDP did not become ready on port ${port}.`)
  }

  private async stopChildAndWait(child: ChildProcess, timeoutMs = 2500): Promise<void> {
    if (child.exitCode !== null) return
    await new Promise<void>((resolve) => {
      let settled = false
      const done = () => {
        if (settled) return
        settled = true
        clearTimeout(forceTimer)
        clearTimeout(giveUpTimer)
        resolve()
      }
      child.once('exit', done)
      try {
        child.kill('SIGTERM')
      } catch {
        done()
        return
      }
      const forceTimer = setTimeout(() => {
        if (child.exitCode === null) {
          try {
            child.kill('SIGKILL')
          } catch {
            // Ignore.
          }
        }
      }, Math.min(1200, timeoutMs - 200))
      const giveUpTimer = setTimeout(done, timeoutMs)
    })
  }

  private async captureCookiesFromOpenLogin(proc: ManagedGhostProcess, targetUrl: string): Promise<CdpCookieParam[]> {
    if (proc.port <= 0 || proc.child.exitCode !== null) return []
    try {
      const targets = await listCdpTargets(proc.port)
      const target = chooseBestCdpTarget(targets, targetUrl)
      if (!target) return []
      return await getCdpCookies(target.webSocketDebuggerUrl, 4000)
    } catch {
      return []
    }
  }

  private async releaseProfileLock(accountId: string): Promise<void> {
    const loginProc = this.loginProcesses.get(accountId)
    if (loginProc) {
      this.loginProcesses.delete(accountId)
      await this.stopChildAndWait(loginProc.child)
    }
    const ghostProc = this.processes.get(accountId)
    if (ghostProc) {
      this.processes.delete(accountId)
      await this.stopChildAndWait(ghostProc.child)
    }
  }

  private async ensureProcess(input: GhostSyncTabInput): Promise<ManagedGhostProcess> {
    const openLogin = this.loginProcesses.get(input.accountId)
    if (openLogin && openLogin.child.exitCode === null) {
      this.loginProcesses.delete(input.accountId)
      await this.stopChildAndWait(openLogin.child)
    }

    const existing = this.processes.get(input.accountId)
    if (existing && existing.child.exitCode === null && !existing.child.killed) {
      const alive = await listCdpTargets(existing.port).then(
        () => true,
        () => false
      )
      if (alive) return existing
      this.killProcess(existing)
      this.processes.delete(input.accountId)
    }

    const executable = await detectSystemChromeExecutable()
    if (!executable) {
      throw new Error(
        'Google Chrome or Chromium is required for Ghost Playground mode. Install Chrome/Chromium or use Full View.'
      )
    }

    const profileDir = this.getProfileDir(input.accountId)
    await mkdir(profileDir, { recursive: true })
    const port = await findFreeLoopbackPort()
    const cleanUa = await resolveCleanChromeUserAgent(executable)

    const args = [
      '--headless=new',
      '--remote-debugging-address=127.0.0.1',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profileDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      '--disable-blink-features=AutomationControlled',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-webgl',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
      '--ozone-override-screen-size=1280,900',
      '--window-size=1280,900',
      ...(cleanUa ? [`--user-agent=${cleanUa}`] : []),
      'about:blank'
    ]

    const child = spawn(executable, args, {
      stdio: 'ignore',
      windowsHide: true
    })

    const proc: ManagedGhostProcess = { port, child, profileDir }
    this.processes.set(input.accountId, proc)

    child.once('exit', () => {
      const current = this.processes.get(input.accountId)
      if (current === proc) {
        this.processes.delete(input.accountId)
        const status = this.registry.get(input.accountId)
        if (status && status.state !== 'error') {
          this.registry.patch(input.accountId, {
            state: 'stopped',
            port: undefined,
            wsUrl: undefined
          })
          this.emit()
        }
      }
    })

    child.once('error', (err) => {
      const current = this.processes.get(input.accountId)
      if (current === proc) {
        this.processes.delete(input.accountId)
        this.registry.upsert({
          accountId: input.accountId,
          adapterId: input.adapterId,
          label: input.label,
          state: 'error',
          targetUrl: input.targetUrl,
          errorMessage: err.message
        })
        this.emit()
      }
    })

    await this.waitForCdpReady(port)
    return proc
  }

  private async runSync(
    input: GhostSyncTabInput,
    options?: { syncElectronCookies?: boolean }
  ): Promise<GhostTargetStatus> {
    this.registry.upsert({
      accountId: input.accountId,
      adapterId: input.adapterId,
      label: input.label,
      state: 'starting',
      targetUrl: input.targetUrl
    })
    this.emit()

    try {
      // If a Chrome Login window is currently open, capture its live session cookies before closing it.
      let handoffCookies: CdpCookieParam[] = []
      const openLogin = this.loginProcesses.get(input.accountId)
      if (openLogin && openLogin.child.exitCode === null) {
        handoffCookies = await this.captureCookiesFromOpenLogin(openLogin, input.targetUrl)
      }

      const proc = await this.ensureProcess(input)

      this.registry.patch(input.accountId, { state: 'syncing', port: proc.port, errorMessage: undefined })
      this.emit()

      let cookiesToPush: CdpCookieParam[] = handoffCookies
      if (cookiesToPush.length === 0 && options?.syncElectronCookies !== false) {
        const rawCookies = await session.fromPartition(input.partition).cookies.get({})
        // Never let anonymous Electron pre-login cookies (NID / __Host-GAPS) clobber a real Chrome profile.
        if (hasAuthenticatedCookies(rawCookies)) {
          cookiesToPush = serializeElectronCookiesForCdp(rawCookies, {
            targetUrl: input.targetUrl
          })
        }
      }

      const targets = await listCdpTargets(proc.port)
      let target = chooseBestCdpTarget(targets, input.targetUrl)
      if (!target) {
        target = await createCdpTarget(proc.port, 'about:blank')
      }

      await applyCleanChromeUserAgentOverride(target.webSocketDebuggerUrl)
      await applyCleanScreenMetrics(target.webSocketDebuggerUrl, 1280, 900)

      if (cookiesToPush.length > 0) {
        await setCdpCookies(target.webSocketDebuggerUrl, cookiesToPush)
      }

      await navigateCdpTarget(target.webSocketDebuggerUrl, input.targetUrl)

      // Give the target page time to finish passive SSO redirects and SPA input hydration.
      let finalUrl = input.targetUrl
      for (let attempt = 0; attempt < 20; attempt += 1) {
        await sleep(500)
        try {
          const probe = await evalInCdpTarget<{
            href: string
            readyState: string
            hasInput: boolean
          }>(
            target.webSocketDebuggerUrl,
            `({ href: location.href, readyState: document.readyState, hasInput: Boolean(document.querySelector('textarea, [role="textbox"], [contenteditable]:not([contenteditable="false"])')) })`,
            3000
          )
          if (probe?.href && probe.href !== 'about:blank') {
            finalUrl = probe.href
            const isAuthHop = detectAuthRedirectUrl(probe.href, input.targetUrl)
            if (!isAuthHop && probe.readyState === 'complete' && probe.hasInput) {
              break
            }
            if (isAuthHop && probe.readyState === 'complete' && attempt >= 6) {
              break
            }
          }
        } catch {
          // Target may still be transitioning during navigation.
        }
      }

      const needsLogin = detectAuthRedirectUrl(finalUrl, input.targetUrl)
      const updated = this.registry.upsert({
        accountId: input.accountId,
        adapterId: input.adapterId,
        label: input.label,
        state: needsLogin ? 'needs-login' : 'ready',
        port: proc.port,
        wsUrl: target.webSocketDebuggerUrl,
        targetUrl: finalUrl,
        lastSyncedAt: new Date().toISOString(),
        syncedCookieCount: cookiesToPush.length,
        errorMessage: needsLogin
          ? 'Sign-in required. Click Chrome Login, wait until AI Studio opens, then click Resume Ghost.'
          : undefined
      })
      this.emit()
      return updated
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to start Ghost Headless Chrome.'
      const failed = this.registry.upsert({
        accountId: input.accountId,
        adapterId: input.adapterId,
        label: input.label,
        state: 'error',
        targetUrl: input.targetUrl,
        errorMessage: message
      })
      this.emit()
      return failed
    }
  }

  /**
   * Opens a visible system Chrome window on this account's isolated Ghost profile
   * so Google Sign-In/BotGuard pass natively, then auto-resumes --headless=new when closed.
   */
  async launchLoginWindow(input: GhostSyncTabInput): Promise<GhostTargetStatus> {
    const activeLogin = this.loginProcesses.get(input.accountId)
    if (activeLogin && activeLogin.child.exitCode === null) {
      const current = this.registry.get(input.accountId)
      if (current) return current
    }

    const executable = await detectSystemChromeExecutable()
    if (!executable) {
      const failed = this.registry.upsert({
        accountId: input.accountId,
        adapterId: input.adapterId,
        label: input.label,
        state: 'error',
        targetUrl: input.targetUrl,
        errorMessage:
          'Google Chrome or Chromium was not found on this machine. Install Chrome/Chromium to sign in.'
      })
      this.emit()
      return failed
    }

    await this.releaseProfileLock(input.accountId)
    const profileDir = this.getProfileDir(input.accountId)
    await mkdir(profileDir, { recursive: true })
    const loginPort = await findFreeLoopbackPort()

    const child = spawn(
      executable,
      [
        '--remote-debugging-address=127.0.0.1',
        `--remote-debugging-port=${loginPort}`,
        `--user-data-dir=${profileDir}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--new-window',
        input.targetUrl
      ],
      {
        stdio: 'ignore'
      }
    )
    const proc: ManagedGhostProcess = { port: loginPort, child, profileDir }
    this.loginProcesses.set(input.accountId, proc)

    const status = this.registry.upsert({
      accountId: input.accountId,
      adapterId: input.adapterId,
      label: input.label,
      state: 'logging-in',
      port: loginPort,
      targetUrl: input.targetUrl,
      errorMessage:
        'Sign in inside the Chrome window until AI Studio opens, then click Resume Ghost (or close Chrome).'
    })
    this.emit()

    child.once('exit', () => {
      const current = this.loginProcesses.get(input.accountId)
      if (current !== proc) return
      this.loginProcesses.delete(input.accountId)
      void this.syncTab(input, { syncElectronCookies: false }).catch(() => {})
    })

    child.once('error', (err) => {
      const current = this.loginProcesses.get(input.accountId)
      if (current !== proc) return
      this.loginProcesses.delete(input.accountId)
      this.registry.upsert({
        accountId: input.accountId,
        adapterId: input.adapterId,
        label: input.label,
        state: 'error',
        targetUrl: input.targetUrl,
        errorMessage: err.message
      })
      this.emit()
    })

    return status
  }

  /** Forces a fresh CDP sync/boot and navigates the ghost target. */
  async syncTab(
    input: GhostSyncTabInput,
    options?: { syncElectronCookies?: boolean }
  ): Promise<GhostTargetStatus> {
    const existingFlight = this.inFlight.get(input.accountId)
    if (existingFlight) return existingFlight
    const task = this.runSync(input, options).finally(() => {
      this.inFlight.delete(input.accountId)
    })
    this.inFlight.set(input.accountId, task)
    return task
  }

  /** Returns a ready Ghost CDP target for a Playground tab, spawning and syncing if needed. */
  async ensureReadyForTab(input: GhostSyncTabInput): Promise<GhostTargetStatus> {
    const current = this.registry.get(input.accountId)
    const activeLogin = this.loginProcesses.get(input.accountId)
    if (current?.state === 'logging-in' && activeLogin && activeLogin.child.exitCode === null) {
      return current
    }
    const proc = this.processes.get(input.accountId)
    if (
      current &&
      current.state === 'ready' &&
      current.wsUrl &&
      proc &&
      proc.child.exitCode === null
    ) {
      const alive = await listCdpTargets(proc.port).then(
        (list) => list.some((t) => t.webSocketDebuggerUrl === current.wsUrl),
        () => false
      )
      if (alive) {
        // Quickly verify the ghost page has not drifted to a sign-in challenge.
        const href = await evalInCdpTarget<string>(current.wsUrl, 'location.href', 2500).catch(
          () => current.targetUrl ?? ''
        )
        if (href && detectAuthRedirectUrl(href, input.targetUrl)) {
          const updated = this.registry.patch(input.accountId, {
            state: 'needs-login',
            targetUrl: href,
            errorMessage: 'Session expired. Click Chrome Login to sign in natively, then close Chrome.'
          })
          this.emit()
          return updated ?? current
        }
        return current
      }
    }
    return this.syncTab(input)
  }

  private killProcess(proc: ManagedGhostProcess): void {
    if (proc.child.exitCode !== null) return
    try {
      proc.child.kill('SIGTERM')
    } catch {
      // Ignore already exited process.
    }
    const ref = proc.child
    setTimeout(() => {
      if (ref.exitCode === null) {
        try {
          ref.kill('SIGKILL')
        } catch {
          // Ignore.
        }
      }
    }, 1500).unref()
  }

  stopAccount(accountId: string): void {
    const loginProc = this.loginProcesses.get(accountId)
    if (loginProc) {
      this.loginProcesses.delete(accountId)
      this.killProcess(loginProc)
    }
    const proc = this.processes.get(accountId)
    if (proc) {
      this.killProcess(proc)
      this.processes.delete(accountId)
    }
    if (this.registry.patch(accountId, { state: 'stopped', port: undefined, wsUrl: undefined })) {
      this.emit()
    }
  }

  disposeAll(): void {
    for (const loginProc of this.loginProcesses.values()) {
      this.killProcess(loginProc)
    }
    this.loginProcesses.clear()
    for (const proc of this.processes.values()) {
      this.killProcess(proc)
    }
    this.processes.clear()
    this.registry.clear()
  }
}
