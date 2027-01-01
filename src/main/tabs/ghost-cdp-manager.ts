import { app, session } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir, rm } from 'node:fs/promises'
import path from 'node:path'
import {
  buildScrapeAiStudioLiveControlsScript,
  type ScrapedAiStudioLiveControls
} from '@core/dom-scripts'
import { buildProfileGhostDirName, resolveGhostProfileKey } from '@core/account-profiles'
import {
  chooseBestCdpTarget,
  detectAuthRedirectUrl,
  GhostStateRegistry,
  hasAuthenticatedCookies,
  isLoginCompleteOnTarget,
  isPlaygroundAdapter,
  serializeElectronCookiesForCdp,
  type CdpCookieParam,
  type GhostLiveControlsSnapshot,
  type GhostTargetStatus
} from '@core/ghost-cdp'
import {
  AiStudioNetworkObserver,
  type ObservedAiStudioSnapshot
} from './aistudio-network-observer'
import {
  activateCdpTarget,
  applyCleanChromeUserAgentOverride,
  applyCleanScreenMetrics,
  applyTextOnlyAnimationKiller,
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
  profileId?: string
  adapterId: string
  label: string
  partition: string
  targetUrl: string
}

interface ManagedGhostProcess {
  port: number
  child: ChildProcess
  profileDir: string
  targetId?: string
  parkTargetId?: string
  parked?: boolean
}

/** Hard idle safety net: terminate background Ghost Chrome after 5 min idle (0% CPU / 0 MB RAM). */
const GHOST_IDLE_TIMEOUT_MS = 5 * 60 * 1000

/** Lightweight CDP heartbeat interval while long operations (e.g. 10–15 min runs) are active so Chrome never discards the parked tab. */
const GHOST_KEEP_ALIVE_INTERVAL_MS = 45 * 1000

/** Grace delay after interactive DOM ops so Angular dispatches BotGuard RPCs while visible before parking. */
const GHOST_PARK_DELAY_MS = 600

/** Poll interval while official Chrome login window is open to detect login completion. */
const LOGIN_POLL_INTERVAL_MS = 1800

async function sleep(ms: number): Promise<void> {
  await new Promise((r) => setTimeout(r, ms))
}

export class GhostCdpManager {
  private readonly processes = new Map<string, ManagedGhostProcess>()
  private readonly loginProcesses = new Map<string, ManagedGhostProcess>()
  private readonly accountProfileKey = new Map<string, string>()
  private readonly observers = new Map<string, AiStudioNetworkObserver>()
  private readonly inFlight = new Map<string, Promise<GhostTargetStatus>>()
  private readonly activeOps = new Map<string, number>()
  private readonly interactiveOps = new Map<string, number>()
  private readonly idleTimers = new Map<string, NodeJS.Timeout>()
  private readonly parkTimers = new Map<string, NodeJS.Timeout>()
  private readonly keepAliveTimers = new Map<string, NodeJS.Timeout>()
  private readonly loginPollTimers = new Map<string, NodeJS.Timeout>()
  private readonly registry = new GhostStateRegistry()
  private readonly onStateChanged?: (statuses: GhostTargetStatus[]) => void
  private onCookiesCaptured?: (
    input: GhostSyncTabInput,
    cookies: CdpCookieParam[],
    authenticated: boolean
  ) => Promise<void> | void

  constructor(onStateChanged?: (statuses: GhostTargetStatus[]) => void) {
    this.onStateChanged = onStateChanged
  }

  setOnCookiesCaptured(
    listener: (
      input: GhostSyncTabInput,
      cookies: CdpCookieParam[],
      authenticated: boolean
    ) => Promise<void> | void
  ): void {
    this.onCookiesCaptured = listener
  }

  private getProcessKey(accountId: string, profileId?: string): string {
    if (profileId && profileId.trim().length > 0) {
      const key = resolveGhostProfileKey({ accountId, profileId })
      this.accountProfileKey.set(accountId, key)
      return key
    }
    const existing = this.accountProfileKey.get(accountId)
    if (existing) return existing
    const key = resolveGhostProfileKey({ accountId })
    this.accountProfileKey.set(accountId, key)
    return key
  }

  private getProfileDir(accountId: string, profileId?: string): string {
    return path.join(
      app.getPath('userData'),
      'chrome-ghost-profiles',
      this.getProcessKey(accountId, profileId)
    )
  }

