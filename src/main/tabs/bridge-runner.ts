import { createHash } from 'node:crypto'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { detectRateLimitSignal, type SiteAdapter } from '@core/adapter-loader'
import {
  buildApplyEngineControlsScript,
  buildAttachFileScript,
  buildExtractResponseScript,
  buildInjectPromptScript,
  buildScrapeAiStudioLiveControlsScript,
  MAX_ATTACHMENT_BYTES,
  resolveAttachmentType,
  type ApplyEngineControlsResult,
  type AttachFileBrowserResult,
  type EngineControlValues,
  type ScrapedAiStudioLiveControls
} from '@core/dom-scripts'
import { buildInitPrompt } from '@core/init-prompt'
import { loadSkills, resolveBuiltinSkillFile } from '@core/skills-loader'
import {
  formatMcpResults,
  isProtocolTemplateCall,
  parseMcpToolCalls,
  type McpResultEnvelope
} from '@core/tool-protocol'
import {
  assertInsideJail,
  isSensitiveFile,
  readTextPreserveEol,
  sliceContentByLineRanges
} from '@core/workspace-jail'
import type {
  BridgeCaptureOptionsDto,
  BridgeCaptureResultDto,
  BridgeSendInputDto,
  BridgeSendResultDto,
  BridgeTarget,
  PendingAiCommandDto
} from '@shared/ipc'
import { getSharedMcpManager } from '../ipc/mcp'
import { getSharedMemoryStore } from '../ipc/memory'
import { getSharedCheckpointStore, getSharedStagingQueue } from '../ipc/staging'
import { getActiveWorkspaceRoot } from '../ipc/workspace'
import {
  getEditExecutionMode,
  getSharedToolRegistry,
  manageTerminalSession,
  recordBrainFileEdited,
  recordBrainFileRead,
  runSafeWorkspaceCommand,
  runTerminalSessionCommand
} from '../tool-runtime'
import { isPlaygroundAdapter } from '@core/ghost-cdp'
import { evalInCdpTarget } from './cdp-bridge'
import type { GhostCdpManager } from './ghost-cdp-manager'
import type { TabManager } from './tab-manager'

const DEFAULT_MAX_INPUT_CHARS = 25_000

interface ExtractedDomPayload {
  ok: boolean
  isGenerating: boolean
  pageText: string
  reconstructedBlocksText: string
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

function shouldAutoNavigateToAdapterUrl(currentHref: string | undefined, adapterUrl: string): boolean {
  if (!currentHref) return false
  try {
    const curr = new URL(currentHref)
    const target = new URL(adapterUrl)
    if (curr.origin !== target.origin) return false
    if (curr.pathname === target.pathname) return false
    const p = curr.pathname.replace(/\/+$/, '') || '/'
    return p === '/' || p === '/welcome' || p === '/apps'
  } catch {
    return false
  }
}

export class BridgeRunner {
  private readonly tabManager: TabManager
  private readonly ghostManager?: GhostCdpManager

  constructor(tabManager: TabManager, ghostManager?: GhostCdpManager) {
    this.tabManager = tabManager
    this.ghostManager = ghostManager
  }

  private async resolveTarget(target: BridgeTarget): Promise<{ label: string; adapter: SiteAdapter }> {
    if (target.kind === 'tab') {
      return this.tabManager.getTabDescriptor(target.tabId)
    }
    const adapter = await this.tabManager.getAdapterById(target.adapterId)
    if (!adapter) {
      throw new Error(`Adapter not found for CDP target: "${target.adapterId}"`) 
    }
    return { label: target.label || `${adapter.name} (CDP)`, adapter }
  }

