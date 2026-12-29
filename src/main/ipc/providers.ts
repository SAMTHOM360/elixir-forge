import { app, ipcMain, safeStorage } from 'electron'
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { runApiAgentTurn } from '@core/api-agent'
import {
  ApiRouter,
  normalizeBaseUrl,
  PROVIDER_PRESETS,
  redactApiKey,
  type ProviderConfig,
  type ProviderPresetId
} from '@core/api-router'
import {
  IPC_CHANNELS,
  type ApiAgentRunInputDto,
  type ApiAgentRunResultDto,
  type ApiCompleteInputDto,
  type ApiCompletionResultDto,
  type ProviderListResultDto,
  type ProviderPublicDto,
  type SaveProviderInputDto
} from '@shared/ipc'
import { getSharedMcpManager } from './mcp'
import { getSharedMemoryStore } from './memory'
import { getSharedCheckpointStore, getSharedStagingQueue } from './staging'
import { getActiveWorkspaceRoot } from './workspace'
import {
  getEditExecutionMode,
  getSharedToolRegistry,
  manageTerminalSession,
  runSafeWorkspaceCommand,
  runTerminalSessionCommand
} from '../tool-runtime'

interface StoredProviderRecord {
  id: string
  name: string
  preset: ProviderPresetId
  baseUrl: string
  model: string
  encryptedKey: string
  enabled: boolean
  priority: number
  timeoutMs?: number
  requiresKey: boolean
}

const router = new ApiRouter()
const activeAgentRuns = new Map<string, AbortController>()

function getStorePath(): string {
  return path.join(app.getPath('userData'), 'providers.json')
}

function isEncryptionAvailable(): boolean {
  try {
    return safeStorage.isEncryptionAvailable()
  } catch {
    return false
  }
}

function encryptKey(plain: string): string {
  const trimmed = plain.trim()
  if (!trimmed) return ''
  if (isEncryptionAvailable()) {
    return `enc:${safeStorage.encryptString(trimmed).toString('base64')}`
  }
  return `plain:${trimmed}`
}

function decryptKey(stored: string): string {
  if (!stored) return ''
  if (stored.startsWith('enc:')) {
    if (!isEncryptionAvailable()) return ''
    try {
      return safeStorage.decryptString(Buffer.from(stored.slice(4), 'base64'))
    } catch {
      return ''
    }
  }
  if (stored.startsWith('plain:')) return stored.slice(6)
  return stored
}

function makeId(): string {
  return `prov-${randomBytes(4).toString('hex')}`
}

async function readRecords(): Promise<StoredProviderRecord[]> {
  try {
    const raw = await readFile(getStorePath(), 'utf8')
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is StoredProviderRecord => {
      return Boolean(item && typeof item === 'object' && typeof (item as StoredProviderRecord).id === 'string')
    })
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException)?.code
    if (code === 'ENOENT') {
      return [
        {
          id: 'preset-omniroute',
          name: 'OmniRoute (Local)',
          preset: 'omniroute',
          baseUrl: 'http://127.0.0.1:20128/v1',
          model: 'auto',
          encryptedKey: '',
          enabled: false,
          priority: 1,
          timeoutMs: 25000,
          requiresKey: false
        }
      ]
    }
    throw err
  }
}

async function writeRecords(records: StoredProviderRecord[]): Promise<void> {
  const target = getStorePath()
  await mkdir(path.dirname(target), { recursive: true })
  const tmp = `${target}.${randomBytes(4).toString('hex')}.tmp`
  await writeFile(tmp, JSON.stringify(records, null, 2), { encoding: 'utf8', mode: 0o600 })
  await rename(tmp, target)
}

function toRuntimeConfigs(records: StoredProviderRecord[]): ProviderConfig[] {
  return records
    .map((r) => ({
      id: r.id,
      name: r.name,
      preset: r.preset,
      baseUrl: r.baseUrl,
      model: r.model,
      apiKey: decryptKey(r.encryptedKey),
      enabled: r.enabled,
      priority: r.priority,
      timeoutMs: r.timeoutMs,
      requiresKey: r.requiresKey
    }))
    .sort((a, b) => a.priority - b.priority)
}

function toPublicResult(records: StoredProviderRecord[]): ProviderListResultDto {
  const usageMap = new Map(router.getUsageSnapshot().map((u) => [u.providerId, u]))
  const providers: ProviderPublicDto[] = [...records]
    .sort((a, b) => a.priority - b.priority)
    .map((r) => {
      const plainKey = decryptKey(r.encryptedKey)
      return {
        id: r.id,
        name: r.name,
        preset: r.preset,
        baseUrl: r.baseUrl,
        model: r.model,
        enabled: r.enabled,
        priority: r.priority,
        timeoutMs: r.timeoutMs,
        requiresKey: r.requiresKey,
        hasApiKey: Boolean(plainKey),
        apiKeyPreview: redactApiKey(plainKey),
        usage: usageMap.get(r.id)
      }
    })
  return {
    providers,
    presets: PROVIDER_PRESETS.map((p) => ({ ...p })),
    encryptionAvailable: isEncryptionAvailable()
  }
}

export function getSharedApiRouter(): ApiRouter {
  return router
}

export async function getRuntimeProviderConfigs(): Promise<ProviderConfig[]> {
  const records = await readRecords()
  return toRuntimeConfigs(records)
}