  private isSharedProfileStillInUse(processKey: string, excludeAccountId: string): boolean {
    for (const [accId, key] of this.accountProfileKey.entries()) {
      if (accId === excludeAccountId || key !== processKey) continue
      const status = this.registry.get(accId)
      if (status && status.state !== 'stopped' && status.state !== 'error') {
        return true
      }
    }
    return false
  }

  private startNetworkObserverIfSupported(accountId: string, adapterId: string, wsUrl: string): void {
    if (adapterId.toLowerCase() !== 'ai-studio') return
    let observer = this.observers.get(accountId)
    if (!observer) {
      observer = new AiStudioNetworkObserver({
        onGenerationStart: () => this.beginOperation(accountId),
        onGenerationEnd: () => this.endOperation(accountId)
      })
      this.observers.set(accountId, observer)
    }
    observer.start(wsUrl)
  }

  private stopNetworkObserver(accountId: string): void {
    const observer = this.observers.get(accountId)
    if (observer) {
      this.observers.delete(accountId)
      observer.stop()
    }
  }

  /** Returns the latest observed AI Studio GenerateContent/UpdatePrompt network state for a Ghost tab. */
  getNetworkSnapshot(accountId: string): ObservedAiStudioSnapshot | null {
    const observer = this.observers.get(accountId)
    return observer ? observer.getSnapshot() : null
  }

  /** Merges refreshed live control metadata (model, thinking level/options, temperature presence) into status. */
  patchLiveControls(accountId: string, snapshot: Partial<GhostLiveControlsSnapshot>): void {
    const current = this.registry.get(accountId)
    if (!current) return
    const merged: GhostLiveControlsSnapshot = {
      ...(current.liveControls ?? {}),
      ...snapshot,
      updatedAt: new Date().toISOString()
    }
    this.registry.patch(accountId, { liveControls: merged })
    this.emit()
  }

  private emit(): void {
    this.onStateChanged?.(this.registry.list())
  }

  private clearIdleTimer(accountId: string): void {
    const timer = this.idleTimers.get(accountId)
    if (timer) {
      clearTimeout(timer)
      this.idleTimers.delete(accountId)
    }
  }

  private clearParkTimer(accountId: string): void {
    const timer = this.parkTimers.get(accountId)
    if (timer) {
      clearTimeout(timer)
      this.parkTimers.delete(accountId)
    }
  }

  private clearKeepAliveTimer(accountId: string): void {
    const timer = this.keepAliveTimers.get(accountId)
    if (timer) {
      clearInterval(timer)
      this.keepAliveTimers.delete(accountId)
    }
  }

  private clearLoginPollTimer(pKey: string): void {
    const timer = this.loginPollTimers.get(pKey)
    if (timer) {
      clearInterval(timer)
      this.loginPollTimers.delete(pKey)
    }
  }

  /** Keeps a parked Ghost tab alive with a zero-render CDP ping during long-running operations. */
  private ensureKeepAliveTimer(accountId: string): void {
    if (this.keepAliveTimers.has(accountId)) return
    const pKey = this.getProcessKey(accountId)
    if (this.loginProcesses.has(pKey)) return
    const timer = setInterval(() => {
      const key = this.getProcessKey(accountId)
      if ((this.activeOps.get(accountId) ?? 0) <= 0 || this.loginProcesses.has(key)) {
        this.clearKeepAliveTimer(accountId)
        return
      }
      const proc = this.processes.get(key)
      const wsUrl = this.registry.get(accountId)?.wsUrl
      if (!proc || proc.child.exitCode !== null || !wsUrl) {
        this.clearKeepAliveTimer(accountId)
        return
      }
      void evalInCdpTarget(wsUrl, '1', 2000).catch(() => {})
    }, GHOST_KEEP_ALIVE_INTERVAL_MS)
    timer.unref()
    this.keepAliveTimers.set(accountId, timer)
  }

  private async ensureParkTarget(
    proc: ManagedGhostProcess,
    activeTargetId: string
  ): Promise<string | undefined> {
    if (proc.parkTargetId && proc.parkTargetId !== activeTargetId) {
      const targets = await listCdpTargets(proc.port).catch(() => [])
      if (targets.some((t) => t.id === proc.parkTargetId)) {
        return proc.parkTargetId
      }
    }
    try {
      const blank = await createCdpTarget(proc.port, 'about:blank')
      if (blank.id && blank.id !== activeTargetId) {
        proc.parkTargetId = blank.id
        return blank.id
      }
    } catch {
      // Ignore parking target creation failures; main tab continues normally.
    }
    return undefined
  }

