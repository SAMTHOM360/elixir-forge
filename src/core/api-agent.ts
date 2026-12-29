import path from 'node:path'
import type { ApiRouter, ChatMessage, CompletionAttempt, ProviderConfig } from './api-router'
import type { CheckpointStore } from './checkpoints'
import { buildInitPrompt } from './init-prompt'
import { loadSkills, resolveBuiltinSkillFile } from './skills-loader'
import type { MemoryStore } from './memory-store'
import type { StagingQueue } from './staging-queue'
import {
  formatMcpResults,
  isProtocolTemplateCall,
  parseMcpToolCalls,
  type McpResultEnvelope
} from './tool-protocol'
import {
  ToolRegistry,
  type EditExecutionMode,
  type ToolExecutionContext
} from './tool-registry'
import { readTextPreserveEol, sliceContentByLineRanges } from './workspace-jail'

export interface ApiAgentContextItem {
  relPath: string
  lineRange?: string
}

export type ApiAgentStreamEvent =
  | { type: 'status'; step: number; text: string }
  | { type: 'delta'; step: number; delta: string }
  | { type: 'tool'; step: number; summary: string }
  | { type: 'staged'; step: number; paths: string[] }
  | { type: 'error'; step: number; message: string }

export interface RunApiAgentInput {
  router: ApiRouter
  providers: ProviderConfig[]
  rootDir: string | null
  history: ChatMessage[]
  userPrompt: string
  contextItems?: ApiAgentContextItem[]
  attachmentPaths?: string[]
  includeMemory?: boolean
  preferredProviderId?: string
  temperature?: number
  systemPrompt?: string
  maxSteps?: number
  signal?: AbortSignal
  registry?: ToolRegistry
  staging?: StagingQueue
  checkpoints?: CheckpointStore
  memory?: MemoryStore
  editMode?: EditExecutionMode
  executeCommand?: ToolExecutionContext['executeCommand']
  runInTerminal?: ToolExecutionContext['runInTerminal']
  terminalSession?: ToolExecutionContext['terminalSession']
  isMcpApprovalRequired?: (fullToolName: string) => boolean
  onEvent?: (event: ApiAgentStreamEvent) => void
}

export interface RunApiAgentResult {
  ok: boolean
  providerId?: string
  providerName?: string
  model?: string
  finalContent: string
  newMessages: ChatMessage[]
  stagedPaths: string[]
  appliedPaths?: string[]
  readCount: number
  searchCount: number
  steps: number
  attempts: CompletionAttempt[]
  errors: string[]
  error?: string
}

function languageHintFromPath(relPath: string): string {
  const ext = path.posix.extname(relPath).slice(1).toLowerCase()
  const map: Record<string, string> = {
    ts: 'ts',
    tsx: 'tsx',
    js: 'js',
    jsx: 'jsx',
    mjs: 'js',
    cjs: 'js',
    json: 'json',
    md: 'markdown',
    css: 'css',
    html: 'html',
    py: 'python',
    rs: 'rust',
    go: 'go',
    yml: 'yaml',
    yaml: 'yaml',
    sh: 'bash',
    ps1: 'powershell'
  }
  return map[ext] ?? ''
}

async function buildContextPromptPart(
  rootDir: string,
  rawItems: ApiAgentContextItem[]
): Promise<string> {
  if (rawItems.length === 0) return ''
  const deduped = new Map<string, string | undefined>()
  for (const item of rawItems) {
    if (!item?.relPath) continue
    const range = item.lineRange?.trim()
    if (!deduped.has(item.relPath)) {
      deduped.set(item.relPath, range || undefined)
    } else {
      const existing = deduped.get(item.relPath)
      if (!existing || !range) deduped.set(item.relPath, undefined)
      else deduped.set(item.relPath, `${existing}, ${range}`)
    }
  }

  const fileSections: string[] = []
  let hasSliced = false
  for (const [relPath, lineRange] of Array.from(deduped.entries()).slice(0, 40)) {
    try {
      const file = await readTextPreserveEol(rootDir, relPath)
      if (file.sensitive) continue
      const lang = languageHintFromPath(file.relPath)
      const sliced = lineRange ? sliceContentByLineRanges(file.content, lineRange) : null
      const useSlice = Boolean(sliced && sliced.ranges.length > 0)
      if (useSlice) hasSliced = true
      const body = useSlice && sliced ? sliced.sliced : file.content
      const rangeLabel =
        useSlice && sliced
          ? ` (${sliced.ranges.map((r) => `L${r.start}-${r.end}`).join(', ')} of ${sliced.totalLines})`
          : ''
      fileSections.push(`### \`${file.relPath}${rangeLabel}\`\n\`\`${lang}\n${body}\n\`\``)
    } catch {
      // Skip unreadable files.
    }
  }

  if (fileSections.length === 0) return ''
  const rootHeader = `Workspace root: \`${path.basename(rootDir)}\` (this is the jailed root — paths below are exact workspace-relative paths.${hasSliced ? ' Do NOT copy `43: ` line-number prefixes into `edit_file` or `write_file`.' : ''})`
  return `Workspace context:\n${rootHeader}\n\n${fileSections.join('\n\n')}`
}

