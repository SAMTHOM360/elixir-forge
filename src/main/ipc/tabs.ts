import { app, ipcMain } from 'electron'
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  IPC_CHANNELS,
  type AccountProfileDto,
  type AdaptersListResultDto,
  type ApplyEngineControlsResultDto,
  type BridgeCaptureOptionsDto,
  type BridgeCaptureResultDto,
  type BridgeSendInputDto,
  type BridgeSendResultDto,
  type BridgeTarget,
  type CdpTargetDto,
  type CreateCustomAdapterInputDto,
  type CreateTabInputDto,
  type EngineControlValuesDto,
  type GhostTargetStatusDto,
  type SiteAdapterDto,
  type TabsSnapshotDto,
  type TabViewportBoundsDto,
  type UpdateTabInputDto
} from '@shared/ipc'
import { BridgeRunner } from '../tabs/bridge-runner'
import { launchSystemChromeForCdp, listCdpTargets } from '../tabs/cdp-bridge'
import type { GhostCdpManager } from '../tabs/ghost-cdp-manager'
import type { TabManager } from '../tabs/tab-manager'

function getEngineControlsPath(): string {
  return path.join(app.getPath('userData'), 'engine-controls.json')
}

async function readEngineControlsMap(): Promise<Record<string, EngineControlValuesDto>> {
  try {
    const raw = await readFile(getEngineControlsPath(), 'utf8')
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return parsed as Record<string, EngineControlValuesDto>
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return {}
    return {}
  }
}

async function writeEngineControlsMap(
  data: Record<string, EngineControlValuesDto>
): Promise<void> {
  const target = getEngineControlsPath()
  await mkdir(path.dirname(target), { recursive: true })
  const tmp = `${target}.${randomBytes(4).toString('hex')}.tmp`
  await writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
  await rename(tmp, target)
}

async function removeEngineControlsKeys(keys: string[]): Promise<void> {
  if (keys.length === 0) return
  const all = await readEngineControlsMap()
  let changed = false
  for (const key of keys) {
    if (key in all) {
      delete all[key]
      changed = true
    }
  }
  if (changed) {
    await writeEngineControlsMap(all)
  }
}