  private async resolveExecutionTarget(target: BridgeTarget): Promise<BridgeTarget> {
    if (target.kind === 'cdp' || !this.ghostManager) {
      return target
    }
    const info = await this.tabManager.getTabSessionInfo(target.tabId)
    if (!isPlaygroundAdapter(info.adapter.id)) {
      return target
    }
    const ghost = await this.ghostManager.ensureReadyForTab({
      accountId: info.id,
      profileId: info.profileId,
      adapterId: info.adapter.id,
      label: info.label,
      partition: info.partition,
      targetUrl: info.adapter.url
    })
    if (ghost.state === 'logging-in') {
      throw new Error(
        ghost.errorMessage ||
          `Official Chrome is open for ${info.label}. Finish signing in/debugging, then click Resume Ghost (or close Chrome).`
      )
    }
    if (ghost.state === 'needs-login') {
      throw new Error(
        ghost.errorMessage ||
          `Google sign-in required for ${info.label}. Click Chrome Login / Debug, sign in natively, then click Resume Ghost.`
      )
    }
    if (ghost.state !== 'ready' || !ghost.wsUrl) {
      throw new Error(
        ghost.errorMessage || `Ghost Headless Chrome is not ready for ${info.label}.`
      )
    }
    return {
      kind: 'cdp',
      wsUrl: ghost.wsUrl,
      adapterId: info.adapter.id,
      label: info.label
    }
  }

  private async evalTarget<T>(
    target: BridgeTarget,
    script: string,
    options?: { interactive?: boolean }
  ): Promise<T> {
    const ghostAccountId =
      target.kind === 'tab' && this.ghostManager ? target.tabId : null
    const interactive = Boolean(options?.interactive && ghostAccountId && this.ghostManager)
    if (ghostAccountId && this.ghostManager) {
      this.ghostManager.beginOperation(ghostAccountId)
      if (interactive) {
        this.ghostManager.beginInteractiveOperation(ghostAccountId)
      }
    }
    try {
      const resolved = await this.resolveExecutionTarget(target)
      if (resolved.kind === 'tab') {
        return await this.tabManager.evaluateInTab<T>(resolved.tabId, script)
      }
      if (interactive && ghostAccountId && this.ghostManager) {
        await this.ghostManager.unparkAccount(ghostAccountId)
      }
      return await evalInCdpTarget<T>(resolved.wsUrl, script)
    } finally {
      if (ghostAccountId && this.ghostManager) {
        if (interactive) {
          this.ghostManager.endInteractiveOperation(ghostAccountId)
        }
        this.ghostManager.endOperation(ghostAccountId)
      }
    }
  }

