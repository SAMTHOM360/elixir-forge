import { app, BrowserWindow, ipcMain, shell } from 'electron'
import { join } from 'node:path'
import { IPC_CHANNELS, type AppInfo } from '@shared/ipc'
import { disposeAllMcpClients, registerMcpIpcHandlers, syncConfiguredMcpServers } from './ipc/mcp'
import { registerMemoryIpcHandlers } from './ipc/memory'
import { registerProviderIpcHandlers } from './ipc/providers'
import { registerTerminalIpcHandlers } from './ipc/terminal'
import { registerWorkspaceIpcHandlers } from './ipc/workspace'
import { clearStagingForWorkspaceSwitch, registerStagingIpcHandlers } from './ipc/staging'
import { registerTabIpcHandlers } from './ipc/tabs'
import { disposeSharedBrainManager, initSharedBrainManager } from './brain-manager'
import { disposeAllTerminalSessions } from './terminal/sessions'
import { registerToolIpcHandlers } from './tool-runtime'
import { GhostCdpManager } from './tabs/ghost-cdp-manager'
import { TabManager } from './tabs/tab-manager'

let mainWindow: BrowserWindow | null = null
const tabManager = new TabManager(() => mainWindow)
const ghostManager = new GhostCdpManager((statuses) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(IPC_CHANNELS.GHOST_STATE_CHANGED, statuses)
  }
})

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1360,
    height: 840,
    minWidth: 960,
    minHeight: 620,
    show: false,
    backgroundColor: '#0b0e14',
    title: 'ElixirForge',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  win.on('ready-to-show', () => {
    win.show()
  })

  win.on('closed', () => {
    tabManager.disposeAll()
    if (mainWindow === win) mainWindow = null
  })

  // Prevent embedded navigation from hijacking the IDE shell
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      void shell.openExternal(url)
    }
    return { action: 'deny' }
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && devUrl) {
    void win.loadURL(devUrl)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return win
}

function registerIpcHandlers(): void {
  ipcMain.handle(IPC_CHANNELS.APP_GET_INFO, (): AppInfo => {
    return {
      name: 'ElixirForge',
      version: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node
    }
  })
}

app.whenReady().then(() => {
  const brainManager = initSharedBrainManager(() => mainWindow)
  registerIpcHandlers()
  registerWorkspaceIpcHandlers(() => mainWindow, async (newRootReal) => {
    clearStagingForWorkspaceSwitch()
    disposeAllTerminalSessions()
    try {
      await brainManager.openWorkspace(newRootReal)
    } catch (err) {
      process.stderr.write(
        `[ElixirBrain] Failed to open workspace brain: ${err instanceof Error ? err.message : String(err)}\n`
      )
    }
  })
  registerStagingIpcHandlers()
  registerMemoryIpcHandlers()
  registerProviderIpcHandlers()
  registerTerminalIpcHandlers()
  registerToolIpcHandlers()
  registerMcpIpcHandlers()
  registerTabIpcHandlers(tabManager, ghostManager)
  void syncConfiguredMcpServers().catch(() => {})
  mainWindow = createMainWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createMainWindow()
    }
  })
})

app.on('before-quit', () => {
  ghostManager.disposeAll()
  disposeAllTerminalSessions()
  void disposeSharedBrainManager().catch(() => {})
  void disposeAllMcpClients().catch(() => {})
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
