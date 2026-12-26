import { app, ipcMain } from 'electron'
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  McpClientManager,
  validateMcpServerConfig,
  type McpServerConfig
} from '@core/mcp-client'
import { loadSkills } from '@core/skills-loader'
import {
  IPC_CHANNELS,
  type McpListResultDto,
  type McpServerPublicDto,
  type McpTestResultDto,
  type SaveMcpServerInputDto,
  type SkillDescriptorDto
} from '@shared/ipc'
import { getSharedToolRegistry } from '../tool-runtime'
import { getActiveWorkspaceRoot } from './workspace'

const sharedMcpManager = new McpClientManager()

export function getSharedMcpManager(): McpClientManager {
  return sharedMcpManager
}

export async function disposeAllMcpClients(): Promise<void> {
  await sharedMcpManager.disposeAll()
}

function getStorePath(): string {
  return path.join(app.getPath('userData'), 'mcp.json')
}

async function readConfigs(): Promise<McpServerConfig[]> {
  try {
    const raw = await readFile(getStorePath(), 'utf8')
    const parsed = JSON.parse(raw) as unknown
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { mcpServers?: unknown }).mcpServers)
        ? (parsed as { mcpServers: unknown[] }).mcpServers
        : parsed && typeof parsed === 'object' && (parsed as { mcpServers?: unknown }).mcpServers && typeof (parsed as { mcpServers: unknown }).mcpServers === 'object'
          ? Object.entries((parsed as { mcpServers: Record<string, unknown> }).mcpServers).map(([id, val]) => {
              const entry = (val && typeof val === 'object' ? val : {}) as Record<string, unknown>
              const transport =
                entry.transport === 'http' || entry.transport === 'sse' || entry.transport === 'stdio'
                  ? entry.transport
                  : typeof entry.url === 'string' && entry.url.trim()
                    ? 'http'
                    : 'stdio'
              return { id, name: id, transport, enabled: true, ...entry }
            })
          : []
    const configs: McpServerConfig[] = []
    for (const item of list) {
      try {
        configs.push(validateMcpServerConfig(item))
      } catch {
        // Skip malformed entries cleanly.
      }
    }
    return configs
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException)?.code
    if (code === 'ENOENT') return []
    throw err
  }
}

async function writeConfigs(configs: McpServerConfig[]): Promise<void> {
  const target = getStorePath()
  await mkdir(path.dirname(target), { recursive: true })
  const tmp = `${target}.${randomBytes(4).toString('hex')}.tmp`
  await writeFile(tmp, JSON.stringify({ mcpServers: configs }, null, 2), {
    encoding: 'utf8',
    mode: 0o600
  })
  await rename(tmp, target)
}

function toPublicDto(cfg: McpServerConfig): McpServerPublicDto {
  return {
    id: cfg.id,
    name: cfg.name,
    transport: cfg.transport,
    enabled: cfg.enabled,
    ...(cfg.command !== undefined ? { command: cfg.command } : {}),
    ...(cfg.args !== undefined ? { args: cfg.args } : {}),
    ...(cfg.env ? { envKeys: Object.keys(cfg.env) } : {}),
    ...(cfg.url !== undefined ? { url: cfg.url } : {}),
    ...(cfg.headers ? { headerKeys: Object.keys(cfg.headers) } : {}),
    requireApproval: cfg.requireApproval !== false,
    ...(cfg.timeoutMs !== undefined ? { timeoutMs: cfg.timeoutMs } : {})
  }
}

async function syncAndBuildResult(configs: McpServerConfig[]): Promise<McpListResultDto> {
  const statuses = await sharedMcpManager.syncServers(configs, getSharedToolRegistry())
  return {
    servers: configs.map(toPublicDto),
    statuses
  }
}

export async function syncConfiguredMcpServers(): Promise<McpListResultDto> {
  const configs = await readConfigs()
  return syncAndBuildResult(configs)
}

export function registerMcpIpcHandlers(): void {
  ipcMain.handle(IPC_CHANNELS.MCP_LIST, async (): Promise<McpListResultDto> => {
    const configs = await readConfigs()
    return {
      servers: configs.map(toPublicDto),
      statuses: sharedMcpManager.getStatuses()
    }
  })

  ipcMain.handle(
    IPC_CHANNELS.MCP_SAVE,
    async (_event, input: SaveMcpServerInputDto): Promise<McpListResultDto> => {
      const configs = await readConfigs()
      const existingIdx = configs.findIndex((c) => c.id === input?.id?.trim().toLowerCase())
      const prev = existingIdx >= 0 ? configs[existingIdx] : undefined

      const mergedEnv =
        input.preserveSecrets && prev?.env
          ? { ...prev.env, ...(input.env ?? {}) }
          : (input.env ?? {})
      const mergedHeaders =
        input.preserveSecrets && prev?.headers
          ? { ...prev.headers, ...(input.headers ?? {}) }
          : (input.headers ?? {})

      const validated = validateMcpServerConfig({
        ...input,
        env: mergedEnv,
        headers: mergedHeaders
      })

      if (existingIdx >= 0) configs[existingIdx] = validated
      else configs.push(validated)

      await writeConfigs(configs)
      return syncAndBuildResult(configs)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.MCP_DELETE,
    async (_event, id: string): Promise<McpListResultDto> => {
      const configs = await readConfigs()
      const filtered = configs.filter((c) => c.id !== id)
      await writeConfigs(filtered)
      return syncAndBuildResult(filtered)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.MCP_TOGGLE,
    async (_event, id: string, enabled: boolean): Promise<McpListResultDto> => {
      const configs = await readConfigs()
      const idx = configs.findIndex((c) => c.id === id)
      if (idx < 0) throw new Error(`MCP server not found: "${id}"`) 
      configs[idx] = { ...configs[idx], enabled: Boolean(enabled) }
      await writeConfigs(configs)
      return syncAndBuildResult(configs)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.MCP_TEST,
    async (
      _event,
      input: { id?: string; config?: SaveMcpServerInputDto }
    ): Promise<McpTestResultDto> => {
      const configs = await readConfigs()
      if (input?.config) {
        const prev = configs.find((c) => c.id === input.config!.id.trim().toLowerCase())
        const validated = validateMcpServerConfig({
          ...input.config,
          env: input.config.preserveSecrets && prev?.env ? { ...prev.env, ...(input.config.env ?? {}) } : input.config.env,
          headers:
            input.config.preserveSecrets && prev?.headers
              ? { ...prev.headers, ...(input.config.headers ?? {}) }
              : input.config.headers
        })
        return sharedMcpManager.testServer(validated)
      }
      const existing = configs.find((c) => c.id === input?.id)
      if (!existing) {
        return { ok: false, toolCount: 0, tools: [], error: `MCP server not found: ${input?.id}` }
      }
      return sharedMcpManager.testServer(existing)
    }
  )

  ipcMain.handle(IPC_CHANNELS.MCP_REFRESH, async (): Promise<McpListResultDto> => {
    return syncConfiguredMcpServers()
  })

  ipcMain.handle(IPC_CHANNELS.SKILLS_LIST, async (): Promise<SkillDescriptorDto[]> => {
    return loadSkills(getActiveWorkspaceRoot())
  })
}