  async sendPrompt(input: BridgeSendInputDto): Promise<BridgeSendResultDto> {
    const { adapter } = await this.resolveTarget(input.target)
    const parts: string[] = []

    if (input.includeInit || input.includeInstructions) {
      const registry = getSharedToolRegistry()
      const activeWsRoot = getActiveWorkspaceRoot()
      const initPrompt = await buildInitPrompt({
        rootDir: activeWsRoot,
        tools: registry.listDescriptors({
          attachFile: true,
          executeCommand: true,
          runInTerminal: true,
          terminalSession: true
        }),
        skills: await loadSkills(activeWsRoot),
        editMode: getEditExecutionMode()
      })
      parts.push(initPrompt)
    }

    const rawItems: Array<{ relPath: string; lineRange?: string }> =
      input.contextItems && input.contextItems.length > 0
        ? input.contextItems
        : (input.contextRelPaths ?? []).map((relPath) => ({ relPath }))

    if (rawItems.length > 0) {
      const root = getActiveWorkspaceRoot()
      if (root) {
        // Merge multiple selections targeting the same file (empty range = full file).
        const deduped = new Map<string, string | undefined>()
        for (const item of rawItems) {
          if (!item?.relPath) continue
          const range = item.lineRange?.trim()
          if (!deduped.has(item.relPath)) {
            deduped.set(item.relPath, range || undefined)
          } else {
            const existing = deduped.get(item.relPath)
            if (!existing || !range) {
              deduped.set(item.relPath, undefined)
            } else {
              deduped.set(item.relPath, `${existing}, ${range}`)
            }
          }
        }

        const fileSections: string[] = []
        let hasSliced = false
        for (const [relPath, lineRange] of Array.from(deduped.entries()).slice(0, 40)) {
          try {
            const file = await readTextPreserveEol(root, relPath)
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
            await recordBrainFileRead(root, file.relPath)
          } catch {
            // Skip unreadable files cleanly.
          }
        }
        if (fileSections.length > 0) {
          const rootHeader = `Workspace root: \`${path.basename(root)}\` (this is the jailed root — paths below are exact workspace-relative paths for \`read_file\` and \`edit_file\`. Do NOT run \`search_files\` just to verify a path already listed below.${hasSliced ? ' Do NOT copy `43: ` line-number prefixes into `edit_file` or `write_file`.' : ''})`
          parts.push(`Workspace context:\n${rootHeader}\n\n${fileSections.join('\n\n')}`)
        }
      }
    }

    if (input.promptText.trim()) {
      parts.push(input.promptText.trim())
    }

    const finalPrompt = parts.join('\n\n---\n\n')
    if (!finalPrompt) {
      return { ok: false, sent: false, reason: 'Prompt is empty.', charCount: 0 }
    }

    let promptToInject = finalPrompt
    const maxInputChars = adapter.maxInputChars ?? DEFAULT_MAX_INPUT_CHARS
    const activeRoot = getActiveWorkspaceRoot()
    const attachWarnings: string[] = []

    if (activeRoot && input.attachmentPaths && input.attachmentPaths.length > 0) {
      for (const rel of input.attachmentPaths.slice(0, 10)) {
        const trimmed = rel.trim()
        if (!trimmed) continue
        try {
          const attached = await this.attachFileToTarget(input.target, activeRoot, trimmed)
          if (!attached.ok) {
            attachWarnings.push(`Attach ${trimmed}: ${attached.reason || 'failed'}`)
          } else {
            await new Promise((r) => setTimeout(r, 250))
          }
        } catch (err: unknown) {
          attachWarnings.push(
            `Attach ${trimmed}: ${err instanceof Error ? err.message : 'failed'}`
          )
        }
      }
    }

    if (finalPrompt.length > maxInputChars && activeRoot) {
      const isInitOverflow = Boolean(input.includeInit || input.includeInstructions)
      const cacheFileName = isInitOverflow ? 'overflow-init.txt' : 'overflow-result.txt'
      const cacheRelPath = `.elixir-forge/cache/${cacheFileName}`
      try {
        const { absPath } = await assertInsideJail(activeRoot, cacheRelPath)
        await mkdir(path.dirname(absPath), { recursive: true })
        await writeFile(absPath, finalPrompt, 'utf8')

        const attachRes = await this.attachFileToTarget(input.target, activeRoot, cacheRelPath)
        if (attachRes.ok) {
          const shortUserPrompt = input.promptText.trim()
          promptToInject =
            isInitOverflow && shortUserPrompt && shortUserPrompt.length <= 1500
              ? `[Attachment loaded: inspect ${cacheFileName} for initial workspace context and tools]\n\n${shortUserPrompt}`
              : isInitOverflow
                ? `[Attachment loaded: inspect ${cacheFileName} for initial workspace context and tools]`
                : `[Attachment loaded: inspect ${cacheFileName} for full tool output and workspace results]`
          await new Promise((r) => setTimeout(r, 300))
        }
      } catch {
        // Fall back to direct text injection if overflow attachment cannot be delivered.
      }
    }

    const script = buildInjectPromptScript(adapter.selectors, promptToInject, input.autoSend)
    let res = await this.evalTarget<{
      ok: boolean
      sent: boolean
      reason?: string
      currentHref?: string
    }>(input.target, script, { interactive: true })

    if (!res?.ok && shouldAutoNavigateToAdapterUrl(res?.currentHref, adapter.url)) {
      await this.evalTarget(
        input.target,
        `window.location.href = ${JSON.stringify(adapter.url)}`,
        { interactive: true }
      ).catch(() => {})
      for (let attempt = 0; attempt < 5; attempt += 1) {
        await new Promise((r) => setTimeout(r, 1200))
        try {
          res = await this.evalTarget<{
            ok: boolean
            sent: boolean
            reason?: string
            currentHref?: string
          }>(input.target, script, { interactive: true })
          if (res?.ok) break
        } catch {
          // Page may still be navigating; retry until ready.
        }
      }
    } else if (!res?.ok && /Input element not found/i.test(res?.reason || '')) {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        await new Promise((r) => setTimeout(r, 900))
        try {
          res = await this.evalTarget<{
            ok: boolean
            sent: boolean
            reason?: string
            currentHref?: string
          }>(input.target, script, { interactive: true })
          if (res?.ok) break
        } catch {
          // Page may still be hydrating; retry briefly.
        }
      }
    }

