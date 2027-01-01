import { app, session, shell, WebContentsView, type BrowserWindow } from 'electron'
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  buildProfilePartition,
  createDefaultProfiles,
  isPartitionSharedByOtherTab,
  normalizeProfilesList,
  renameProfileInList,
  sanitizeAccountProfileId,
  type AccountProfileRecord
} from '@core/account-profiles'
import {
  loadAdaptersFromDirs,
  saveCustomAdapter,
  type SiteAdapter
} from '@core/adapter-loader'
import {
  cdpCookiesToElectronDetails,
  cookieMatchesHosts,
  extractCookieHostFilter,
  hasAuthenticatedCookies,
  isGoogleSignInUrl,
  isSessionExpiryWarningDue,
  type CdpCookieParam
} from '@core/ghost-cdp'
import {
  IPC_CHANNELS,
  type AccountProfileDto,
  type AdaptersListResultDto,
  type BrowserTabDto,
  type CreateCustomAdapterInputDto,
  type CreateTabInputDto,
  type GoogleLoginInterceptDto,
  type TabRuntimeStatus,
  type TabsSnapshotDto,
  type TabViewportBoundsDto,
  type UpdateTabInputDto
} from '@shared/ipc'

interface PersistedTabRecord {
  id: string
  adapterId: string
  label: string
  partition: string
  profileId?: string
  hasCdpSessionJump?: boolean
  lastSessionVerifiedAt?: string
  sessionExpiryDismissedAt?: string
}

interface PersistedTabsFile {
  activeTabId: string | null
  tabs: PersistedTabRecord[]
}

interface LiveTabEntry {
  record: PersistedTabRecord
  adapter: SiteAdapter
  view: WebContentsView | null
  status: TabRuntimeStatus
  currentUrl: string
  canGoBack: boolean
  canGoForward: boolean
  errorMessage?: string
}

export class TabManager {
  private readonly getWindow: () => BrowserWindow | null
  private readonly entries = new Map<string, LiveTabEntry>()
  private readonly order: string[] = []
  private adaptersById = new Map<string, SiteAdapter>()
  private adapterIssues: Array<{ file: string; error: string }> = []
  private profiles: AccountProfileRecord[] = []
  private activeTabId: string | null = null
  private viewport: TabViewportBoundsDto = { x: 0, y: 0, width: 0, height: 0, visible: false }
  private backgroundColor = '#0b0e14'
  private initialized = false
  private readonly authSyncDebounce = new Map<string, number>()
  private readonly allowGoogleInTab = new Set<string>()
  private onTabAuthObserved?: (info: {
    accountId: string
    profileId?: string
    adapterId: string
    label: string
    partition: string
    targetUrl: string
  }) => void

  constructor(getWindow: () => BrowserWindow | null) {
    this.getWindow = getWindow
  }

  setOnTabAuthObserved(
    listener: (info: {
      accountId: string
      profileId?: string
      adapterId: string
      label: string
      partition: string
      targetUrl: string
    }) => void
  ): void {
    this.onTabAuthObserved = listener
  }

  private getBuiltInAdaptersDir(): string {
    return app.isPackaged
      ? path.join(process.resourcesPath, 'adapters')
      : path.join(app.getAppPath(), 'adapters')
  }

  private getUserAdaptersDir(): string {
    return path.join(app.getPath('userData'), 'adapters')
  }

  private getTabsStatePath(): string {
    return path.join(app.getPath('userData'), 'tabs.json')
  }

  private getProfilesStatePath(): string {
    return path.join(app.getPath('userData'), 'profiles.json')
  }

  private async loadProfiles(): Promise<void> {
    let parsed: AccountProfileRecord[] = []
    try {
      const raw = await readFile(this.getProfilesStatePath(), 'utf8')
      const obj = JSON.parse(raw) as { profiles?: unknown } | unknown[]
      const list = Array.isArray(obj) ? obj : (obj?.profiles ?? [])
      parsed = normalizeProfilesList(list)
    } catch {
      // First run or unreadable profiles.json -> seed default G1 profile.
    }
    this.profiles = parsed.length > 0 ? parsed : createDefaultProfiles()
    await this.saveProfiles()
  }

  private async saveProfiles(): Promise<void> {
    const target = this.getProfilesStatePath()
    await mkdir(path.dirname(target), { recursive: true })
    const tmp = `${target}.${randomBytes(4).toString('hex')}.tmp`
    await writeFile(tmp, JSON.stringify({ profiles: this.profiles }, null, 2), 'utf8')
    await rename(tmp, target)
  }

