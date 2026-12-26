import { spawn, type ChildProcess } from 'node:child_process'
import type { ToolDescriptor } from './tool-protocol'
import type { ToolRegistry } from './tool-registry'

export type McpTransportType = 'stdio' | 'http' | 'sse'

export interface McpServerConfig {
  id: string
  name: string
  transport: McpTransportType
  enabled: boolean
  command?: string
  args?: string[]
  env?: Record<string, string>
  url?: string
  headers?: Record<string, string>
  requireApproval?: boolean
  timeoutMs?: number
}

export interface McpRemoteTool {
  name: string
  description?: string
  inputSchema?: Record<string, unknown>
  annotations?: {
    readOnlyHint?: boolean
    idempotentHint?: boolean
    destructiveHint?: boolean
  }
}

export interface McpServerStatus {
  id: string
  name: string
  transport: McpTransportType
  enabled: boolean
  status: 'disconnected' | 'connected' | 'error'
  toolCount: number
  tools: string[]
  error?: string
}

export interface McpTestResult {
  ok: boolean
  toolCount: number
  tools: string[]
  error?: string
}

interface JsonRpcResponse {
  jsonrpc?: string
  id?: number | string | null
  result?: unknown
  error?: { code?: number; message?: string; data?: unknown }
}

const SAFE_SERVER_ID_RE = /^[a-z0-9][a-z0-9-_]{0,47}$/
const RESERVED_SERVER_IDS = new Set(['filesystem', 'command', 'internal'])
const DEFAULT_MCP_TIMEOUT_MS = 15_000

export class McpValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'McpValidationError'
  }
}

export function validateMcpServerConfig(raw: unknown): McpServerConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new McpValidationError('MCP server config must be an object.')
  }
  const obj = raw as Record<string, unknown>
  const id = typeof obj.id === 'string' ? obj.id.trim().toLowerCase() : ''
  if (!SAFE_SERVER_ID_RE.test(id)) {
    throw new McpValidationError('Server id must match /^[a-z0-9][a-z0-9-_]{0,47}$/.')
  }
  if (RESERVED_SERVER_IDS.has(id)) {
    throw new McpValidationError(`Server id "${id}" is reserved and cannot be used.`)
  }

  const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : id
  const transport = obj.transport
  if (transport !== 'stdio' && transport !== 'http' && transport !== 'sse') {
    throw new McpValidationError('transport must be "stdio", "http", or "sse".')
  }

  const enabled = typeof obj.enabled === 'boolean' ? obj.enabled : true
  const requireApproval = typeof obj.requireApproval === 'boolean' ? obj.requireApproval : true
  const rawTimeout = typeof obj.timeoutMs === 'number' && Number.isFinite(obj.timeoutMs)
    ? obj.timeoutMs
    : DEFAULT_MCP_TIMEOUT_MS
  const timeoutMs = Math.max(1000, Math.min(Math.floor(rawTimeout), 60_000))

  if (transport === 'stdio') {
    const command = typeof obj.command === 'string' ? obj.command.trim() : ''
    if (!command) {
      throw new McpValidationError('stdio MCP servers require a non-empty command.')
    }
    const args = Array.isArray(obj.args)
      ? obj.args.map((a) => String(a))
      : []
    const env: Record<string, string> = {}
    if (obj.env && typeof obj.env === 'object' && !Array.isArray(obj.env)) {
      for (const [k, v] of Object.entries(obj.env as Record<string, unknown>)) {
        if (k.trim() && v !== undefined && v !== null) {
          env[k.trim()] = String(v)
        }
      }
    }
    return {
      id,
      name,
      transport,
      enabled,
      command,
      args,
      env,
      requireApproval,
      timeoutMs
    }
  }

  const rawUrl = typeof obj.url === 'string' ? obj.url.trim() : ''
  let parsedUrl: URL
  try {
    parsedUrl = new URL(rawUrl)
  } catch {
    throw new McpValidationError(`Invalid MCP server URL: "${rawUrl}"`) 
  }
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new McpValidationError(`MCP server URL must use http or https: "${rawUrl}"`) 
  }
  const headers: Record<string, string> = {}
  if (obj.headers && typeof obj.headers === 'object' && !Array.isArray(obj.headers)) {
    for (const [k, v] of Object.entries(obj.headers as Record<string, unknown>)) {
      if (k.trim() && v !== undefined && v !== null) {
        headers[k.trim()] = String(v)
      }
    }
  }
  return {
    id,
    name,
    transport,
    enabled,
    url: parsedUrl.toString(),
    headers,
    requireApproval,
    timeoutMs
  }
}