  /**
   * Parks the active Ghost SPA tab behind a static `about:blank` tab so Chromium
   * drops the SPA to `visibilityState = "hidden"` (halting rAF/compositor commits)
   * without freezing Zone.js or in-flight HTTP/2 streaming RPCs.
   */
  async parkAccount(accountId: string): Promise<boolean> {
    this.clearParkTimer(accountId)
    const pKey = this.getProcessKey(accountId)
    if (this.loginProcesses.has(pKey)) return false
    if ((this.interactiveOps.get(accountId) ?? 0) > 0) return false
    const proc = this.processes.get(pKey)
    if (!proc || proc.child.exitCode !== null || !proc.targetId) return false

    const wsUrl = this.registry.get(accountId)?.wsUrl
    if (wsUrl) {
      await evalInCdpTarget(
        wsUrl,
        '(() => { try { document.activeElement && document.activeElement.blur && document.activeElement.blur(); } catch {} return true; })()',
        1500
      ).catch(() => {})
    }

    const parkId = await this.ensureParkTarget(proc, proc.targetId)
    if (!parkId) return false
    const ok = await activateCdpTarget(proc.port, parkId, wsUrl)
    if (ok) {
      proc.parked = true
    }
    return ok
  }

  /** Brings the Ghost SPA tab back to foreground right before interactive DOM input/clicks. */
  async unparkAccount(accountId: string): Promise<boolean> {
    this.clearParkTimer(accountId)
    const proc = this.processes.get(this.getProcessKey(accountId))
    if (!proc || proc.child.exitCode !== null || !proc.targetId) return false
    if (!proc.parked) return true
    const wsUrl = this.registry.get(accountId)?.wsUrl
    const ok = await activateCdpTarget(proc.port, proc.targetId, wsUrl)
    if (ok) {
      proc.parked = false
    }
    return ok
  }

  /** Schedules background parking after a short grace window so outgoing RPCs fire while visible. */
  schedulePark(accountId: string, delayMs = GHOST_PARK_DELAY_MS): void {
    this.clearParkTimer(accountId)
    const pKey = this.getProcessKey(accountId)
    if (this.loginProcesses.has(pKey)) return
    if ((this.interactiveOps.get(accountId) ?? 0) > 0) return
    const proc = this.processes.get(pKey)
    if (!proc || proc.child.exitCode !== null || !proc.targetId) return
    const timer = setTimeout(() => {
      this.parkTimers.delete(accountId)
      void this.parkAccount(accountId).catch(() => {})
    }, delayMs)
    timer.unref()
    this.parkTimers.set(accountId, timer)
  }

  /** Marks the start of an interactive DOM operation (typing/clicking) that needs the tab visible. */
  beginInteractiveOperation(accountId: string): void {
    this.clearParkTimer(accountId)
    this.interactiveOps.set(accountId, (this.interactiveOps.get(accountId) ?? 0) + 1)
  }

  /** Ends an interactive DOM operation and schedules tab parking even if network streaming continues. */
  endInteractiveOperation(accountId: string): void {
    const next = Math.max(0, (this.interactiveOps.get(accountId) ?? 0) - 1)
    if (next === 0) {
      this.interactiveOps.delete(accountId)
      this.schedulePark(accountId)
    } else {
      this.interactiveOps.set(accountId, next)
    }
  }

  private scheduleIdleStop(accountId: string): void {
    this.clearIdleTimer(accountId)
    if ((this.activeOps.get(accountId) ?? 0) > 0) return
    const pKey = this.getProcessKey(accountId)
    if (!this.processes.has(pKey) || this.loginProcesses.has(pKey)) {
      if (this.registry.patch(accountId, { idleStopAt: undefined, idleTimerPaused: false })) {
        this.emit()
      }
      return
    }
    const idleStopAt = Date.now() + GHOST_IDLE_TIMEOUT_MS
    const timer = setTimeout(() => {
      this.idleTimers.delete(accountId)
      if ((this.activeOps.get(accountId) ?? 0) > 0) return
      if (this.loginProcesses.has(this.getProcessKey(accountId))) return
      this.stopAccount(accountId)
    }, GHOST_IDLE_TIMEOUT_MS)
    timer.unref()
    this.idleTimers.set(accountId, timer)
    if (this.registry.patch(accountId, { idleStopAt, idleTimerPaused: false })) {
      this.emit()
    }
  }

