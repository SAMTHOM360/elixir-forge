import { ipcMain } from 'electron'
import {
  IPC_CHANNELS,
  type AdaptersListResultDto,
  type CreateCustomAdapterInputDto,
  type CreateTabInputDto,
  type SiteAdapterDto,
  type TabsSnapshotDto,
  type TabViewportBoundsDto
} from '@shared/ipc'
import type { TabManager } from '../tabs/tab-manager'

export function registerTabIpcHandlers(tabManager: TabManager): void {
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
      return tabManager.closeTab(tabId)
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
}