export function registerProviderIpcHandlers(): void {
  ipcMain.handle(IPC_CHANNELS.PROVIDERS_LIST, async (): Promise<ProviderListResultDto> => {
    const records = await readRecords()
    return toPublicResult(records)
  })

  ipcMain.handle(
    IPC_CHANNELS.PROVIDERS_SAVE,
    async (_event, input: SaveProviderInputDto): Promise<ProviderListResultDto> => {
      const name = (input?.name ?? '').trim()
      const model = (input?.model ?? '').trim()
      if (!name) throw new Error('Provider name is required.')
      if (!model) throw new Error('Model name is required.')
      const baseUrl = normalizeBaseUrl(input?.baseUrl ?? '')
      const preset: ProviderPresetId = input.preset ?? 'custom'
      const presetMeta = PROVIDER_PRESETS.find((p) => p.id === preset)
      const requiresKey = input.requiresKey ?? presetMeta?.requiresKey ?? false

      const records = await readRecords()
      const existingIdx = input.id ? records.findIndex((r) => r.id === input.id) : -1
      const prevKey = existingIdx >= 0 ? records[existingIdx].encryptedKey : ''
      const nextKey = input.clearApiKey
        ? ''
        : input.apiKey && input.apiKey.trim()
          ? encryptKey(input.apiKey)
          : prevKey

      const record: StoredProviderRecord = {
        id: existingIdx >= 0 ? records[existingIdx].id : makeId(),
        name,
        preset,
        baseUrl,
        model,
        encryptedKey: nextKey,
        enabled: Boolean(input.enabled),
        priority: Number.isFinite(input.priority) ? input.priority : records.length + 1,
        timeoutMs: input.timeoutMs,
        requiresKey
      }

      if (existingIdx >= 0) records[existingIdx] = record
      else records.push(record)

      await writeRecords(records)
      return toPublicResult(records)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.PROVIDERS_DELETE,
    async (_event, id: string): Promise<ProviderListResultDto> => {
      const records = await readRecords()
      const filtered = records.filter((r) => r.id !== id)
      await writeRecords(filtered)
      return toPublicResult(filtered)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.PROVIDERS_TEST,
    async (_event, id: string): Promise<ApiCompletionResultDto> => {
      const configs = await getRuntimeProviderConfigs()
      const target = configs.find((c) => c.id === id)
      if (!target) {
        return {
          ok: false,
          content: '',
          attempts: [],
          error: `Provider not found: ${id}`
        }
      }
      return router.testProvider(target)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.PROVIDERS_LIST_MODELS,
    async (
      _event,
      input: { id?: string; baseUrl: string; apiKey?: string }
    ): Promise<{ ok: boolean; models: string[]; error?: string }> => {
      let apiKey = (input?.apiKey ?? '').trim()
      if (!apiKey && input?.id) {
        const configs = await getRuntimeProviderConfigs()
        apiKey = configs.find((c) => c.id === input.id)?.apiKey ?? ''
      }
      return router.listModels({
        id: input?.id || 'probe',
        name: 'probe',
        preset: 'custom',
        baseUrl: input?.baseUrl ?? '',
        model: 'probe',
        apiKey,
        enabled: true,
        priority: 0
      })
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.PROVIDERS_COMPLETE,
    async (_event, input: ApiCompleteInputDto): Promise<ApiCompletionResultDto> => {
      const configs = await getRuntimeProviderConfigs()
      return router.complete(input, configs)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.PROVIDERS_COMPRESS_BRIEF,
    async (_event, rawBrief: string, targetTokens?: number): Promise<ApiCompletionResultDto> => {
      const configs = await getRuntimeProviderConfigs()
      return router.compressHandoffBrief(rawBrief, configs, targetTokens)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.PROVIDERS_RUN_AGENT,
    async (event, input: ApiAgentRunInputDto): Promise<ApiAgentRunResultDto> => {
      const runId = input?.runId || makeId()
      const controller = new AbortController()
      activeAgentRuns.set(runId, controller)
      try {
        const rawConfigs = await getRuntimeProviderConfigs()
        const modelOverride = input?.modelOverride?.trim()
        const configs = modelOverride
          ? rawConfigs.map((c) =>
              input?.preferredProviderId && c.id === input.preferredProviderId
                ? { ...c, model: modelOverride }
                : c
            )
          : rawConfigs
        const rootDir = getActiveWorkspaceRoot()
        return await runApiAgentTurn({
          router,
          providers: configs,
          rootDir,
          history: Array.isArray(input?.history) ? input.history : [],
          userPrompt: input?.userPrompt ?? '',
          contextItems: input?.contextItems,
          attachmentPaths: input?.attachmentPaths,
          includeMemory: input?.includeMemory,
          preferredProviderId: input?.preferredProviderId,
          temperature: input?.temperature,
          systemPrompt: input?.systemPrompt,
          maxSteps: input?.maxSteps,
          signal: controller.signal,
          registry: getSharedToolRegistry(),
          staging: getSharedStagingQueue(),
          checkpoints: getSharedCheckpointStore(),
          memory: getSharedMemoryStore(),
          editMode: getEditExecutionMode(),
          executeCommand: rootDir ? (args) => runSafeWorkspaceCommand(rootDir, args) : undefined,
          runInTerminal: rootDir ? (args) => runTerminalSessionCommand(rootDir, args) : undefined,
          terminalSession: rootDir ? (args) => manageTerminalSession(args) : undefined,
          isMcpApprovalRequired: (fullName) => getSharedMcpManager().isToolApprovalRequired(fullName),
          onEvent: (ev) => {
            if (!event.sender.isDestroyed()) {
              event.sender.send(IPC_CHANNELS.PROVIDERS_AGENT_EVENT, { ...ev, runId })
            }
          }
        })
      } finally {
        activeAgentRuns.delete(runId)
      }
    }
  )

  ipcMain.handle(IPC_CHANNELS.PROVIDERS_ABORT_AGENT, (_event, runId: string): boolean => {
    const ctrl = activeAgentRuns.get(runId)
    if (!ctrl) return false
    ctrl.abort()
    activeAgentRuns.delete(runId)
    return true
  })
}