export function registerTabIpcHandlers(
  tabManager: TabManager,
  ghostManager: GhostCdpManager
): void {
  const bridge = new BridgeRunner(tabManager, ghostManager)

  // CDP -> Integrated: copy captured cookies from Ghost/official Chrome into the shared Electron partition.
  ghostManager.setOnCookiesCaptured(async (input, cookies, authenticated) => {
    let imported = 0
    if (cookies.length > 0) {
      imported = await tabManager.importCdpCookiesIntoTabSession(
        input.accountId,
        cookies,
        input.targetUrl
      )
    }
    if (authenticated) {
      await tabManager.markTabSessionSynced(input.accountId, { cdpJumpEstablished: true })
      if (imported > 0) {
        await tabManager.reloadTabsForProfile(input.profileId)
      }
    }
  })

  // Strict CDP -> Electron: never push Electron cookies over a group that has trusted CDP auth.
  tabManager.setOnTabAuthObserved((info) => {
    if (tabManager.hasGroupCdpAuth(info.profileId)) return
    void ghostManager.pushCookiesToGroupProfile(info).catch(() => {})
  })

  ipcMain.handle(IPC_CHANNELS.ADAPTERS_LIST, async (): Promise<AdaptersListResultDto> => {
    return tabManager.getAdapters()
  })

  ipcMain.handle(
    IPC_CHANNELS.ADAPTERS_SAVE_CUSTOM,
    async (_event, input: CreateCustomAdapterInputDto): Promise<SiteAdapterDto> => {
      return tabManager.saveCustomAdapterConfig(input)
    }
  )

  ipcMain.handle(IPC_CHANNELS.TABS_LIST, async (): Promise<TabsSnapshotDto> => {
    return tabManager.listTabs()
  })

  ipcMain.handle(
    IPC_CHANNELS.TABS_CREATE,
    async (_event, input: CreateTabInputDto): Promise<TabsSnapshotDto> => {
      return tabManager.createTab(input)
    }
  )

  ipcMain.handle(IPC_CHANNELS.PROFILES_LIST, async (): Promise<AccountProfileDto[]> => {
    return tabManager.listProfiles()
  })

  ipcMain.handle(
    IPC_CHANNELS.PROFILES_CREATE,
    async (_event, label: string): Promise<TabsSnapshotDto> => {
      return tabManager.createProfile(label)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.PROFILES_DELETE,
    async (_event, profileId: string): Promise<TabsSnapshotDto> => {
      const before = await tabManager.listTabs()
      const deletedTabIds = before.tabs
        .filter((t) => t.profileId === profileId)
        .map((t) => t.id)
      await ghostManager.purgeProfileDir(profileId)
      const snapshot = await tabManager.deleteProfile(profileId)
      await removeEngineControlsKeys(deletedTabIds.map((id) => `tab:${id}`))
      return snapshot
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.TABS_SET_PROFILE,
    async (_event, tabId: string, profileId: string): Promise<TabsSnapshotDto> => {
      ghostManager.forgetAccount(tabId)
      return tabManager.setTabProfile(tabId, profileId)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.TABS_DISMISS_SESSION_WARNING,
    async (_event, tabId: string): Promise<TabsSnapshotDto> => {
      return tabManager.dismissSessionExpiryWarning(tabId)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.TABS_CONTINUE_GOOGLE_LOGIN,
    async (_event, tabId: string, authUrl: string, isPopup: boolean): Promise<void> => {
      await tabManager.allowGoogleLoginInTab(tabId, authUrl, isPopup)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.PROFILES_RENAME,
    async (_event, profileId: string, label: string): Promise<TabsSnapshotDto> => {
      return tabManager.renameProfile(profileId, label)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.TABS_UPDATE,
    async (_event, input: UpdateTabInputDto): Promise<TabsSnapshotDto> => {
      const before = await tabManager.listTabs()
      const previous = before.tabs.find((t) => t.id === input.tabId)
      const snapshot = await tabManager.updateTab(input)
      if (input.profileId && previous && previous.profileId !== input.profileId) {
        ghostManager.forgetAccount(input.tabId)
      }
      return snapshot
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.TABS_ACTIVATE,
    async (_event, tabId: string): Promise<TabsSnapshotDto> => {
      return tabManager.activateTab(tabId)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.TABS_HIBERNATE,
    async (_event, tabId: string): Promise<TabsSnapshotDto> => {
      return tabManager.hibernateTab(tabId)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.TABS_CLOSE,
    async (_event, tabId: string): Promise<TabsSnapshotDto> => {
      const before = await tabManager.listTabs()
      const target = before.tabs.find((t) => t.id === tabId)
      const isShared = target
        ? before.tabs.some((t) => t.id !== tabId && t.partition === target.partition)
        : false
      await ghostManager.purgeTabData(tabId, target?.profileId, !isShared)
      const snapshot = await tabManager.closeTab(tabId)
      await removeEngineControlsKeys([`tab:${tabId}`])
      return snapshot
    }
  )

  ipcMain.handle(IPC_CHANNELS.TABS_RELOAD, async (_event, tabId: string): Promise<void> => {
    await tabManager.reloadTab(tabId)
  })

  ipcMain.handle(IPC_CHANNELS.TABS_NAV_BACK, async (_event, tabId: string): Promise<void> => {
    await tabManager.navBackTab(tabId)
  })

  ipcMain.handle(IPC_CHANNELS.TABS_NAV_FORWARD, async (_event, tabId: string): Promise<void> => {
    await tabManager.navForwardTab(tabId)
  })

  ipcMain.handle(
    IPC_CHANNELS.TABS_SET_VIEWPORT,
    async (_event, bounds: TabViewportBoundsDto): Promise<void> => {
      await tabManager.setViewport(bounds)
    }
  )

  ipcMain.handle(IPC_CHANNELS.TABS_OPEN_EXTERNAL, async (_event, tabId: string): Promise<void> => {
    await tabManager.openExternal(tabId)
  })

  ipcMain.handle(IPC_CHANNELS.TABS_TOGGLE_DEVTOOLS, async (_event, tabId?: string): Promise<void> => {
    await tabManager.toggleDevTools(tabId)
  })

  ipcMain.handle(IPC_CHANNELS.TABS_SET_BACKGROUND, async (_event, hexColor: string): Promise<void> => {
    if (typeof hexColor === 'string') tabManager.setBackgroundColor(hexColor)
  })

  ipcMain.handle(
    IPC_CHANNELS.CDP_LAUNCH_CHROME,
    async (
      _event,
      initialUrl = 'https://aistudio.google.com/prompts/new_chat',
      port = 9222
    ): Promise<{ executable: string; port: number }> => {
      const profileDir = path.join(app.getPath('userData'), 'chrome-cdp-profile')
      const { executable } = await launchSystemChromeForCdp(port, profileDir, initialUrl)
      return { executable, port }
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.CDP_LIST_TARGETS,
    async (_event, port = 9222): Promise<CdpTargetDto[]> => {
      const list = await listCdpTargets(port)
      return list.map((t) => ({
        id: t.id,
        title: t.title,
        url: t.url,
        webSocketDebuggerUrl: t.webSocketDebuggerUrl
      }))
    }
  )

  ipcMain.handle(IPC_CHANNELS.GHOST_STATUS, async (): Promise<GhostTargetStatusDto[]> => {
    return ghostManager.listStatuses()
  })

  ipcMain.handle(
    IPC_CHANNELS.GHOST_SYNC_TAB,
    async (_event, tabId: string): Promise<GhostTargetStatusDto> => {
      const info = await tabManager.getTabSessionInfo(tabId)
      return ghostManager.syncTab({
        accountId: info.id,
        profileId: info.profileId,
        adapterId: info.adapter.id,
        label: info.label,
        partition: info.partition,
        targetUrl: info.adapter.url
      })
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.GHOST_LOGIN_TAB,
    async (_event, tabId: string): Promise<GhostTargetStatusDto> => {
      const info = await tabManager.getTabSessionInfo(tabId)
      return ghostManager.launchLoginWindow({
        accountId: info.id,
        profileId: info.profileId,
        adapterId: info.adapter.id,
        label: info.label,
        partition: info.partition,
        targetUrl: info.adapter.url
      })
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.GHOST_STOP_TAB,
    async (_event, tabId: string): Promise<GhostTargetStatusDto[]> => {
      ghostManager.stopAccount(tabId)
      return ghostManager.listStatuses()
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.BRIDGE_SEND_PROMPT,
    async (_event, input: BridgeSendInputDto): Promise<BridgeSendResultDto> => {
      return bridge.sendPrompt(input)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.BRIDGE_CAPTURE_STAGE,
    async (
      _event,
      target: BridgeTarget,
      options?: BridgeCaptureOptionsDto
    ): Promise<BridgeCaptureResultDto> => {
      return bridge.captureAndStage(target, options)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.BRIDGE_PARSE_TEXT_STAGE,
    async (_event, rawText: string, source?: string): Promise<BridgeCaptureResultDto> => {
      return bridge.processTextIntoWorkspace(rawText, source)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.ENGINE_CONTROLS_GET_ALL,
    async (): Promise<Record<string, EngineControlValuesDto>> => {
      return readEngineControlsMap()
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.ENGINE_CONTROLS_SET,
    async (
      _event,
      engineKey: string,
      values: EngineControlValuesDto
    ): Promise<Record<string, EngineControlValuesDto>> => {
      const key = String(engineKey ?? '').trim()
      if (!key) throw new Error('engineKey is required.')
      const all = await readEngineControlsMap()
      all[key] = { ...(all[key] ?? {}), ...(values ?? {}) }
      await writeEngineControlsMap(all)
      return all
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.ENGINE_CONTROLS_APPLY,
    async (
      _event,
      input: { engineKey: string; target: BridgeTarget; values: EngineControlValuesDto }
    ): Promise<ApplyEngineControlsResultDto> => {
      const key = String(input?.engineKey ?? '').trim()
      if (key) {
        const all = await readEngineControlsMap()
        all[key] = { ...(all[key] ?? {}), ...(input.values ?? {}) }
        await writeEngineControlsMap(all)
      }
      try {
        return await bridge.applyControlsToTarget(input.target, input.values ?? {})
      } catch (err: unknown) {
        return {
          ok: false,
          applied: [],
          skipped: [],
          reason: err instanceof Error ? err.message : 'Failed to apply controls to live target.'
        }
      }
    }
  )
}