  async ensureInitialized(): Promise<void> {
    if (this.initialized) return
    await this.reloadAdapters()
    await this.loadProfiles()
    await this.loadPersistedTabs()
    this.initialized = true
  }

  async reloadAdapters(): Promise<AdaptersListResultDto> {
    const loaded = await loadAdaptersFromDirs([
      this.getBuiltInAdaptersDir(),
      this.getUserAdaptersDir()
    ])
    this.adaptersById = new Map(loaded.adapters.map((a) => [a.id, a]))
    this.adapterIssues = loaded.issues

    for (const entry of this.entries.values()) {
      const updated = this.adaptersById.get(entry.record.adapterId)
      if (updated) {
        entry.adapter = updated
      }
    }
    return { adapters: loaded.adapters, issues: loaded.issues }
  }

  async getAdapters(): Promise<AdaptersListResultDto> {
    await this.ensureInitialized()
    return {
      adapters: Array.from(this.adaptersById.values()),
      issues: this.adapterIssues
    }
  }

  async saveCustomAdapterConfig(input: CreateCustomAdapterInputDto): Promise<SiteAdapter> {
    await this.ensureInitialized()
    const adapter: SiteAdapter = {
      schemaVersion: 1,
      id: input.id.trim().toLowerCase(),
      name: input.name.trim(),
      url: input.url.trim(),
      category: 'custom',
      enabled: true,
      authMode: 'webview-or-cdp',
      selectors: {
        input: input.inputSelector?.trim() || 'textarea',
        sendButton: input.sendSelector?.trim() || "button[type='submit']",
        responseContainer: input.responseSelector?.trim() || 'main',
        stopButton: input.stopSelector?.trim() || ''
      },
      limitKeywords: ['rate limit', 'quota exceeded', 'too many requests', 'limit reached']
    }
    await saveCustomAdapter(this.getUserAdaptersDir(), adapter)
    await this.reloadAdapters()
    const saved = this.adaptersById.get(adapter.id)
    if (!saved) {
      throw new Error('Failed to reload saved custom adapter.')
    }
    return saved
  }

  private buildDefaultTabs(): PersistedTabsFile {
    const defaults: PersistedTabRecord[] = []
    const starters: Array<{ adapterId: string; label: string; id: string }> = [
      { id: 'claude-1', adapterId: 'claude', label: 'Claude #1' },
      { id: 'ai-studio-1', adapterId: 'ai-studio', label: 'AI Studio' },
      { id: 'qwen-1', adapterId: 'qwen', label: 'Qwen' },
      { id: 'glm-1', adapterId: 'glm', label: 'GLM' }
    ]
    const defaultProfile = this.profiles[0] ?? createDefaultProfiles()[0]
    for (const s of starters) {
      if (this.adaptersById.has(s.adapterId)) {
        defaults.push({
          id: s.id,
          adapterId: s.adapterId,
          label: s.label,
          profileId: defaultProfile.id,
          partition: defaultProfile.partition
        })
      }
    }
    return {
      activeTabId: defaults[0]?.id ?? null,
      tabs: defaults
    }
  }

  private async loadPersistedTabs(): Promise<void> {
    let parsed: PersistedTabsFile | null = null
    try {
      const raw = await readFile(this.getTabsStatePath(), 'utf8')
      const obj = JSON.parse(raw) as PersistedTabsFile
      if (obj && Array.isArray(obj.tabs)) {
        parsed = obj
      }
    } catch {
      // First run or unreadable tabs.json -> seed defaults.
    }

    const source = parsed && parsed.tabs.length > 0 ? parsed : this.buildDefaultTabs()
    this.entries.clear()
    this.order.length = 0

    const defaultProfile = this.profiles[0] ?? createDefaultProfiles()[0]
    for (const rec of source.tabs) {
      const adapter = this.adaptersById.get(rec.adapterId)
      if (!adapter) continue
      const matchedProfile = rec.profileId
        ? this.profiles.find((p) => p.id === rec.profileId)
        : undefined
      const effectiveProfile = matchedProfile ?? defaultProfile
      const normalizedRecord: PersistedTabRecord = {
        ...rec,
        profileId: effectiveProfile.id,
        partition: effectiveProfile.partition
      }
      this.entries.set(rec.id, {
        record: normalizedRecord,
        adapter,
        view: null,
        status: 'hibernated',
        currentUrl: adapter.url,
        canGoBack: false,
        canGoForward: false
      })
      this.order.push(rec.id)
    }

    this.activeTabId =
      source.activeTabId && this.entries.has(source.activeTabId)
        ? source.activeTabId
        : (this.order[0] ?? null)

    await this.savePersistedTabs()
  }