function formatMcpCallResult(result: unknown): string {
  if (!result || typeof result !== 'object') {
    return result === undefined ? '' : String(result)
  }
  const obj = result as { isError?: boolean; content?: Array<Record<string, unknown>> }
  const parts: string[] = []
  if (Array.isArray(obj.content)) {
    for (const block of obj.content) {
      if (block && typeof block === 'object') {
        if (block.type === 'text' && typeof block.text === 'string') {
          parts.push(block.text)
        } else {
          parts.push(JSON.stringify(block))
        }
      }
    }
  }
  const text = parts.length > 0 ? parts.join('\n') : JSON.stringify(result, null, 2)
  if (obj.isError) {
    throw new Error(text || 'MCP tool returned an error.')
  }
  return text
}

interface McpConnection {
  initialize(): Promise<void>
  listTools(): Promise<McpRemoteTool[]>
  callTool(toolName: string, args: Record<string, unknown>): Promise<string>
  close(): Promise<void>
}

export class StdioMcpConnection implements McpConnection {
  private readonly config: McpServerConfig
  private child: ChildProcess | null = null
  private nextId = 1
  private stdoutBuf = ''
  private stderrTail = ''
  private readonly pending = new Map<
    number,
    {
      resolve: (val: unknown) => void
      reject: (err: Error) => void
      timer: ReturnType<typeof setTimeout>
    }
  >()

  constructor(config: McpServerConfig) {
    this.config = config
  }

  private ensureStarted(): ChildProcess {
    if (this.child && !this.child.killed) return this.child
    if (!this.config.command) {
      throw new Error(`MCP stdio server "${this.config.id}" is missing command.`)
    }
    const child = spawn(this.config.command, this.config.args ?? [], {
      env: { ...process.env, ...(this.config.env ?? {}) },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    })
    this.child = child

    child.stdout?.on('data', (chunk: Buffer) => {
      this.stdoutBuf += chunk.toString('utf8')
      const lines = this.stdoutBuf.split(/\r?\n/)
      this.stdoutBuf = lines.pop() ?? ''
      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed) continue
        let msg: JsonRpcResponse
        try {
          msg = JSON.parse(trimmed) as JsonRpcResponse
        } catch {
          continue
        }
        if (typeof msg.id !== 'number') continue
        const waiter = this.pending.get(msg.id)
        if (!waiter) continue
        this.pending.delete(msg.id)
        clearTimeout(waiter.timer)
        if (msg.error) {
          waiter.reject(new Error(msg.error.message || `MCP JSON-RPC error ${msg.error.code ?? ''}`))
        } else {
          waiter.resolve(msg.result)
        }
      }
    })

    child.stderr?.on('data', (chunk: Buffer) => {
      const txt = chunk.toString('utf8')
      this.stderrTail = (this.stderrTail + txt).slice(-1000)
    })

    const rejectAll = (reason: string) => {
      for (const [id, waiter] of this.pending.entries()) {
        clearTimeout(waiter.timer)
        waiter.reject(new Error(reason))
        this.pending.delete(id)
      }
    }

    child.on('error', (err) => {
      this.child = null
      rejectAll(`MCP stdio error (${this.config.id}): ${err.message}`)
    })
    child.on('close', (code) => {
      this.child = null
      const extra = this.stderrTail.trim() ? ` — ${this.stderrTail.trim()}` : ''
      rejectAll(`MCP stdio process exited (${code ?? 'null'})${extra}`)
    })
    return child
  }

  private sendRequest(method: string, params?: Record<string, unknown>): Promise<unknown> {
    const child = this.ensureStarted()
    if (!child.stdin || child.stdin.destroyed || !child.stdin.writable) {
      return Promise.reject(new Error(`MCP stdio stdin unavailable for "${this.config.id}".`))
    }
    const id = this.nextId++
    const timeoutMs = this.config.timeoutMs ?? DEFAULT_MCP_TIMEOUT_MS
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`MCP request "${method}" timed out after ${timeoutMs}ms.`))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      const payload = JSON.stringify({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) })
      child.stdin!.write(`${payload}\n`)
    })
  }

  private sendNotification(method: string, params?: Record<string, unknown>): void {
    if (!this.child?.stdin || this.child.stdin.destroyed || !this.child.stdin.writable) return
    const payload = JSON.stringify({ jsonrpc: '2.0', method, ...(params ? { params } : {}) })
    this.child.stdin.write(`${payload}\n`)
  }

  async initialize(): Promise<void> {
    await this.sendRequest('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'ElixirForge', version: '0.1.0' }
    })
    this.sendNotification('notifications/initialized')
  }

  async listTools(): Promise<McpRemoteTool[]> {
    const res = (await this.sendRequest('tools/list', {})) as { tools?: McpRemoteTool[] } | null
    return Array.isArray(res?.tools) ? res.tools : []
  }

  async callTool(toolName: string, args: Record<string, unknown>): Promise<string> {
    const res = await this.sendRequest('tools/call', { name: toolName, arguments: args })
    return formatMcpCallResult(res)
  }

  async close(): Promise<void> {
    const child = this.child
    this.child = null
    for (const [id, waiter] of this.pending.entries()) {
      clearTimeout(waiter.timer)
      waiter.reject(new Error(`MCP server "${this.config.id}" closed.`))
      this.pending.delete(id)
    }
    if (!child) return
    try {
      child.stdin?.end()
    } catch {
      // Ignore.
    }
    try {
      child.kill('SIGTERM')
    } catch {
      // Ignore.
    }
  }
}