  /** Marks the start of a prompt/reply/capture operation so idle auto-stop pauses cleanly. */
  beginOperation(accountId: string): void {
    this.clearIdleTimer(accountId)
    this.activeOps.set(accountId, (this.activeOps.get(accountId) ?? 0) + 1)
    this.ensureKeepAliveTimer(accountId)
    const current = this.registry.get(accountId)
    if (current && (!current.idleTimerPaused || current.idleStopAt !== undefined)) {
      this.registry.patch(accountId, { idleStopAt: undefined, idleTimerPaused: true })
      this.emit()
    }
  }

  /** Ends an operation and resets the idle auto-stop countdown without freezing live SSE streams. */
  endOperation(accountId: string): void {
    const next = Math.max(0, (this.activeOps.get(accountId) ?? 0) - 1)
    if (next === 0) {
      this.activeOps.delete(accountId)
      this.clearKeepAliveTimer(accountId)
      this.scheduleIdleStop(accountId)
    } else {
      this.activeOps.set(accountId, next)
    }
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

  private async captureCookiesFromOpenLogin(
    proc: ManagedGhostProcess,
    targetUrl: string
  ): Promise<CdpCookieParam[]> {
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
    this.stopNetworkObserver(accountId)
    const pKey = this.getProcessKey(accountId)
    this.clearLoginPollTimer(pKey)
    const loginProc = this.loginProcesses.get(pKey)
    if (loginProc) {
      this.loginProcesses.delete(pKey)
      await this.stopChildAndWait(loginProc.child)
    }
    const ghostProc = this.processes.get(pKey)
    if (ghostProc) {
      this.processes.delete(pKey)
      await this.stopChildAndWait(ghostProc.child)
    }
  }

  private async ensureProcess(input: GhostSyncTabInput): Promise<ManagedGhostProcess> {
    const pKey = this.getProcessKey(input.accountId, input.profileId)
    const openLogin = this.loginProcesses.get(pKey)
    if (openLogin && openLogin.child.exitCode === null) {
      this.loginProcesses.delete(pKey)
      await this.stopChildAndWait(openLogin.child)
    }

    const existing = this.processes.get(pKey)
    if (existing && existing.child.exitCode === null && !existing.child.killed) {
      const alive = await listCdpTargets(existing.port).then(
        () => true,
        () => false
      )
      if (alive) return existing
      this.killProcess(existing)
      this.processes.delete(pKey)
    }

    const executable = await detectSystemChromeExecutable()
    if (!executable) {
      throw new Error(
        'Google Chrome or Chromium is required for Ghost Playground mode. Install Chrome/Chromium or use Official CDP.'
      )
    }

    const profileDir = this.getProfileDir(input.accountId, input.profileId)
    await mkdir(profileDir, { recursive: true })
    const port = await findFreeLoopbackPort()
    const cleanUa = await resolveCleanChromeUserAgent(executable)

    // Strictly NO SwiftShader/GPU flags and NO anti-throttling flags.
    // Animations are killed in-page via CSS + prefers-reduced-motion; tabs stay active (never frozen).
    const args = [
      '--headless=new',
      '--remote-debugging-address=127.0.0.1',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profileDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-blink-features=AutomationControlled',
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
    this.processes.set(pKey, proc)

    child.once('exit', () => {
      const current = this.processes.get(pKey)
      if (current !== proc) return
      this.processes.delete(pKey)
      let changed = false
      for (const [accId, key] of this.accountProfileKey.entries()) {
        if (key !== pKey) continue
        this.clearIdleTimer(accId)
        this.clearParkTimer(accId)
        this.clearKeepAliveTimer(accId)
        this.interactiveOps.delete(accId)
        const status = this.registry.get(accId)
        if (status && status.state !== 'error') {
          this.registry.patch(accId, {
            state: 'stopped',
            port: undefined,
            wsUrl: undefined,
            idleStopAt: undefined,
            idleTimerPaused: false
          })
          changed = true
        }
      }
      if (changed) this.emit()
    })

    child.once('error', (err) => {
      const current = this.processes.get(pKey)
      if (current !== proc) return
      this.processes.delete(pKey)
      for (const [accId, key] of this.accountProfileKey.entries()) {
        if (key !== pKey) continue
        this.clearIdleTimer(accId)
        this.clearParkTimer(accId)
        this.clearKeepAliveTimer(accId)
        this.interactiveOps.delete(accId)
        const status = this.registry.get(accId)
        if (status) {
          this.registry.upsert({
            accountId: accId,
            profileId: status.profileId,
            adapterId: status.adapterId,
            label: status.label,
            state: 'error',
            targetUrl: status.targetUrl,
            idleStopAt: undefined,
            idleTimerPaused: false,
            errorMessage: err.message
          })
        }
      }
      this.emit()
    })

    await this.waitForCdpReady(port)
    return proc
  }

  private async runSync(
    input: GhostSyncTabInput,
    options?: { syncElectronCookies?: boolean }
  ): Promise<GhostTargetStatus> {
    const pKey = this.getProcessKey(input.accountId, input.profileId)
    this.registry.upsert({
      accountId: input.accountId,
      profileId: input.profileId,
      adapterId: input.adapterId,
      label: input.label,
      state: 'starting',
      targetUrl: input.targetUrl
    })
    this.emit()

    try {
      // If an official visible Chrome Debug/Login window is open, capture its live session cookies before closing.
      let handoffCookies: CdpCookieParam[] = []
      const openLogin = this.loginProcesses.get(pKey)
      if (openLogin && openLogin.child.exitCode === null) {
        handoffCookies = await this.captureCookiesFromOpenLogin(openLogin, input.targetUrl)
      }

      const proc = await this.ensureProcess(input)

      this.registry.patch(input.accountId, {
        state: 'syncing',
        port: proc.port,
        errorMessage: undefined
      })
      this.emit()

      let cookiesToPush: CdpCookieParam[] = handoffCookies
      // Strict CDP -> Electron trust direction: never overwrite a Chrome profile with Electron
      // cookies unless explicitly requested by the caller (syncElectronCookies: true).
      if (cookiesToPush.length === 0 && options?.syncElectronCookies === true) {
        const rawCookies = await session.fromPartition(input.partition).cookies.get({})
        if (hasAuthenticatedCookies(rawCookies)) {
          cookiesToPush = serializeElectronCookiesForCdp(rawCookies, {
            targetUrl: input.targetUrl
          })
        }
      }

      const targets = await listCdpTargets(proc.port)
      const excludeIds = proc.parkTargetId ? new Set([proc.parkTargetId]) : undefined
      let target = chooseBestCdpTarget(targets, input.targetUrl, excludeIds)
      if (!target) {
        target = await createCdpTarget(proc.port, 'about:blank')
      }
      proc.targetId = target.id
      proc.parked = false

      // Apply clean desktop UA, screen metrics, and permanent text-only CSS killer.
      await applyCleanChromeUserAgentOverride(target.webSocketDebuggerUrl)
      await applyCleanScreenMetrics(target.webSocketDebuggerUrl, 1280, 900)
      await applyTextOnlyAnimationKiller(target.webSocketDebuggerUrl)

      if (cookiesToPush.length > 0) {
        await setCdpCookies(target.webSocketDebuggerUrl, cookiesToPush)
      }
      if (handoffCookies.length > 0 && this.onCookiesCaptured) {
        await Promise.resolve(
          this.onCookiesCaptured(input, handoffCookies, hasAuthenticatedCookies(handoffCookies))
        ).catch(() => {})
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

      // Re-apply style defensively in case the SPA replaced <head> during hydration.
      await applyTextOnlyAnimationKiller(target.webSocketDebuggerUrl)

      const needsLogin = detectAuthRedirectUrl(finalUrl, input.targetUrl)
      let liveControls: GhostLiveControlsSnapshot | undefined
      if (needsLogin) {
        this.stopNetworkObserver(input.accountId)
      } else {
        // Jump live authenticated cookies from Ghost CDP back into the shared Electron partition.
        const liveCdpCookies = await getCdpCookies(target.webSocketDebuggerUrl, 4000).catch(
          () => [] as CdpCookieParam[]
        )
        if (liveCdpCookies.length > 0 && this.onCookiesCaptured) {
          await Promise.resolve(
            this.onCookiesCaptured(input, liveCdpCookies, true)
          ).catch(() => {})
        }
        this.startNetworkObserverIfSupported(input.accountId, input.adapterId, target.webSocketDebuggerUrl)
        if (input.adapterId.toLowerCase() === 'ai-studio') {
          const scraped = await evalInCdpTarget<ScrapedAiStudioLiveControls>(
            target.webSocketDebuggerUrl,
            buildScrapeAiStudioLiveControlsScript({ includeModels: true }),
            8000
          ).catch(() => null)
          if (scraped) {
            liveControls = {
              ...scraped,
              updatedAt: new Date().toISOString()
            }
          }
        }
      }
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
        liveControls,
        errorMessage: needsLogin
          ? 'Sign-in required. Click Chrome Login / Debug, wait until AI Studio opens, then click Resume Ghost.'
          : undefined
      })
      if (!needsLogin && (this.interactiveOps.get(input.accountId) ?? 0) === 0) {
        await this.parkAccount(input.accountId)
      }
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
   * Opens pure official visible Google Chrome (NO --headless=new, NO animation killer)
   * on this account's isolated profile for native login, media inspection, or R&D debugging.
   * Closing Chrome (or clicking Resume Ghost) hands live cookies back to silent Ghost mode.
   */
  async launchLoginWindow(input: GhostSyncTabInput): Promise<GhostTargetStatus> {
    const pKey = this.getProcessKey(input.accountId, input.profileId)
    const activeLogin = this.loginProcesses.get(pKey)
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

    this.clearIdleTimer(input.accountId)
    this.clearParkTimer(input.accountId)
    this.clearKeepAliveTimer(input.accountId)
    this.interactiveOps.delete(input.accountId)
    await this.releaseProfileLock(input.accountId)
    const profileDir = this.getProfileDir(input.accountId, input.profileId)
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
    this.loginProcesses.set(pKey, proc)

    const status = this.registry.upsert({
      accountId: input.accountId,
      profileId: input.profileId,
      adapterId: input.adapterId,
      label: input.label,
      state: 'logging-in',
      port: loginPort,
      targetUrl: input.targetUrl,
      errorMessage:
        'Official Chrome is open (native GPU/VSync). Sign in or debug, then click Resume Ghost (or close Chrome).'
    })
    this.emit()

    let pollBusy = false
    let finishing = false
    let sawAuthConfirm = 0
    const pollTimer = setInterval(() => {
      if (pollBusy || finishing) return
      if (this.loginProcesses.get(pKey) !== proc || proc.child.exitCode !== null) {
        this.clearLoginPollTimer(pKey)
        return
      }
      pollBusy = true
      void (async () => {
        try {
          const targets = await listCdpTargets(loginPort)
          const target = chooseBestCdpTarget(targets, input.targetUrl)
          if (!target) return
          const probe = await evalInCdpTarget<{ href: string; hasInput: boolean }>(
            target.webSocketDebuggerUrl,
            `({ href: location.href, hasInput: Boolean(document.querySelector('textarea, [role="textbox"], [contenteditable]:not([contenteditable="false"])')) })`,
            2500
          ).catch(() => null)
          const href = probe?.href || target.url
          const cookies = await getCdpCookies(target.webSocketDebuggerUrl, 3000).catch(
            () => [] as CdpCookieParam[]
          )
          const complete = isLoginCompleteOnTarget({
            currentUrl: href,
            targetUrl: input.targetUrl,
            cookies,
            hasInput: Boolean(probe?.hasInput)
          })
          if (!complete) {
            sawAuthConfirm = 0
            return
          }
          sawAuthConfirm += 1
          // Wait for one confirm tick so SSO redirect hops and final session cookies settle.
          if (sawAuthConfirm < 2) return

          finishing = true
          this.clearLoginPollTimer(pKey)
          await sleep(600)
          const finalCookies = await getCdpCookies(target.webSocketDebuggerUrl, 4000).catch(
            () => cookies
          )

          if (this.loginProcesses.get(pKey) === proc) {
            this.loginProcesses.delete(pKey)
          }
          await this.stopChildAndWait(proc.child)

          if (finalCookies.length > 0 && this.onCookiesCaptured) {
            await Promise.resolve(this.onCookiesCaptured(input, finalCookies, true)).catch(() => {})
          }

          if (isPlaygroundAdapter(input.adapterId)) {
            void this.syncTab(input, { syncElectronCookies: false }).catch(() => {})
          } else {
            this.registry.patch(input.accountId, {
              state: 'stopped',
              port: undefined,
              wsUrl: undefined,
              lastSyncedAt: new Date().toISOString(),
              syncedCookieCount: finalCookies.length,
              errorMessage: undefined
            })
            this.emit()
          }
        } catch {
          // Ignore transient CDP polling errors while Chrome is booting or navigating.
        } finally {
          pollBusy = false
        }
      })()
    }, LOGIN_POLL_INTERVAL_MS)
    pollTimer.unref()
    this.clearLoginPollTimer(pKey)
    this.loginPollTimers.set(pKey, pollTimer)

    child.once('exit', () => {
      this.clearLoginPollTimer(pKey)
      const current = this.loginProcesses.get(pKey)
      if (current !== proc) return
      this.loginProcesses.delete(pKey)
      if (isPlaygroundAdapter(input.adapterId)) {
        void this.syncTab(input, { syncElectronCookies: false }).catch(() => {})
      } else {
        this.registry.patch(input.accountId, {
          state: 'stopped',
          port: undefined,
          wsUrl: undefined,
          errorMessage: undefined
        })
        this.emit()
      }
    })

    child.once('error', (err) => {
      this.clearLoginPollTimer(pKey)
      const current = this.loginProcesses.get(pKey)
      if (current !== proc) return
      this.loginProcesses.delete(pKey)
      this.registry.upsert({
        accountId: input.accountId,
        profileId: input.profileId,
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

  /** Forces a fresh Ghost CDP sync/boot and navigates to the target URL. */
  async syncTab(
    input: GhostSyncTabInput,
    options?: { syncElectronCookies?: boolean }
  ): Promise<GhostTargetStatus> {
    const existingFlight = this.inFlight.get(input.accountId)
    if (existingFlight) return existingFlight
    this.beginOperation(input.accountId)
    const task = (async () => {
      try {
        const result = await this.runSync(input, options)
        this.endOperation(input.accountId)
        return this.registry.get(input.accountId) ?? result
      } catch (err) {
        this.endOperation(input.accountId)
        throw err
      } finally {
        this.inFlight.delete(input.accountId)
      }
    })()
    this.inFlight.set(input.accountId, task)
    return task
  }

  /** Returns a ready Ghost CDP target for a Playground tab, spawning/reconnecting if needed. */
  async ensureReadyForTab(input: GhostSyncTabInput): Promise<GhostTargetStatus> {
    const pKey = this.getProcessKey(input.accountId, input.profileId)
    const current = this.registry.get(input.accountId)
    const activeLogin = this.loginProcesses.get(pKey)
    if (current?.state === 'logging-in' && activeLogin && activeLogin.child.exitCode === null) {
      return current
    }
    const proc = this.processes.get(pKey)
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
        // Verify the page responds and has not drifted to a sign-in challenge.
        const probe = await evalInCdpTarget<string>(current.wsUrl, 'location.href', 2500).catch(
          () => null
        )
        if (probe !== null) {
          if (probe && detectAuthRedirectUrl(probe, input.targetUrl)) {
            const updated = this.registry.patch(input.accountId, {
              state: 'needs-login',
              targetUrl: probe,
              errorMessage:
                'Session expired. Click Chrome Login / Debug to sign in natively, then click Resume Ghost.'
            })
            this.emit()
            return updated ?? current
          }
          this.startNetworkObserverIfSupported(input.accountId, input.adapterId, current.wsUrl)
          return current
        }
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
    this.stopNetworkObserver(accountId)
    this.clearIdleTimer(accountId)
    this.clearParkTimer(accountId)
    this.clearKeepAliveTimer(accountId)
    this.activeOps.delete(accountId)
    this.interactiveOps.delete(accountId)
    const pKey = this.getProcessKey(accountId)
    if (!this.isSharedProfileStillInUse(pKey, accountId)) {
      const loginProc = this.loginProcesses.get(pKey)
      if (loginProc) {
        this.loginProcesses.delete(pKey)
        this.killProcess(loginProc)
      }
      const proc = this.processes.get(pKey)
      if (proc) {
        this.killProcess(proc)
        this.processes.delete(pKey)
      }
    }
    if (
      this.registry.patch(accountId, {
        state: 'stopped',
        port: undefined,
        wsUrl: undefined,
        idleStopAt: undefined,
        idleTimerPaused: false
      })
    ) {
      this.emit()
    }
  }

  /**
   * Pushes authenticated Electron session cookies into an already-running Ghost CDP
   * browser for the same group profile (live Integrated -> CDP session jump).
   */
  async pushCookiesToGroupProfile(input: GhostSyncTabInput): Promise<boolean> {
    const pKey = this.getProcessKey(input.accountId, input.profileId)
    const proc = this.processes.get(pKey)
    if (!proc || proc.child.exitCode !== null) return false
    try {
      const rawCookies = await session.fromPartition(input.partition).cookies.get({})
      if (!hasAuthenticatedCookies(rawCookies)) return false
      const serialized = serializeElectronCookiesForCdp(rawCookies, {
        targetUrl: input.targetUrl
      })
      if (serialized.length === 0) return false
      const targets = await listCdpTargets(proc.port)
      const excludeIds = proc.parkTargetId ? new Set([proc.parkTargetId]) : undefined
      const target = chooseBestCdpTarget(targets, input.targetUrl, excludeIds)
      if (!target) return false
      await setCdpCookies(target.webSocketDebuggerUrl, serialized)
      return true
    } catch {
      return false
    }
  }

  /** Stops a tab's Ghost target and drops its cached profile key (used when a tab changes group). */
  forgetAccount(accountId: string): void {
    this.stopAccount(accountId)
    this.accountProfileKey.delete(accountId)
  }

  /** Stops any running Chrome process for a group profile and removes its user-data-dir from disk. */
  async purgeProfileDir(profileId: string): Promise<void> {
    const pKey = buildProfileGhostDirName(profileId)
    const affectedAccounts: string[] = []
    for (const [accId, key] of this.accountProfileKey.entries()) {
      if (key === pKey) affectedAccounts.push(accId)
    }
    for (const accId of affectedAccounts) {
      this.stopNetworkObserver(accId)
      this.clearIdleTimer(accId)
      this.clearParkTimer(accId)
      this.clearKeepAliveTimer(accId)
      this.activeOps.delete(accId)
      this.interactiveOps.delete(accId)
    }

    const loginProc = this.loginProcesses.get(pKey)
    if (loginProc) {
      this.loginProcesses.delete(pKey)
      await this.stopChildAndWait(loginProc.child)
    }
    const ghostProc = this.processes.get(pKey)
    if (ghostProc) {
      this.processes.delete(pKey)
      await this.stopChildAndWait(ghostProc.child)
    }

    let changed = false
    for (const accId of affectedAccounts) {
      this.accountProfileKey.delete(accId)
      if (this.registry.remove(accId)) changed = true
    }
    if (changed) this.emit()

    const profileDir = path.join(app.getPath('userData'), 'chrome-ghost-profiles', pKey)
    await rm(profileDir, { recursive: true, force: true }).catch(() => {})
  }

  /** Cleans up Ghost runtime state for a deleted tab, and deletes its Chrome dir if not shared with a group. */
  async purgeTabData(
    accountId: string,
    profileId?: string,
    deleteIsolatedDir = false
  ): Promise<void> {
    this.stopNetworkObserver(accountId)
    this.clearIdleTimer(accountId)
    this.clearParkTimer(accountId)
    this.clearKeepAliveTimer(accountId)
    this.activeOps.delete(accountId)
    this.interactiveOps.delete(accountId)

    const pKey = this.getProcessKey(accountId, profileId)
    if (deleteIsolatedDir && !profileId) {
      const loginProc = this.loginProcesses.get(pKey)
      if (loginProc) {
        this.loginProcesses.delete(pKey)
        await this.stopChildAndWait(loginProc.child)
      }
      const ghostProc = this.processes.get(pKey)
      if (ghostProc) {
        this.processes.delete(pKey)
        await this.stopChildAndWait(ghostProc.child)
      }
      const dir = path.join(app.getPath('userData'), 'chrome-ghost-profiles', pKey)
      await rm(dir, { recursive: true, force: true }).catch(() => {})
    } else if (!this.isSharedProfileStillInUse(pKey, accountId)) {
      const loginProc = this.loginProcesses.get(pKey)
      if (loginProc) {
        this.loginProcesses.delete(pKey)
        await this.stopChildAndWait(loginProc.child)
      }
      const ghostProc = this.processes.get(pKey)
      if (ghostProc) {
        this.processes.delete(pKey)
        await this.stopChildAndWait(ghostProc.child)
      }
    }

    this.accountProfileKey.delete(accountId)
    if (this.registry.remove(accountId)) {
      this.emit()
    }
  }

  disposeAll(): void {
    for (const observer of this.observers.values()) {
      observer.stop()
    }
    this.observers.clear()
    for (const timer of this.idleTimers.values()) {
      clearTimeout(timer)
    }
    this.idleTimers.clear()
    for (const timer of this.parkTimers.values()) {
      clearTimeout(timer)
    }
    this.parkTimers.clear()
    for (const timer of this.keepAliveTimers.values()) {
      clearInterval(timer)
    }
    this.keepAliveTimers.clear()
    for (const timer of this.loginPollTimers.values()) {
      clearInterval(timer)
    }
    this.loginPollTimers.clear()
    this.activeOps.clear()
    this.interactiveOps.clear()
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