  private async savePersistedTabs(): Promise<void> {
    const data: PersistedTabsFile = {
      activeTabId: this.activeTabId,
      tabs: this.order
        .map((id) => this.entries.get(id)?.record)
        .filter((r): r is PersistedTabRecord => Boolean(r))
    }
    const target = this.getTabsStatePath()
    await mkdir(path.dirname(target), { recursive: true })
    const tmp = `${target}.${randomBytes(4).toString('hex')}.tmp`
    await writeFile(tmp, JSON.stringify(data, null, 2), 'utf8')
    await rename(tmp, target)
  }

  getSnapshot(): TabsSnapshotDto {
    const tabs: BrowserTabDto[] = []
    for (const id of this.order) {
      const entry = this.entries.get(id)
      if (!entry) continue
      const groupProfile = entry.record.profileId
        ? this.profiles.find((p) => p.id === entry.record.profileId)
        : undefined
      tabs.push({
        id: entry.record.id,
        adapterId: entry.record.adapterId,
        label: entry.record.label,
        url: entry.adapter.url,
        partition: entry.record.partition,
        profileId: entry.record.profileId,
        authMode: entry.adapter.authMode,
        status: entry.status,
        currentUrl: entry.currentUrl,
        canGoBack: entry.canGoBack,
        canGoForward: entry.canGoForward,
        hasCdpSessionJump: Boolean(
          entry.record.hasCdpSessionJump || groupProfile?.cdpAuthEstablishedAt
        ),
        lastSessionVerifiedAt: entry.record.lastSessionVerifiedAt,
        sessionExpiryWarning: isSessionExpiryWarningDue({
          targetUrl: entry.adapter.url,
          lastVerifiedAt: entry.record.lastSessionVerifiedAt,
          dismissedAt: entry.record.sessionExpiryDismissedAt
        }),
        errorMessage: entry.errorMessage
      })
    }
    return { tabs, activeTabId: this.activeTabId, profiles: this.profiles.map((p) => ({ ...p })) }
  }

  private emitSnapshot(): void {
    const win = this.getWindow()
    if (!win || win.isDestroyed()) return
    win.webContents.send('tabs:state-changed', this.getSnapshot())
  }

  private ensureViewForEntry(entry: LiveTabEntry): WebContentsView {
    if (entry.view && !entry.view.webContents.isDestroyed()) {
      return entry.view
    }

    // Keep Electron's native default User-Agent so it stays consistent with Sec-CH-UA
    // client hints (stripping Electron/ causes Google Sign-In to reject the browser).
    const tabSession = session.fromPartition(entry.record.partition)
    if (entry.adapter.cleanUserAgent) {
      const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '')
      const hidden = new Set(['electron', normalize(app.getName())])
      tabSession.setUserAgent(
        app.userAgentFallback
          .split(' ')
          .filter((token) => !hidden.has(normalize(token.split('/')[0] ?? '')))
          .join(' ')
      )
    }
    tabSession.webRequest.onCompleted(
      { urls: ['*://alkalimakersuite-pa.clients6.google.com/*', '*://waa-pa.clients6.google.com/*', '*://www.google.com/js/bg/*'] },
      (details) => {
        if (details.statusCode >= 400) {
          console.warn(`[tab:${entry.record.id}] HTTP ${details.statusCode} ${details.method} ${details.url}`)
        }
      }
    )