function parseSseJsonRpc(body: string, targetId: number): JsonRpcResponse | null {
  const lines = body.split(/\r?\n/)
  let lastParsed: JsonRpcResponse | null = null
  for (const line of lines) {
    if (!line.startsWith('data:')) continue
    const data = line.slice(5).trim()
    if (!data || data === '[DONE]') continue
    try {
      const parsed = JSON.parse(data) as JsonRpcResponse
      if (parsed.id === targetId) return parsed
      lastParsed = parsed
    } catch {
      // Ignore non-JSON SSE keepalives/comments.
    }
  }
  return lastParsed
}

export class HttpMcpConnection implements McpConnection {
  private readonly config: McpServerConfig
  private nextId = 1
  private sessionId: string | null = null

  constructor(config: McpServerConfig) {
    this.config = config
  }

  private async postJsonRpc(
    method: string,
    params?: Record<string, unknown>,
    isNotification = false
  ): Promise<unknown> {
    if (!this.config.url) {
      throw new Error(`MCP HTTP server "${this.config.id}" is missing url.`)
    }
    const id = isNotification ? undefined : this.nextId++
    const timeoutMs = this.config.timeoutMs ?? DEFAULT_MCP_TIMEOUT_MS
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...(this.config.headers ?? {})
    }
    if (this.sessionId) {
      headers['mcp-session-id'] = this.sessionId
    }

    try {
      const res = await fetch(this.config.url, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          jsonrpc: '2.0',
          ...(id !== undefined ? { id } : {}),
          method,
          ...(params ? { params } : {})
        }),
        signal: controller.signal
      })

      const newSid = res.headers.get('mcp-session-id')
      if (newSid) this.sessionId = newSid

      if (!res.ok) {
        const errBody = await res.text().catch(() => '')
        throw new Error(`MCP HTTP ${res.status}: ${errBody.slice(0, 200) || res.statusText}`)
      }
      if (isNotification || res.status === 202 || res.status === 204) {
        return undefined
      }

      const contentType = (res.headers.get('content-type') || '').toLowerCase()
      const rawText = await res.text()
      if (!rawText.trim()) return undefined

      let parsed: JsonRpcResponse | null
      if (contentType.includes('text/event-stream')) {
        parsed = parseSseJsonRpc(rawText, id!)
      } else {
        parsed = JSON.parse(rawText) as JsonRpcResponse
      }
      if (!parsed) {
        throw new Error(`MCP server "${this.config.id}" returned empty response for ${method}.`)
      }
      if (parsed.error) {
        throw new Error(parsed.error.message || `MCP JSON-RPC error ${parsed.error.code ?? ''}`)
      }
      return parsed.result
    } finally {
      clearTimeout(timer)
    }
  }

  async initialize(): Promise<void> {
    await this.postJsonRpc('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'ElixirForge', version: '0.1.0' }
    })
    await this.postJsonRpc('notifications/initialized', undefined, true).catch(() => {})
  }

  async listTools(): Promise<McpRemoteTool[]> {
    const res = (await this.postJsonRpc('tools/list', {})) as { tools?: McpRemoteTool[] } | null
    return Array.isArray(res?.tools) ? res.tools : []
  }

  async callTool(toolName: string, args: Record<string, unknown>): Promise<string> {
    const res = await this.postJsonRpc('tools/call', { name: toolName, arguments: args })
    return formatMcpCallResult(res)
  }

  async close(): Promise<void> {
    this.sessionId = null
  }
}

function createConnection(config: McpServerConfig): McpConnection {
  return config.transport === 'stdio'
    ? new StdioMcpConnection(config)
    : new HttpMcpConnection(config)
}

interface ManagedServerEntry {
  config: McpServerConfig
  connection: McpConnection
  status: 'connected' | 'error'
  tools: McpRemoteTool[]
  error?: string
}

export class McpClientManager {
  private readonly entries = new Map<string, ManagedServerEntry>()
  private lastConfigs: McpServerConfig[] = []
  private readonly approvalRequiredByTool = new Map<string, boolean>()

  isToolApprovalRequired(fullToolName: string): boolean {
    return this.approvalRequiredByTool.get(fullToolName) === true
  }