    return {
      ok: Boolean(res?.ok),
      sent: Boolean(res?.sent),
      reason: [res?.reason, ...attachWarnings].filter(Boolean).join(' | ') || undefined,
      charCount: finalPrompt.length
    }
  }

  async captureAndStage(
    target: BridgeTarget,
    options?: BridgeCaptureOptionsDto
  ): Promise<BridgeCaptureResultDto> {
    const { label, adapter } = await this.resolveTarget(target)

    // Prefer CDP browser-level Network observation for Ghost AI Studio (zero DOM polling, clean RPC text).
    if (target.kind === 'tab' && this.ghostManager && adapter.id.toLowerCase() === 'ai-studio') {
      const netSnap = this.ghostManager.getNetworkSnapshot(target.tabId)
      if (netSnap?.connected) {
        if (options?.statusOnly) {
          const limitSignal = netSnap.latestError
            ? detectRateLimitSignal(netSnap.latestError, adapter)
            : netSnap.latestText
              ? detectRateLimitSignal(netSnap.latestText, adapter)
              : null
          return {
            isGenerating: netSnap.isGenerating,
            limitWarning: limitSignal,
            responseDigest: netSnap.latestDigest ?? '',
            stagedPaths: [],
            readCount: 0,
            searchCount: 0,
            followUpMarkdown: '',
            errors: []
          }
        }

        if (!netSnap.isGenerating && (netSnap.latestText || netSnap.latestError)) {
          const rpcText = netSnap.latestText
          const rpcError = netSnap.latestError
          const limitWarning = detectRateLimitSignal(rpcError ?? rpcText, adapter)
          const result = rpcText
            ? await this.processTextIntoWorkspace(rpcText, label, target)
            : {
                isGenerating: false,
                limitWarning: null,
                stagedPaths: [],
                appliedPaths: [],
                readCount: 0,
                searchCount: 0,
                followUpMarkdown: '',
                pendingCommands: [],
                errors: []
              }
          const errors = rpcError ? [rpcError, ...result.errors] : result.errors
          const finalLimit = result.limitWarning ?? limitWarning
          if (finalLimit) {
            const root = getActiveWorkspaceRoot()
            if (root) {
              void getSharedMemoryStore()
                .appendEvent(root, {
                  kind: 'limit_hit',
                  summary: `Possible rate limit on ${label} (${finalLimit})`,
                  source: label
                })
                .catch(() => {})
            }
          }
          return {
            ...result,
            errors,
            isGenerating: false,
            responseDigest: netSnap.latestDigest ?? undefined,
            responseText: rpcText,
            limitWarning: finalLimit
          }
        }
      }
    }

    const script = buildExtractResponseScript(adapter.selectors)
    const extracted = await this.evalTarget<ExtractedDomPayload>(target, script)

    const pageText = extracted?.pageText ?? ''
    const responseDigest = createHash('sha256').update(pageText).digest('hex').slice(0, 12)
    const isOwnProtocolEcho =
      pageText.includes('# ElixirForge Tool Protocol') && pageText.length > 200
    const limitWarning = isOwnProtocolEcho ? null : detectRateLimitSignal(pageText, adapter)
    const isGenerating = Boolean(extracted?.isGenerating)

    if (options?.statusOnly) {
      return {
        isGenerating,
        limitWarning,
        responseDigest,
        stagedPaths: [],
        readCount: 0,
        searchCount: 0,
        followUpMarkdown: '',
        errors: []
      }
    }

    const combined =
      extracted?.reconstructedBlocksText && extracted.reconstructedBlocksText.trim().length > 0
        ? `${extracted.reconstructedBlocksText}\n\n${pageText}`
        : pageText

    const result = await this.processTextIntoWorkspace(combined, label, target)
    const finalLimit = result.limitWarning ?? limitWarning
    if (finalLimit) {
      const root = getActiveWorkspaceRoot()
      if (root) {
        void getSharedMemoryStore()
          .appendEvent(root, {
            kind: 'limit_hit',
            summary: `Possible rate limit on ${label} (${finalLimit})`,
            source: label
          })
          .catch(() => {})
      }
    }
    return {
      ...result,
      isGenerating,
      responseDigest,
      responseText: pageText,
      limitWarning: finalLimit
    }
  }

