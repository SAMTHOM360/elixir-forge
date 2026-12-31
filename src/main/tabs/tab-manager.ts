import { app, session, shell, WebContentsView, type BrowserWindow } from 'electron'
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  loadAdaptersFromDirs,
  saveCustomAdapter,
  type SiteAdapter
} from '@core/adapter-loader'
import type {
  AdaptersListResultDto,
  BrowserTabDto,
  CreateCustomAdapterInputDto,
  CreateTabInputDto,
  TabRuntimeStatus,
  TabsSnapshotDto,
  TabViewportBoundsDto
} from '@shared/ipc'

interface PersistedTabRecord {
  id: string
  adapterId: string
  label: string
  partition: string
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
  private activeTabId: string | null = null
  private viewport: TabViewportBoundsDto = { x: 0, y: 0, width: 0, height: 0, visible: false }
  private backgroundColor = '#0b0e14'
  private initialized = false

  constructor(getWindow: () => BrowserWindow | null) {
    this.getWindow = getWindow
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

  async ensureInitialized(): Promise<void> {
    if (this.initialized) return
    await this.reloadAdapters()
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
    for (const s of starters) {
      if (this.adaptersById.has(s.adapterId)) {
        defaults.push({
          id: s.id,
          adapterId: s.adapterId,
          label: s.label,
          partition: `persist:elixir-${s.id}`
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

    for (const rec of source.tabs) {
      const adapter = this.adaptersById.get(rec.adapterId)
      if (!adapter) continue
      this.entries.set(rec.id, {
        record: rec,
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
      tabs.push({
        id: entry.record.id,
        adapterId: entry.record.adapterId,
        label: entry.record.label,
        url: entry.adapter.url,
        partition: entry.record.partition,
        authMode: entry.adapter.authMode,
        status: entry.status,
        currentUrl: entry.currentUrl,
        canGoBack: entry.canGoBack,
        canGoForward: entry.canGoForward,
        errorMessage: entry.errorMessage
      })
    }
    return { tabs, activeTabId: this.activeTabId }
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

    // Allow OAuth/login popups inside the same isolated partition while blocking unsafe schemes.
    wc.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('https://') || url.startsWith('http://')) {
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
      }
    }
  }

  async listTabs(): Promise<TabsSnapshotDto> {
    await this.ensureInitialized()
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
    const record: PersistedTabRecord = {
      id,
      adapterId: adapter.id,
      label,
      partition: `persist:elixir-${id}`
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

    this.destroyEntryView(entry)
    this.entries.delete(tabId)
    const idx = this.order.indexOf(tabId)
    if (idx !== -1) this.order.splice(idx, 1)

    if (this.activeTabId === tabId) {
      this.activeTabId = this.order[Math.max(0, idx - 1)] ?? this.order[0] ?? null
    }

    await this.savePersistedTabs()
    this.syncViewportAttachment()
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
  ): Promise<{ id: string; label: string; partition: string; adapter: SiteAdapter }> {
    await this.ensureInitialized()
    const entry = this.entries.get(tabId)
    if (!entry) {
      throw new Error(`Tab not found: "${tabId}"`) 
    }
    return {
      id: entry.record.id,
      label: entry.record.label,
      partition: entry.record.partition,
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
