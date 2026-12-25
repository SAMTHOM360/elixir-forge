import path from 'node:path'
import type { ApiRouter, ChatMessage, CompletionAttempt, ProviderConfig } from './api-router'
import {
  applyPatchHunks,
  buildElixirPromptInstructions,
  parseElixirBlocks,
  type ParsedBlockCommand
} from './block-parser'
import type { MemoryStore } from './memory-store'
import type { StagingQueue } from './staging-queue'
import { readTextPreserveEol, searchInWorkspace, sliceContentByLineRanges } from './workspace-jail'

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
  includeMemory?: boolean
  preferredProviderId?: string
  maxSteps?: number
  signal?: AbortSignal
  staging?: StagingQueue
  memory?: MemoryStore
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

function isInstructionExampleCommand(cmd: ParsedBlockCommand): boolean {
  if (cmd.type === 'read') {
    return cmd.paths.length > 0 && cmd.paths.every((p) => p === 'src/path/to/file.ts')
  }
  if (cmd.type === 'search') {
    return cmd.query === 'symbolName' && (cmd.include === '*.ts' || !cmd.include)
  }
  if (cmd.type === 'patch') {
    return (
      cmd.relPath === 'src/path/to/file.ts' &&
      cmd.hunks.some((h) => h.search.trim() === 'exact existing lines')
    )
  }
  return (
    cmd.relPath === 'src/path/to/file.ts' &&
    cmd.content.trim() === 'full file content (omit for kind: delete)'
  )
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
  const rootHeader = `Workspace root: \`${path.basename(rootDir)}\` (this is the jailed root — paths below are exact workspace-relative paths.${hasSliced ? ' Do NOT copy `43: ` line-number prefixes into `SEARCH`/`REPLACE`.' : ''})`
  return `Workspace context:\n${rootHeader}\n\n${fileSections.join('\n\n')}`
}

