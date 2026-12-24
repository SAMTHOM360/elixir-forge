import { createHash } from 'node:crypto'
import path from 'node:path'
import { detectRateLimitSignal, type SiteAdapter } from '@core/adapter-loader'
import {
  applyPatchHunks,
  buildElixirPromptInstructions,
  parseElixirBlocks,
  type ParsedBlockCommand
} from '@core/block-parser'
import { buildExtractResponseScript, buildInjectPromptScript } from '@core/dom-scripts'
import {
  readTextPreserveEol,
  searchInWorkspace,
  sliceContentByLineRanges
} from '@core/workspace-jail'
import type {
  BridgeCaptureOptionsDto,
  BridgeCaptureResultDto,
  BridgeSendInputDto,
  BridgeSendResultDto,
  BridgeTarget
} from '@shared/ipc'
import { getSharedMemoryStore } from '../ipc/memory'
import { getSharedStagingQueue } from '../ipc/staging'
import { getActiveWorkspaceRoot } from '../ipc/workspace'
import { evalInCdpTarget } from './cdp-bridge'
import type { TabManager } from './tab-manager'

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

function commandFingerprint(cmd: ParsedBlockCommand): string {
  if (cmd.type === 'read') return `read:${cmd.paths.join(',')}`
  if (cmd.type === 'search') return `search:${cmd.query}:${cmd.include ?? ''}`
  if (cmd.type === 'write') return `write:${cmd.relPath}:${cmd.kind}:${cmd.content.length}`
  return `patch:${cmd.relPath}:${cmd.hunks.length}:${cmd.hunks[0]?.search.slice(0, 40) ?? ''}`
}

export class BridgeRunner {
  private readonly tabManager: TabManager

  constructor(tabManager: TabManager) {
    this.tabManager = tabManager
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

  private async evalTarget<T>(target: BridgeTarget, script: string): Promise<T> {
    if (target.kind === 'tab') {
      return this.tabManager.evaluateInTab<T>(target.tabId, script)
    }
    return evalInCdpTarget<T>(target.wsUrl, script)
  }

  async sendPrompt(input: BridgeSendInputDto): Promise<BridgeSendResultDto> {
    const { adapter } = await this.resolveTarget(input.target)
    const parts: string[] = []

    if (input.includeInstructions) {
      parts.push(buildElixirPromptInstructions())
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
          } catch {
            // Skip unreadable files cleanly.
          }
        }
        if (fileSections.length > 0) {
          const rootHeader = `Workspace root: \`${path.basename(root)}\` (this is the jailed root — even if imports contain \`../\`, every path below is already the exact full path for \`path:\` and \`elixir-read\`. Do NOT run \`elixir-search\` just to verify a path already listed below.${hasSliced ? ' Do NOT copy `43: ` line-number prefixes into `SEARCH`/`REPLACE`.' : ''})`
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

    const script = buildInjectPromptScript(adapter.selectors, finalPrompt, input.autoSend)
    let res = await this.evalTarget<{
      ok: boolean
      sent: boolean
      reason?: string
      currentHref?: string
    }>(input.target, script)

    if (!res?.ok && shouldAutoNavigateToAdapterUrl(res?.currentHref, adapter.url)) {
      await this.evalTarget(
        input.target,
        `window.location.href = ${JSON.stringify(adapter.url)}`
      ).catch(() => {})
      for (let attempt = 0; attempt < 5; attempt += 1) {
        await new Promise((r) => setTimeout(r, 1200))
        try {
          res = await this.evalTarget<{
            ok: boolean
            sent: boolean
            reason?: string
            currentHref?: string
          }>(input.target, script)
          if (res?.ok) break
        } catch {
          // Page may still be navigating; retry until ready.
        }
      }
    }

    return {
      ok: Boolean(res?.ok),
      sent: Boolean(res?.sent),
      reason: res?.reason,
      charCount: finalPrompt.length
    }
  }

  async captureAndStage(
    target: BridgeTarget,
    options?: BridgeCaptureOptionsDto
  ): Promise<BridgeCaptureResultDto> {
    const { label, adapter } = await this.resolveTarget(target)
    const script = buildExtractResponseScript(adapter.selectors)
    const extracted = await this.evalTarget<ExtractedDomPayload>(target, script)

    const pageText = extracted?.pageText ?? ''
    const responseDigest = createHash('sha256').update(pageText).digest('hex').slice(0, 12)
    const limitWarning = detectRateLimitSignal(pageText, adapter)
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

    const result = await this.processTextIntoWorkspace(combined, label)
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
      limitWarning: finalLimit
    }
  }