  getStatuses(): McpServerStatus[] {
    return this.lastConfigs.map((cfg) => {
      const entry = this.entries.get(cfg.id)
      if (!cfg.enabled) {
        return {
          id: cfg.id,
          name: cfg.name,
          transport: cfg.transport,
          enabled: false,
          status: 'disconnected',
          toolCount: 0,
          tools: []
        }
      }
      if (!entry) {
        return {
          id: cfg.id,
          name: cfg.name,
          transport: cfg.transport,
          enabled: true,
          status: 'disconnected',
          toolCount: 0,
          tools: []
        }
      }
      return {
        id: cfg.id,
        name: cfg.name,
        transport: cfg.transport,
        enabled: true,
        status: entry.status,
        toolCount: entry.tools.length,
        tools: entry.tools.map((t) => `${cfg.id}:${t.name}`),
        ...(entry.error ? { error: entry.error } : {})
      }
    })
  }

  async syncServers(configs: McpServerConfig[], registry: ToolRegistry): Promise<McpServerStatus[]> {
    this.lastConfigs = configs
    const keepIds = new Set(configs.filter((c) => c.enabled).map((c) => c.id))

    // Remove disabled or deleted servers first
    for (const [id, entry] of Array.from(this.entries.entries())) {
      if (!keepIds.has(id)) {
        await entry.connection.close().catch(() => {})
        registry.unregisterByServer(id)
        this.entries.delete(id)
        for (const key of Array.from(this.approvalRequiredByTool.keys())) {
          if (key.startsWith(`${id}:`)) this.approvalRequiredByTool.delete(key)
        }
      }
    }

    for (const cfg of configs) {
      if (!cfg.enabled) continue
      const prev = this.entries.get(cfg.id)
      if (prev) {
        await prev.connection.close().catch(() => {})
        registry.unregisterByServer(cfg.id)
        for (const key of Array.from(this.approvalRequiredByTool.keys())) {
          if (key.startsWith(`${cfg.id}:`)) this.approvalRequiredByTool.delete(key)
        }
      }

      const connection = createConnection(cfg)
      try {
        await connection.initialize()
        const tools = await connection.listTools()
        for (const tool of tools) {
          if (!tool?.name || typeof tool.name !== 'string') continue
          const fullName = `${cfg.id}:${tool.name}`
          const readOnly = tool.annotations?.readOnlyHint === true
          const needsApproval = cfg.requireApproval !== false && !readOnly
          this.approvalRequiredByTool.set(fullName, needsApproval)

          const descriptor: ToolDescriptor = {
            server: cfg.id,
            name: fullName,
            description: tool.description || `External MCP tool ${fullName}`,
            inputSchema: tool.inputSchema ?? { type: 'object', properties: {} },
            ...(tool.annotations ? { annotations: tool.annotations } : {})
          }
          registry.register(descriptor, async (args) => connection.callTool(tool.name, args))
        }
        this.entries.set(cfg.id, { config: cfg, connection, status: 'connected', tools })
      } catch (err: unknown) {
        await connection.close().catch(() => {})
        this.entries.set(cfg.id, {
          config: cfg,
          connection,
          status: 'error',
          tools: [],
          error: err instanceof Error ? err.message : String(err)
        })
      }
    }

    return this.getStatuses()
  }

  async testServer(config: McpServerConfig): Promise<McpTestResult> {
    const conn = createConnection(config)
    try {
      await conn.initialize()
      const tools = await conn.listTools()
      const names = tools
        .filter((t) => typeof t?.name === 'string' && t.name.trim())
        .map((t) => `${config.id}:${t.name}`)
      return { ok: true, toolCount: names.length, tools: names }
    } catch (err: unknown) {
      return {
        ok: false,
        toolCount: 0,
        tools: [],
        error: err instanceof Error ? err.message : String(err)
      }
    } finally {
      await conn.close().catch(() => {})
    }
  }

  async callToolByFullName(fullToolName: string, args: Record<string, unknown>): Promise<string> {
    const colon = fullToolName.indexOf(':')
    if (colon <= 0) throw new Error(`Invalid MCP tool name: "${fullToolName}".`)
    const serverId = fullToolName.slice(0, colon)
    const toolName = fullToolName.slice(colon + 1)
    const entry = this.entries.get(serverId)
    if (!entry || entry.status !== 'connected') {
      throw new Error(`MCP server "${serverId}" is not connected.`)
    }
    return entry.connection.callTool(toolName, args)
  }

  async disposeAll(): Promise<void> {
    for (const entry of this.entries.values()) {
      await entry.connection.close().catch(() => {})
    }
    this.entries.clear()
    this.approvalRequiredByTool.clear()
  }
}