export async function runApiAgentTurn(input: RunApiAgentInput): Promise<RunApiAgentResult> {
  const maxSteps = Math.max(1, Math.min(input.maxSteps ?? 4, 6))
  const systemParts: string[] = [
    'You are ElixirForge API Agent operating inside a strictly jailed project workspace.',
    buildElixirPromptInstructions()
  ]

  if (input.rootDir) {
    systemParts.push(`Active workspace root folder: ${path.basename(input.rootDir)}`)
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
    systemParts.push('Note: No workspace folder is currently open; read/search/stage tools are unavailable.')
  }

  const userParts: string[] = []
  if (input.rootDir && input.contextItems && input.contextItems.length > 0) {
    const ctx = await buildContextPromptPart(input.rootDir, input.contextItems)
    if (ctx) userParts.push(ctx)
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

    const parsed = parseElixirBlocks(res.content)
    allErrors.push(...parsed.errors)
    const commands = parsed.commands.filter((c) => !isInstructionExampleCommand(c))

    if (commands.length === 0 || !input.rootDir) {
      if (commands.length > 0 && !input.rootDir) {
        allErrors.push('Open a workspace folder before executing read/search or staging edits.')
      }
      break
    }

    const followUpSections: string[] = []
    const stepStaged: string[] = []
    const stepReadPaths: string[] = []
    let stepReads = 0
    let stepSearches = 0
    const sourceLabel = `API: ${res.providerName || res.model || 'router'}`

    for (const cmd of commands) {
      if (cmd.type === 'read') {
        for (const rel of cmd.paths.slice(0, 20)) {
          try {
            const file = await readTextPreserveEol(input.rootDir, rel)
            if (file.sensitive) {
              followUpSections.push(`### \`${rel}\`\n_Blocked: sensitive file._`)
            } else {
              followUpSections.push(`### \`${file.relPath}\`\n\`\`\n${file.content}\n\`\``)
              stepReads += 1
              totalReads += 1
              stepReadPaths.push(file.relPath)
            }
          } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Read failed'
            followUpSections.push(`### \`${rel}\`\n_Error: ${msg}_`)
          }
        }
        continue
      }

      if (cmd.type === 'search') {
        try {
          const found = await searchInWorkspace(input.rootDir, cmd.query, { include: cmd.include })
          stepSearches += 1
          totalSearches += 1
          if (found.matches.length === 0) {
            followUpSections.push(`### Search: \`${cmd.query}\`\n_No matches found._`)
          } else {
            const lines = found.matches.map((m) => `- \`${m.relPath}:${m.line}\`: ${m.text}`)
            followUpSections.push(
              `### Search: \`${cmd.query}\` (${found.matches.length} match${found.matches.length === 1 ? '' : 'es'})\n${lines.join('\n')}`
            )
          }
        } catch (err: unknown) {
          allErrors.push(err instanceof Error ? err.message : 'Search failed')
        }
        continue
      }

      if (cmd.type === 'write') {
        if (!input.staging) continue
        try {
          const staged = await input.staging.stage(input.rootDir, {
            relPath: cmd.relPath,
            kind: cmd.kind,
            proposedContent: cmd.content,
            source: sourceLabel,
            summary: cmd.summary
          })
          stepStaged.push(staged.relPath)
          totalStaged.push(staged.relPath)
        } catch (err: unknown) {
          allErrors.push(`${cmd.relPath}: ${err instanceof Error ? err.message : 'Failed to stage write'}`)
        }
        continue
      }

      if (cmd.type === 'patch') {
        if (!input.staging) continue
        try {
          const existing = await readTextPreserveEol(input.rootDir, cmd.relPath)
          const patched = applyPatchHunks(existing.content, cmd.hunks)
          if (!patched.ok) {
            allErrors.push(`${cmd.relPath}: ${patched.error}`)
            continue
          }
          const staged = await input.staging.stage(input.rootDir, {
            relPath: cmd.relPath,
            kind: 'modify',
            proposedContent: patched.content,
            source: sourceLabel,
            summary: cmd.summary
          })
          stepStaged.push(staged.relPath)
          totalStaged.push(staged.relPath)
        } catch (err: unknown) {
          allErrors.push(`${cmd.relPath}: ${err instanceof Error ? err.message : 'Failed to stage patch'}`)
        }
      }
    }

    if (input.memory && input.rootDir) {
      if (stepReadPaths.length > 0) {
        await input.memory
          .recordFiles(input.rootDir, 'recent', stepReadPaths, sourceLabel)
          .catch(() => {})
      }
      if (stepReads > 0 || stepSearches > 0) {
        await input.memory
          .appendEvent(input.rootDir, {
            kind: stepReads > 0 ? 'read' : 'search',
            summary: `${sourceLabel}: ${stepReads} read(s), ${stepSearches} search(es)`,
            files: stepReadPaths,
            source: sourceLabel
          })
          .catch(() => {})
      }
      if (stepStaged.length > 0) {
        await input.memory
          .appendEvent(input.rootDir, {
            kind: 'stage',
            summary: `Staged ${stepStaged.length} edit(s) from ${sourceLabel}`,
            files: stepStaged,
            source: sourceLabel
          })
          .catch(() => {})
      }
    }

    if (stepReads > 0 || stepSearches > 0) {
      input.onEvent?.({
        type: 'tool',
        step,
        summary: `Executed ${stepReads} read(s), ${stepSearches} search(es)`
      })
    }
    if (stepStaged.length > 0) {
      input.onEvent?.({ type: 'staged', step, paths: stepStaged })
    }

    if (followUpSections.length > 0 && stepStaged.length === 0 && step < maxSteps) {
      const followUpMsg: ChatMessage = {
        role: 'user',
        content: `Here are the requested workspace results:\n\n${followUpSections.join('\n\n')}`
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
    readCount: totalReads,
    searchCount: totalSearches,
    steps,
    attempts: allAttempts,
    errors: allErrors
  }
}