    const view = new WebContentsView({
      webPreferences: {
        partition: entry.record.partition,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    })
    view.setBackgroundColor(this.backgroundColor)
    view.setVisible(false)
    view.setBounds({ x: 0, y: 0, width: 1024, height: 768 })

    const wc = view.webContents

    // Allow OAuth/login popups inside the same isolated partition while catching Google Sign-In.
    wc.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('https://') || url.startsWith('http://')) {
        if (this.shouldInterceptGoogleLogin(entry, url)) {
          this.emitGoogleLoginIntercept(entry, url, true)
          return { action: 'deny' }
        }
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            width: 560,
            height: 700,
            autoHideMenuBar: true,
            webPreferences: {
              partition: entry.record.partition,
              contextIsolation: true,
              nodeIntegration: false,
              sandbox: true
            }
          }
        }
      }
      return { action: 'deny' }
    })

    wc.on('will-navigate', (event, url) => {
      if (this.shouldInterceptGoogleLogin(entry, url)) {
        event.preventDefault()
        this.emitGoogleLoginIntercept(entry, url, false)
      }
    })

    wc.on('will-redirect', (event, url) => {
      if (this.shouldInterceptGoogleLogin(entry, url)) {
        event.preventDefault()
        this.emitGoogleLoginIntercept(entry, url, false)
      }
    })

    const syncNav = () => {
      if (wc.isDestroyed()) return
      entry.currentUrl = wc.getURL() || entry.adapter.url
      const history = wc.navigationHistory
      entry.canGoBack = history ? history.canGoBack() : false
      entry.canGoForward = history ? history.canGoForward() : false
    }

    wc.on('did-start-loading', () => {
      entry.status = 'loading'
      entry.errorMessage = undefined
      syncNav()
      this.emitSnapshot()
    })

    wc.on('did-finish-load', () => {
      entry.status = 'ready'
      entry.errorMessage = undefined
      syncNav()
      this.emitSnapshot()
      void this.probeTabAuthenticatedSession(entry)
    })

    wc.on('did-fail-load', (_event, errorCode, errorDescription, _validatedURL, isMainFrame) => {
      if (!isMainFrame || errorCode === -3) return // Ignore aborted navigations (ERR_ABORTED)
      entry.status = 'error'
      entry.errorMessage = `${errorDescription} (${errorCode})`
      syncNav()
      this.emitSnapshot()
    })

    wc.on('did-navigate', () => {
      syncNav()
      this.emitSnapshot()
      void this.probeTabAuthenticatedSession(entry)
    })

    wc.on('did-navigate-in-page', () => {
      syncNav()
      this.emitSnapshot()
    })

    // Allow opening detached DevTools for the focused integrated tab (F12 or Ctrl/Cmd+Shift+I).
    wc.on('before-input-event', (event, input) => {
      const isDevTools =
        input.type === 'keyDown' &&
        (input.key === 'F12' ||
          (input.shift && (input.control || input.meta) && input.key.toLowerCase() === 'i'))
      if (isDevTools) {
        event.preventDefault()
        if (wc.isDevToolsOpened()) wc.closeDevTools()
        else wc.openDevTools({ mode: 'detach' })
      }
    })

    wc.on('console-message', (_event, level, message) => {
      if (level >= 2 && /waa|botguard|permission|makersuite|403|trusted|cors/i.test(message)) {
        console.warn(`[tab:${entry.record.id} console] ${message}`)
      }
    })

    entry.view = view
    entry.status = 'loading'
    void wc.loadURL(entry.adapter.url)
    return view
  }

  private syncViewportAttachment(): void {
    const win = this.getWindow()
    if (!win || win.isDestroyed()) return

    const activeEntry = this.activeTabId ? this.entries.get(this.activeTabId) ?? null : null
    const shouldShow =
      this.viewport.visible &&
      this.viewport.width > 20 &&
      this.viewport.height > 20 &&
      activeEntry !== null &&
      activeEntry.view !== null

    for (const entry of this.entries.values()) {
      if (!entry.view) continue
      const isTarget = shouldShow && entry === activeEntry
      if (isTarget) {
        if (!win.contentView.children.includes(entry.view)) {
          win.contentView.addChildView(entry.view)
        }
        entry.view.setVisible(true)
        entry.view.setBounds({
          x: Math.max(0, Math.round(this.viewport.x)),
          y: Math.max(0, Math.round(this.viewport.y)),
          width: Math.max(0, Math.round(this.viewport.width)),
          height: Math.max(0, Math.round(this.viewport.height))
        })
      } else {
        entry.view.setVisible(false)
        entry.view.setBounds({ x: 0, y: 0, width: 0, height: 0 })
        if (win.contentView.children.includes(entry.view)) {
          win.contentView.removeChildView(entry.view)
        }
      }
    }
  }

  async listTabs(): Promise<TabsSnapshotDto> {
    await this.ensureInitialized()
    return this.getSnapshot()
  }

  async listProfiles(): Promise<AccountProfileDto[]> {
    await this.ensureInitialized()
    return this.profiles.map((p) => ({ ...p }))
  }

  async createProfile(label: string): Promise<TabsSnapshotDto> {
    await this.ensureInitialized()
    const cleanLabel = label.trim().slice(0, 40)
    if (!cleanLabel) {
      throw new Error('Profile name cannot be empty.')
    }
    const baseId = sanitizeAccountProfileId(cleanLabel)
    let id = baseId
    let suffix = 2
    while (this.profiles.some((p) => p.id === id)) {
      id = `${baseId}-${suffix}`
      suffix += 1
    }
    const profile: AccountProfileRecord = {
      id,
      label: cleanLabel,
      partition: buildProfilePartition(id),
      createdAt: new Date().toISOString()
    }
    this.profiles.push(profile)
    await this.saveProfiles()
    this.emitSnapshot()
    return this.getSnapshot()
  }

  async renameProfile(profileId: string, label: string): Promise<TabsSnapshotDto> {
    await this.ensureInitialized()
    this.profiles = renameProfileInList(this.profiles, profileId, label)
    await this.saveProfiles()
    this.emitSnapshot()
    return this.getSnapshot()
  }

  async updateTab(input: UpdateTabInputDto): Promise<TabsSnapshotDto> {
    await this.ensureInitialized()
    const entry = this.entries.get(input.tabId)
    if (!entry) {
      throw new Error(`Tab not found: "${input.tabId}"`)
    }
    const label = input.label?.trim().slice(0, 60)
    if (input.label !== undefined && !label) {
      throw new Error('Tab label cannot be empty.')
    }
    // Validate and apply the group move first so a bad profileId changes nothing.
    if (input.profileId) {
      await this.setTabProfile(input.tabId, input.profileId)
    }
    if (label) {
      entry.record.label = label
      await this.savePersistedTabs()
      this.emitSnapshot()
    }
    return this.getSnapshot()
  }

  private async wipePartitionData(partition: string): Promise<void> {
    const cleanPartition = partition.trim()
    if (!cleanPartition) return
    try {
      const partSession = session.fromPartition(cleanPartition)
      await partSession.clearStorageData().catch(() => {})
      await partSession.clearCache().catch(() => {})
      await partSession.cookies.flushStore().catch(() => {})
    } catch {
      // Ignore if session cannot be instantiated.
    }
    const dirName = cleanPartition.startsWith('persist:')
      ? cleanPartition.slice('persist:'.length)
      : cleanPartition
    if (!dirName || dirName.includes('..') || dirName.includes('/') || dirName.includes('\\')) {
      return
    }
    const partitionDir = path.join(app.getPath('userData'), 'Partitions', dirName)
    await rm(partitionDir, { recursive: true, force: true }).catch(() => {})
  }

  async deleteProfile(profileId: string): Promise<TabsSnapshotDto> {
    await this.ensureInitialized()
    if (this.profiles.length <= 1) {
      throw new Error('Cannot delete the last remaining account profile.')
    }
    const idx = this.profiles.findIndex((p) => p.id === profileId)
    if (idx === -1) return this.getSnapshot()
    const [deletedProfile] = this.profiles.splice(idx, 1)

    // Remove all tabs belonging to the deleted group and destroy their live views.
    const deletedTabIds: string[] = []
    for (const [id, entry] of this.entries.entries()) {
      if (entry.record.profileId === profileId) {
        this.destroyEntryView(entry)
        this.entries.delete(id)
        this.authSyncDebounce.delete(id)
        this.allowGoogleInTab.delete(id)
        deletedTabIds.push(id)
      }
    }
    if (deletedTabIds.length > 0) {
      const deletedSet = new Set(deletedTabIds)
      for (let i = this.order.length - 1; i >= 0; i -= 1) {
        if (deletedSet.has(this.order[i])) {
          this.order.splice(i, 1)
        }
      }
      if (this.activeTabId && deletedSet.has(this.activeTabId)) {
        this.activeTabId = this.order[0] ?? null
      }
    }

    await this.saveProfiles()
    await this.savePersistedTabs()
    if (deletedProfile) {
      await this.wipePartitionData(deletedProfile.partition)
    }
    this.syncViewportAttachment()
    this.emitSnapshot()
    return this.getSnapshot()
  }

  hasGroupCdpAuth(profileId?: string): boolean {
    if (!profileId) return false
    const profile = this.profiles.find((p) => p.id === profileId)
    return Boolean(profile?.cdpAuthEstablishedAt)
  }

  private shouldInterceptGoogleLogin(entry: LiveTabEntry, url: string): boolean {
    if (!isGoogleSignInUrl(url)) return false
    if (this.allowGoogleInTab.has(entry.record.id)) return false
    if (this.hasGroupCdpAuth(entry.record.profileId)) return false
    return true
  }

  private emitGoogleLoginIntercept(entry: LiveTabEntry, authUrl: string, isPopup: boolean): void {
    const win = this.getWindow()
    if (!win || win.isDestroyed()) return
    const profile = entry.record.profileId
      ? this.profiles.find((p) => p.id === entry.record.profileId)
      : undefined
    const payload: GoogleLoginInterceptDto = {
      tabId: entry.record.id,
      tabLabel: entry.record.label,
      profileId: profile?.id ?? entry.record.profileId ?? 'g1',
      profileLabel: profile?.label ?? (entry.record.profileId?.toUpperCase() || 'G1'),
      targetUrl: entry.adapter.url,
      authUrl,
      isPopup
    }
    win.webContents.send(IPC_CHANNELS.TABS_GOOGLE_LOGIN_INTERCEPTED, payload)
  }

  async allowGoogleLoginInTab(tabId: string, authUrl: string, isPopup: boolean): Promise<void> {
    await this.ensureInitialized()
    const entry = this.entries.get(tabId)
    if (!entry) return
    this.allowGoogleInTab.add(tabId)
    const view = this.ensureViewForEntry(entry)
    if (!authUrl.startsWith('https://') && !authUrl.startsWith('http://')) return
    if (isPopup) {
      // Re-open the OAuth flow inside the same view so user can continue seamlessly.
      void view.webContents.loadURL(authUrl)
    } else {
      void view.webContents.loadURL(authUrl)
    }
  }

  async reloadTabsForProfile(profileId?: string): Promise<void> {
    if (!profileId) return
    await this.ensureInitialized()
    for (const entry of this.entries.values()) {
      if (entry.record.profileId !== profileId) continue
      if (entry.view && !entry.view.webContents.isDestroyed()) {
        entry.view.webContents.reload()
      }
    }
  }

  private async probeTabAuthenticatedSession(entry: LiveTabEntry): Promise<void> {
    const now = Date.now()
    const last = this.authSyncDebounce.get(entry.record.id) ?? 0
    if (now - last < 5000) return
    this.authSyncDebounce.set(entry.record.id, now)
    try {
      const allowed = extractCookieHostFilter(entry.adapter.url)
      const cookies = await session.fromPartition(entry.record.partition).cookies.get({})
      const scoped = cookies.filter((c) => cookieMatchesHosts(c.domain, allowed))
      if (!hasAuthenticatedCookies(scoped)) return
      await this.markTabSessionSynced(entry.record.id, {
        verifiedAt: new Date(now).toISOString()
      })
      this.onTabAuthObserved?.({
        accountId: entry.record.id,
        profileId: entry.record.profileId,
        adapterId: entry.record.adapterId,
        label: entry.record.label,
        partition: entry.record.partition,
        targetUrl: entry.adapter.url
      })
    } catch {
      // Ignore transient cookie read errors during navigation.
    }
  }

  async markTabSessionSynced(
    tabId: string,
    opts?: { cdpJumpEstablished?: boolean; verifiedAt?: string }
  ): Promise<TabsSnapshotDto> {
    await this.ensureInitialized()
    const entry = this.entries.get(tabId)
    if (!entry) return this.getSnapshot()
    const verifiedAt = opts?.verifiedAt ?? new Date().toISOString()
    let changed = false
    const targets = entry.record.profileId
      ? Array.from(this.entries.values()).filter(
          (e) => e.record.profileId === entry.record.profileId
        )
      : [entry]

    for (const target of targets) {
      if (opts?.cdpJumpEstablished) {
        if (!target.record.hasCdpSessionJump) {
          target.record.hasCdpSessionJump = true
          changed = true
        }
      }
      if (target.record.id === entry.record.id || opts?.cdpJumpEstablished) {
        target.record.lastSessionVerifiedAt = verifiedAt
        target.record.sessionExpiryDismissedAt = undefined
        changed = true
      }
    }

    let profileChanged = false
    if (opts?.cdpJumpEstablished && entry.record.profileId) {
      const profile = this.profiles.find((p) => p.id === entry.record.profileId)
      if (profile && !profile.cdpAuthEstablishedAt) {
        profile.cdpAuthEstablishedAt = verifiedAt
        profileChanged = true
      }
    }

    if (profileChanged) {
      await this.saveProfiles()
    }
    if (changed) {
      await this.savePersistedTabs()
    }
    if (changed || profileChanged) {
      this.emitSnapshot()
    }
    return this.getSnapshot()
  }

  async dismissSessionExpiryWarning(tabId: string): Promise<TabsSnapshotDto> {
    await this.ensureInitialized()
    const entry = this.entries.get(tabId)
    if (!entry) return this.getSnapshot()
    entry.record.sessionExpiryDismissedAt = new Date().toISOString()
    await this.savePersistedTabs()
    this.emitSnapshot()
    return this.getSnapshot()
  }

  async importCdpCookiesIntoTabSession(
    tabId: string,
    cookies: CdpCookieParam[],
    targetUrl?: string
  ): Promise<number> {
    await this.ensureInitialized()
    const entry = this.entries.get(tabId)
    if (!entry || cookies.length === 0) return 0
    const effectiveUrl = targetUrl || entry.adapter.url
    const detailsList = cdpCookiesToElectronDetails(cookies, { targetUrl: effectiveUrl })
    if (detailsList.length === 0) return 0
    const cookieStore = session.fromPartition(entry.record.partition).cookies
    let imported = 0
    for (const details of detailsList) {
      try {
        await cookieStore.set(details)
        imported += 1
      } catch {
        // Ignore individual cookie constraint rejections from Chromium.
      }
    }
    if (imported > 0) {
      await cookieStore.flushStore().catch(() => {})
    }
    return imported
  }

  async setTabProfile(tabId: string, profileId: string): Promise<TabsSnapshotDto> {
    await this.ensureInitialized()
    const entry = this.entries.get(tabId)
    if (!entry) {
      throw new Error(`Tab not found: "${tabId}"`)
    }
    const profile = this.profiles.find((p) => p.id === profileId)
    if (!profile) {
      throw new Error(`Account profile not found: "${profileId}"`)
    }
    if (entry.record.profileId === profile.id && entry.record.partition === profile.partition) {
      return this.getSnapshot()
    }
    // Recreate the WebContentsView lazily with the new shared partition.
    this.destroyEntryView(entry)
    entry.status = 'hibernated'
    entry.canGoBack = false
    entry.canGoForward = false
    entry.errorMessage = undefined
    entry.record.profileId = profile.id
    entry.record.partition = profile.partition
    await this.savePersistedTabs()
    this.syncViewportAttachment()
    this.emitSnapshot()
    return this.getSnapshot()
  }

  async createTab(input: CreateTabInputDto): Promise<TabsSnapshotDto> {
    await this.ensureInitialized()
    const adapter = this.adaptersById.get(input.adapterId)
    if (!adapter) {
      throw new Error(`Unknown adapter: "${input.adapterId}"`) 
    }

    const countForAdapter =
      Array.from(this.entries.values()).filter((e) => e.record.adapterId === adapter.id).length + 1
    const id = `${adapter.id}-${countForAdapter}-${randomBytes(2).toString('hex')}`
    const label = input.label?.trim() || `${adapter.name} #${countForAdapter}`
    const selectedProfile = input.profileId
      ? this.profiles.find((p) => p.id === input.profileId)
      : this.profiles[0]
    const profile = selectedProfile ?? this.profiles[0]
    const record: PersistedTabRecord = {
      id,
      adapterId: adapter.id,
      label,
      profileId: profile?.id,
      partition: profile ? profile.partition : `persist:elixir-${id}`
    }

    const entry: LiveTabEntry = {
      record,
      adapter,
      view: null,
      status: 'hibernated',
      currentUrl: adapter.url,
      canGoBack: false,
      canGoForward: false
    }
    this.entries.set(id, entry)
    this.order.push(id)
    this.activeTabId = id
    this.ensureViewForEntry(entry)
    await this.savePersistedTabs()
    this.syncViewportAttachment()
    return this.getSnapshot()
  }

  async activateTab(tabId: string): Promise<TabsSnapshotDto> {
    await this.ensureInitialized()
    const entry = this.entries.get(tabId)
    if (!entry) {
      throw new Error(`Tab not found: "${tabId}"`) 
    }
    this.activeTabId = tabId
    this.ensureViewForEntry(entry)
    await this.savePersistedTabs()
    this.syncViewportAttachment()
    return this.getSnapshot()
  }

  async hibernateTab(tabId: string): Promise<TabsSnapshotDto> {
    await this.ensureInitialized()
    const entry = this.entries.get(tabId)
    if (!entry) return this.getSnapshot()
    this.destroyEntryView(entry)
    entry.status = 'hibernated'
    entry.canGoBack = false
    entry.canGoForward = false
    entry.errorMessage = undefined
    this.syncViewportAttachment()
    return this.getSnapshot()
  }

  async closeTab(tabId: string): Promise<TabsSnapshotDto> {
    await this.ensureInitialized()
    const entry = this.entries.get(tabId)
    if (!entry) return this.getSnapshot()

    const tabPartition = entry.record.partition
    const allTabPartitions = Array.from(this.entries.values()).map((e) => ({
      id: e.record.id,
      partition: e.record.partition
    }))
    const shared = isPartitionSharedByOtherTab(tabPartition, tabId, allTabPartitions)

    this.destroyEntryView(entry)
    this.entries.delete(tabId)
    this.authSyncDebounce.delete(tabId)
    this.allowGoogleInTab.delete(tabId)
    const idx = this.order.indexOf(tabId)
    if (idx !== -1) this.order.splice(idx, 1)

    if (this.activeTabId === tabId) {
      this.activeTabId = this.order[Math.max(0, idx - 1)] ?? this.order[0] ?? null
    }

    await this.savePersistedTabs()
    if (!shared) {
      await this.wipePartitionData(tabPartition)
    }
    this.syncViewportAttachment()
    this.emitSnapshot()
    return this.getSnapshot()
  }

  async reloadTab(tabId: string): Promise<void> {
    await this.ensureInitialized()
    const entry = this.entries.get(tabId)
    if (!entry) return
    const view = this.ensureViewForEntry(entry)
    view.webContents.reload()
    this.syncViewportAttachment()
  }

  async navBackTab(tabId: string): Promise<void> {
    const entry = this.entries.get(tabId)
    const hist = entry?.view?.webContents.navigationHistory
    if (hist?.canGoBack()) {
      hist.goBack()
    }
  }

  async navForwardTab(tabId: string): Promise<void> {
    const entry = this.entries.get(tabId)
    const hist = entry?.view?.webContents.navigationHistory
    if (hist?.canGoForward()) {
      hist.goForward()
    }
  }

  async setViewport(bounds: TabViewportBoundsDto): Promise<void> {
    this.viewport = bounds
    this.syncViewportAttachment()
  }

  async getAdapterById(adapterId: string): Promise<SiteAdapter | undefined> {
    await this.ensureInitialized()
    return this.adaptersById.get(adapterId)
  }

  async getTabDescriptor(tabId: string): Promise<{ label: string; adapter: SiteAdapter }> {
    await this.ensureInitialized()
    const entry = this.entries.get(tabId)
    if (!entry) {
      throw new Error(`Tab not found: "${tabId}"`) 
    }
    return { label: entry.record.label, adapter: entry.adapter }
  }

  async getTabSessionInfo(
    tabId: string
  ): Promise<{
    id: string
    label: string
    partition: string
    profileId?: string
    adapter: SiteAdapter
  }> {
    await this.ensureInitialized()
    const entry = this.entries.get(tabId)
    if (!entry) {
      throw new Error(`Tab not found: "${tabId}"`) 
    }
    return {
      id: entry.record.id,
      label: entry.record.label,
      partition: entry.record.partition,
      profileId: entry.record.profileId,
      adapter: entry.adapter
    }
  }

  async evaluateInTab<T = unknown>(tabId: string, script: string): Promise<T> {
    await this.ensureInitialized()
    const entry = this.entries.get(tabId)
    if (!entry) {
      throw new Error(`Tab not found: "${tabId}"`) 
    }
    const view = this.ensureViewForEntry(entry)
    if (view.webContents.isDestroyed()) {
      throw new Error(`Tab "${entry.record.label}" view is unavailable.`)
    }
    return view.webContents.executeJavaScript(script, true) as Promise<T>
  }

  async openExternal(tabId: string): Promise<void> {
    await this.ensureInitialized()
    const entry = this.entries.get(tabId)
    if (!entry) return
    const target = entry.currentUrl || entry.adapter.url
    if (target.startsWith('https://') || target.startsWith('http://')) {
      await shell.openExternal(target)
    }
  }

  async toggleDevTools(tabId?: string): Promise<void> {
    await this.ensureInitialized()
    const id = tabId ?? this.activeTabId
    if (!id) return
    const entry = this.entries.get(id)
    const wc = entry?.view?.webContents
    if (!wc || wc.isDestroyed()) return
    if (wc.isDevToolsOpened()) wc.closeDevTools()
    else wc.openDevTools({ mode: 'detach' })
  }

  setBackgroundColor(hexColor: string): void {
    if (!/^#[0-9a-f]{6}$/i.test(hexColor)) return
    this.backgroundColor = hexColor
    for (const entry of this.entries.values()) {
      if (entry.view && !entry.view.webContents.isDestroyed()) {
        entry.view.setBackgroundColor(hexColor)
      }
    }
  }

  private destroyEntryView(entry: LiveTabEntry): void {
    if (!entry.view) return
    const win = this.getWindow()
    if (win && !win.isDestroyed() && win.contentView.children.includes(entry.view)) {
      win.contentView.removeChildView(entry.view)
    }
    if (!entry.view.webContents.isDestroyed()) {
      entry.view.webContents.close()
    }
    entry.view = null
  }

  disposeAll(): void {
    for (const entry of this.entries.values()) {
      this.destroyEntryView(entry)
    }
  }
}