  async processTextIntoWorkspace(
    rawText: string,
    sourceLabel = 'clipboard'
  ): Promise<BridgeCaptureResultDto> {
    const parsed = parseElixirBlocks(rawText)
    const errors = [...parsed.errors]
    const stagedPaths: string[] = []
    const readPaths: string[] = []
    const followUpSections: string[] = []
    let readCount = 0
    let searchCount = 0

    // Deduplicate identical commands when both DOM <pre> reconstruction and pageText matched.
    const seen = new Set<string>()
    const commands: ParsedBlockCommand[] = []
    for (const cmd of parsed.commands) {
      // Defense-in-depth: never execute example blocks leaked from our own prompt instructions.
      if (isInstructionExampleCommand(cmd)) continue
      const fp = commandFingerprint(cmd)
      if (seen.has(fp)) continue
      seen.add(fp)
      commands.push(cmd)
    }

    const root = getActiveWorkspaceRoot()
    if (commands.length > 0 && !root) {
      errors.push('Open a workspace folder before executing read/search or staging edits.')
      return {
        isGenerating: false,
        limitWarning: null,
        stagedPaths,
        readCount,
        searchCount,
        followUpMarkdown: '',
        errors
      }
    }

    const staging = getSharedStagingQueue()

    for (const cmd of commands) {
      if (!root) break

      if (cmd.type === 'read') {
        for (const rel of cmd.paths.slice(0, 20)) {
          try {
            const file = await readTextPreserveEol(root, rel)
            if (file.sensitive) {
              followUpSections.push(`### \`${rel}\`\n_Blocked: sensitive file._`)
            } else {
              followUpSections.push(`### \`${file.relPath}\`\n\`\`\n${file.content}\n\`\``)
              readPaths.push(file.relPath)
              readCount += 1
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
          const res = await searchInWorkspace(root, cmd.query, { include: cmd.include })
          searchCount += 1
          if (res.matches.length === 0) {
            followUpSections.push(`### Search: \`${cmd.query}\`\n_No matches found._`)
          } else {
            const lines = res.matches.map((m) => `- \`${m.relPath}:${m.line}\`: ${m.text}`)
            followUpSections.push(
              `### Search: \`${cmd.query}\` (${res.matches.length} match${res.matches.length === 1 ? '' : 'es'})\n${lines.join('\n')}`
            )
          }
        } catch (err: unknown) {
          errors.push(err instanceof Error ? err.message : 'Search failed')
        }
        continue
      }

      if (cmd.type === 'write') {
        try {
          const staged = await staging.stage(root, {
            relPath: cmd.relPath,
            kind: cmd.kind,
            proposedContent: cmd.content,
            source: sourceLabel,
            summary: cmd.summary
          })
          stagedPaths.push(staged.relPath)
        } catch (err: unknown) {
          errors.push(
            `${cmd.relPath}: ${err instanceof Error ? err.message : 'Failed to stage write'}`
          )
        }
        continue
      }

      if (cmd.type === 'patch') {
        try {
          const existing = await readTextPreserveEol(root, cmd.relPath)
          const patched = applyPatchHunks(existing.content, cmd.hunks)
          if (!patched.ok) {
            errors.push(`${cmd.relPath}: ${patched.error}`)
            continue
          }
          const staged = await staging.stage(root, {
            relPath: cmd.relPath,
            kind: 'modify',
            proposedContent: patched.content,
            source: sourceLabel,
            summary: cmd.summary
          })
          stagedPaths.push(staged.relPath)
        } catch (err: unknown) {
          errors.push(
            `${cmd.relPath}: ${err instanceof Error ? err.message : 'Failed to stage patch'}`
          )
        }
      }
    }

    if (root && (readPaths.length > 0 || stagedPaths.length > 0 || searchCount > 0)) {
      const mem = getSharedMemoryStore()
      if (readPaths.length > 0) {
        await mem.recordFiles(root, 'recent', readPaths, sourceLabel).catch(() => {})
        await mem
          .appendEvent(root, {
            kind: 'read',
            summary: `Read ${readPaths.length} file(s): ${readPaths.slice(0, 4).join(', ')}`,
            files: readPaths,
            source: sourceLabel
          })
          .catch(() => {})
      }
      if (searchCount > 0) {
        await mem
          .appendEvent(root, {
            kind: 'search',
            summary: `Executed ${searchCount} workspace search(es)`,
            source: sourceLabel
          })
          .catch(() => {})
      }
      if (stagedPaths.length > 0) {
        await mem
          .appendEvent(root, {
            kind: 'stage',
            summary: `Staged ${stagedPaths.length} edit(s): ${stagedPaths.join(', ')}`,
            files: stagedPaths,
            source: sourceLabel
          })
          .catch(() => {})
      }
    }

    return {
      isGenerating: false,
      limitWarning: null,
      stagedPaths,
      readCount,
      searchCount,
      followUpMarkdown: followUpSections.join('\n\n'),
      errors
    }
  }
}