  async applyControlsToTarget(
    target: BridgeTarget,
    values: EngineControlValues
  ): Promise<ApplyEngineControlsResult & { reason?: string }> {
    const { adapter } = await this.resolveTarget(target)
    if (!adapter.controls) {
      return {
        ok: false,
        applied: [],
        skipped: [],
        current: {},
        reason: `Adapter "${adapter.name}" has no configurable controls metadata.`
      }
    }
    const script = buildApplyEngineControlsScript(adapter.controls, values)
    const res = await this.evalTarget<ApplyEngineControlsResult>(target, script, { interactive: true })
    if (
      target.kind === 'tab' &&
      this.ghostManager &&
      adapter.id.toLowerCase() === 'ai-studio' &&
      res.applied.length > 0
    ) {
      if (values.model) {
        await new Promise((r) => setTimeout(r, 250))
      }
      const refreshed = await this.evalTarget<ScrapedAiStudioLiveControls>(
        target,
        buildScrapeAiStudioLiveControlsScript({
          controls: adapter.controls,
          includeModels: false
        }),
        { interactive: true }
      ).catch(() => null)
      if (refreshed) {
        this.ghostManager.patchLiveControls(target.tabId, refreshed)
      }
    }
    return res
  }

  async attachFileToTarget(
    target: BridgeTarget,
    rootDir: string,
    relPath: string
  ): Promise<AttachFileBrowserResult & { byteSize: number }> {
    const { adapter } = await this.resolveTarget(target)
    const { absPath, relPath: normalizedRel } = await assertInsideJail(rootDir, relPath)
    const fileName = path.posix.basename(normalizedRel)
    if (isSensitiveFile(fileName)) {
      throw new Error(`Sensitive file blocked from attach_file: ${normalizedRel}`)
    }

    const { mimeType, isText } = resolveAttachmentType(normalizedRel)
    const info = await stat(absPath)
    if (!info.isFile()) {
      throw new Error(`Attachment path is not a regular file: ${normalizedRel}`)
    }
    if (info.size > MAX_ATTACHMENT_BYTES) {
      throw new Error(
        `Attachment exceeds 20 MB limit (${info.size} bytes): ${normalizedRel}`
      )
    }

    const rawBytes = await readFile(absPath)
    if (isText) {
      if (rawBytes.includes(0)) {
        throw new Error(`Text attachment contains binary NUL bytes: ${normalizedRel}`)
      }
      try {
        new TextDecoder('utf-8', { fatal: true }).decode(rawBytes)
      } catch {
        throw new Error(`Text attachment must be valid UTF-8: ${normalizedRel}`)
      }
    }

    const script = buildAttachFileScript(adapter.selectors, {
      fileName,
      mimeType,
      base64Data: rawBytes.toString('base64')
    })
    const res = await this.evalTarget<AttachFileBrowserResult>(target, script, { interactive: true })
    if (!res?.ok) {
      throw new Error(res?.reason || `Failed to attach ${fileName} to target conversation.`)
    }
    return { ...res, byteSize: info.size }
  }