export async function runApiAgentTurn(input: RunApiAgentInput): Promise<RunApiAgentResult> {
  const maxSteps = Math.max(1, Math.min(input.maxSteps ?? 4, 6))
  const registry = input.registry ?? new ToolRegistry()
  const editMode: EditExecutionMode = input.editMode ?? 'stage'

  const initPrompt = await buildInitPrompt({
    rootDir: input.rootDir,
    tools: registry.listDescriptors({
      attachFile: false,
      executeCommand: Boolean(input.executeCommand),
      runInTerminal: Boolean(input.runInTerminal),
      terminalSession: Boolean(input.terminalSession)
    }),
    skills: await loadSkills(input.rootDir),
    editMode
  })

  const systemParts: string[] = [
    'You are ElixirForge API Agent operating inside a strictly jailed project workspace.',
    ...(input.systemPrompt?.trim() ? [`User System Instructions:\n${input.systemPrompt.trim()}`] : []),
    initPrompt
  ]

  if (input.rootDir) {
    if (input.includeMemory && input.memory) {
      try {
        const state = await input.memory.loadState(input.rootDir)
        const memLines: string[] = []
        if (state.goal) memLines.push(`Goal: ${state.goal}`)
        if (state.nextStep) memLines.push(`Next step: ${state.nextStep}`)
        if (state.activeError) memLines.push(`Active error: ${state.activeError}`)
        if (state.touchedFiles.length > 0) {
          memLines.push(`Touched files: ${state.touchedFiles.slice(0, 12).join(', ')}`)
        }
        if (memLines.length > 0) {
          systemParts.push(`Shared Memory:\n${memLines.join('\n')}`)
        }
      } catch {
        // Ignore unreadable memory.
      }
    }
  } else {
    systemParts.push('Note: No workspace folder is currently open; workspace tools are unavailable.')
  }

  const userParts: string[] = []
  if (input.rootDir && input.contextItems && input.contextItems.length > 0) {
    const ctx = await buildContextPromptPart(input.rootDir, input.contextItems)
    if (ctx) userParts.push(ctx)
  }
  if (input.rootDir && input.attachmentPaths && input.attachmentPaths.length > 0) {
    const attachSections: string[] = []
    for (const rel of input.attachmentPaths.slice(0, 10)) {
      const trimmed = rel.trim()
      if (!trimmed) continue
      const ext = path.posix.extname(trimmed).toLowerCase()
      if (ext === '.txt' || ext === '.md' || ext === '.json') {
        try {
          const file = await readTextPreserveEol(input.rootDir, trimmed)
          if (file.sensitive) continue
          const body = file.content.length > 24000 ? file.content.slice(0, 24000) + '\n... [truncated]' : file.content
          attachSections.push(`### Attachment: \`${file.relPath}\`\n\`\`\n${body}\n\`\``)
        } catch {
          attachSections.push(`### Attachment: \`${trimmed}\`\n_Unreadable or outside workspace jail._`)
        }
      } else {
        attachSections.push(`### Attachment: \`${trimmed}\`\n_Binary/media attachment (${ext || 'file'}) — not inlined for text-only API endpoint._`)
      }
    }
    if (attachSections.length > 0) {
      userParts.push(`Attachments:\n\n${attachSections.join('\n\n')}`)
    }
  }
  if (input.userPrompt.trim()) {
    userParts.push(input.userPrompt.trim())
  }
  const initialUserText = userParts.join('\n\n---\n\n')
  if (!initialUserText) {
    return {
      ok: false,
      finalContent: '',
      newMessages: [],
      stagedPaths: [],
      appliedPaths: [],
      readCount: 0,
      searchCount: 0,
      steps: 0,
      attempts: [],
      errors: [],
      error: 'Prompt cannot be empty.'
    }
  }

  const systemMsg: ChatMessage = { role: 'system', content: systemParts.join('\n\n') }
  const initialUserMsg: ChatMessage = { role: 'user', content: initialUserText }
  const messages: ChatMessage[] = [systemMsg, ...input.history, initialUserMsg]
  const newMessages: ChatMessage[] = [initialUserMsg]

  const totalStaged: string[] = []
  const totalApplied: string[] = []
  const allErrors: string[] = []
  const allAttempts: CompletionAttempt[] = []
  let totalReads = 0
  let totalSearches = 0
  let lastProviderId: string | undefined
  let lastProviderName: string | undefined
  let lastModel: string | undefined
  let finalContent = ''
  let steps = 0

  for (let step = 1; step <= maxSteps; step += 1) {
    if (input.signal?.aborted) {
      return {
        ok: false,
        providerId: lastProviderId,
        providerName: lastProviderName,
        model: lastModel,
        finalContent,
        newMessages,
        stagedPaths: totalStaged,
        appliedPaths: totalApplied,
        readCount: totalReads,
        searchCount: totalSearches,
        steps,
        attempts: allAttempts,
        errors: allErrors,
        error: 'Aborted by user.'
      }
    }

    steps = step
    input.onEvent?.({
      type: 'status',
      step,
      text: step === 1 ? 'Streaming response from API router...' : `Executing follow-up step ${step}/${maxSteps}...`
    })

    const res = await input.router.completeStream(
      {
        messages,
        preferredProviderId: input.preferredProviderId,
        temperature: input.temperature,
        signal: input.signal
      },
      input.providers,
      (delta) => input.onEvent?.({ type: 'delta', step, delta })
    )
    allAttempts.push(...res.attempts)

    if (!res.ok) {
      const errText = res.error || 'API request failed.'
      input.onEvent?.({ type: 'error', step, message: errText })
      return {
        ok: false,
        providerId: res.providerId,
        providerName: res.providerName,
        model: res.model,
        finalContent,
        newMessages,
        stagedPaths: totalStaged,
        appliedPaths: totalApplied,
        readCount: totalReads,
        searchCount: totalSearches,
        steps,
        attempts: allAttempts,
        errors: allErrors,
        error: errText
      }
    }

    lastProviderId = res.providerId
    lastProviderName = res.providerName
    lastModel = res.model
    finalContent = res.content

    const assistantMsg: ChatMessage = { role: 'assistant', content: res.content }
    messages.push(assistantMsg)
    newMessages.push(assistantMsg)

    const parsed = parseMcpToolCalls(res.content)
    allErrors.push(...parsed.errors)
    const calls = parsed.calls.filter((c) => !isProtocolTemplateCall(c))

    if (calls.length === 0) {
      break
    }
    if (!input.rootDir && !calls.some((c) => c.name.includes(':'))) {
      allErrors.push('Open a workspace folder before executing tools or staging edits.')
      break
    }

    const results: McpResultEnvelope[] = []
    const stepStaged: string[] = []
    const stepApplied: string[] = []
    let stepReads = 0
    let stepSearches = 0
    let stepCommands = 0
    const sourceLabel = `API: ${res.providerName || res.model || 'router'}`

    for (const call of calls) {
      if (call.name.includes(':') && input.isMcpApprovalRequired?.(call.name)) {
        const errMsg = `External MCP tool "${call.name}" requires user approval (non-read-only). Disable requireApproval for this server in MCP Settings or invoke it from a Web Tab with approval.`
        results.push({ mcp_action: 'result', name: call.name, status: 'error', error: errMsg })
        allErrors.push(`${call.name}: ${errMsg}`)
        continue
      }

      const toolRes = await registry.executeCall(call, {
        rootDir: input.rootDir,
        source: sourceLabel,
        editMode,
        staging: input.staging,
        checkpoints: input.checkpoints,
        memory: input.memory,
        resolveVirtualFile: async (vp) => resolveBuiltinSkillFile(vp),
        onStagedPaths: (paths) => {
          stepStaged.push(...paths)
          totalStaged.push(...paths)
        },
        onAppliedPaths: (paths) => {
          stepApplied.push(...paths)
          totalApplied.push(...paths)
        },
        executeCommand: input.executeCommand,
        runInTerminal: input.runInTerminal,
        terminalSession: input.terminalSession
      })

      results.push(toolRes)
      if (toolRes.status === 'success') {
        if (call.name === 'read_file') {
          stepReads += 1
          totalReads += 1
        } else if (call.name === 'search_files' || call.name === 'search_code') {
          stepSearches += 1
          totalSearches += 1
        } else if (
          call.name === 'execute_command' ||
          call.name === 'run_in_terminal' ||
          call.name === 'terminal_session'
        ) {
          stepCommands += 1
        }
      } else if (toolRes.error) {
        allErrors.push(`${call.name}: ${toolRes.error}`)
      }
    }

    if (stepReads > 0 || stepSearches > 0 || stepCommands > 0) {
      const partsSummary: string[] = []
      if (stepReads > 0) partsSummary.push(`${stepReads} read(s)`)
      if (stepSearches > 0) partsSummary.push(`${stepSearches} search(es)`)
      if (stepCommands > 0) partsSummary.push(`${stepCommands} command(s)`)
      input.onEvent?.({
        type: 'tool',
        step,
        summary: `Executed ${partsSummary.join(', ')}`
      })
    }
    if (stepStaged.length > 0) {
      input.onEvent?.({ type: 'staged', step, paths: stepStaged })
    } else if (stepApplied.length > 0) {
      input.onEvent?.({ type: 'staged', step, paths: stepApplied })
    }

    if (results.length > 0 && stepStaged.length === 0 && stepApplied.length === 0 && step < maxSteps) {
      const followUpMsg: ChatMessage = {
        role: 'user',
        content: formatMcpResults(results)
      }
      messages.push(followUpMsg)
      newMessages.push(followUpMsg)
      continue
    }

    break
  }

  return {
    ok: true,
    providerId: lastProviderId,
    providerName: lastProviderName,
    model: lastModel,
    finalContent,
    newMessages,
    stagedPaths: totalStaged,
    appliedPaths: totalApplied,
    readCount: totalReads,
    searchCount: totalSearches,
    steps,
    attempts: allAttempts,
    errors: allErrors
  }
}