  async processTextIntoWorkspace(
    rawText: string,
    sourceLabel = 'clipboard',
    activeTarget?: BridgeTarget
  ): Promise<BridgeCaptureResultDto> {
    const parsed = parseMcpToolCalls(rawText)
    const errors = [...parsed.errors]
    const calls = parsed.calls.filter((call) => !isProtocolTemplateCall(call))
    const stagedPaths: string[] = []
    const appliedPaths: string[] = []
    const pendingCommands: PendingAiCommandDto[] = []
    const results: McpResultEnvelope[] = []
    let readCount = 0
    let searchCount = 0

    const root = getActiveWorkspaceRoot()
    if (calls.length > 0 && !root) {
      errors.push('Open a workspace folder before executing tools or staging edits.')
      return {
        isGenerating: false,
        limitWarning: null,
        stagedPaths,
        appliedPaths,
        readCount,
        searchCount,
        followUpMarkdown: '',
        pendingCommands,
        errors
      }
    }

    const registry = getSharedToolRegistry()
    const staging = getSharedStagingQueue()
    const checkpoints = getSharedCheckpointStore()
    const memory = getSharedMemoryStore()
    const editMode = getEditExecutionMode()

    const mcpManager = getSharedMcpManager()
    for (const call of calls) {
      const isMcpCall = call.name.includes(':')
      if (!root && !isMcpCall) break

      if (isMcpCall && mcpManager.isToolApprovalRequired(call.name)) {
        const displayCmd = `${call.name} ${JSON.stringify(call.arguments ?? {})}`
        pendingCommands.push({
          callName: call.name,
          command: displayCmd,
          purpose: call.purpose,
          toolArgs: call.arguments ?? {},
          assessment: {
            command: displayCmd,
            risk: 'caution',
            reasons: ['External MCP tool requires explicit approval (non-read-only).'],
            requiresApproval: true
          },
          cwd: root ?? ''
        })
        continue
      }

      let needsApproval = false

      const res = await registry.executeCall(call, {
        rootDir: root,
        source: sourceLabel,
        editMode,
        staging,
        checkpoints,
        memory,
        resolveVirtualFile: async (vp) => resolveBuiltinSkillFile(vp),
        onStagedPaths: (paths) => stagedPaths.push(...paths),
        onAppliedPaths: (paths) => appliedPaths.push(...paths),
        onFileRead: (relPath) => recordBrainFileRead(root, relPath),
        onFileEdited: (relPath, editor) => recordBrainFileEdited(root, relPath, editor),
        executeCommand: root
          ? async (args) => {
              return runSafeWorkspaceCommand(root, args, {
                onNeedsApproval: (assessment, cwd) => {
                  needsApproval = true
                  pendingCommands.push({
                    callName: call.name,
                    command: assessment.command,
                    purpose: call.purpose,
                    path: args.path,
                    assessment,
                    cwd
                  })
                }
              })
            }
          : undefined,
        runInTerminal: root
          ? async (args) => {
              return runTerminalSessionCommand(root, args, {
                onNeedsApproval: (assessment, cwd) => {
                  needsApproval = true
                  pendingCommands.push({
                    callName: call.name,
                    command: assessment.command,
                    purpose: call.purpose,
                    path: args.path,
                    assessment,
                    cwd
                  })
                }
              })
            }
          : undefined,
        terminalSession: root ? async (args) => manageTerminalSession(args) : undefined,
        attachFile: activeTarget && root
          ? async (relPath) => {
              const attached = await this.attachFileToTarget(activeTarget, root, relPath)
              return `Attached ${attached.fileName} (${attached.byteSize} bytes) via ${attached.method}${attached.confirmed ? ' (confirmed)' : ''}.`
            }
          : undefined
      })

      if (needsApproval && res.status === 'error') {
        continue
      }

      results.push(res)
      if (res.status === 'success') {
        if (call.name === 'read_file') readCount += 1
        if (call.name === 'search_files' || call.name === 'search_code') searchCount += 1
      } else if (res.error) {
        errors.push(`${call.name}: ${res.error}`)
      }
    }

    return {
      isGenerating: false,
      limitWarning: null,
      stagedPaths,
      appliedPaths,
      readCount,
      searchCount,
      followUpMarkdown: results.length > 0 ? formatMcpResults(results) : '',
      pendingCommands,
      errors
    }
  }
}
