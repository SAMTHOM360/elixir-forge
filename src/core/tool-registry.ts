import { readdir } from 'node:fs/promises'
import path from 'node:path'
import type { CheckpointStore } from './checkpoints'
import type { MemoryStore } from './memory-store'
import type { StagingQueue } from './staging-queue'
import type {
  McpCallEnvelope,
  McpResultEnvelope,
  ToolDescriptor
} from './tool-protocol'
import {
  applyExactEdits,
  applyUnifiedDiffPatch,
  formatSimpleUnifiedDiff,
  type ExactTextEdit
} from './unified-diff'
import {
  assertInsideJail,
  isSensitiveFile,
  normalizeRelPath,
  readTextPreserveEol,
  shouldIgnoreEntry
} from './workspace-jail'

export type EditExecutionMode = 'stage' | 'auto-apply-checkpoint'

export interface ToolExecutionContext {
  rootDir: string | null
  source: string
  editMode?: EditExecutionMode
  staging?: StagingQueue
  checkpoints?: CheckpointStore
  memory?: MemoryStore
  onStagedPaths?: (paths: string[]) => void
  onAppliedPaths?: (paths: string[]) => void
  onFileRead?: (relPath: string) => Promise<void> | void
  onFileEdited?: (relPath: string, editor: 'ai' | 'user') => Promise<void> | void
  resolveVirtualFile?: (virtualPath: string) => Promise<string | null>
  executeCommand?: (input: {
    command: string
    path?: string
    profile?: string
    timeout?: number
  }) => Promise<string>
  attachFile?: (relPath: string) => Promise<string>
  runInTerminal?: (input: {
    command: string
    path?: string
    profile?: string
    auto_focus?: boolean
  }) => Promise<string>
  terminalSession?: (input: {
    action: 'list' | 'read' | 'stop' | 'close'
    session_id?: string
    tail_lines?: number
    delay_seconds?: number
  }) => Promise<string>
}

export type ToolHandler = (
  args: Record<string, unknown>,
  ctx: ToolExecutionContext
) => Promise<string>

interface RegisteredTool {
  descriptor: ToolDescriptor
  handler: ToolHandler
}

function globToRegExp(glob: string, caseSensitive: boolean): RegExp {
  let re = '^'
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i]
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        if (glob[i + 2] === '/') {
          re += '(?:.*/)?'
          i += 2
        } else {
          re += '.*'
          i += 1
        }
      } else {
        re += '[^/]*'
      }
    } else if (ch === '?') {
      re += '[^/]'
    } else if (/[.+^${}()|[\]\\]/.test(ch)) {
      re += '\\' + ch
    } else {
      re += ch
    }
  }
  re += '$'
  return new RegExp(re, caseSensitive ? '' : 'i')
}

function validateWorkspaceRelPath(raw: unknown, allowEmpty = false): string {
  if (typeof raw !== 'string') throw new Error('Argument "path" must be a string.')
  const trimmed = raw.trim()
  if (!trimmed) {
    if (allowEmpty) return ''
    throw new Error('Argument "path" cannot be empty.')
  }
  if (trimmed.includes('\\')) {
    throw new Error('Paths must use POSIX "/" separators; backslashes are rejected.')
  }
  if (trimmed.startsWith('~') || trimmed.startsWith('/')) {
    throw new Error('Absolute and home paths are rejected; use workspace-relative paths.')
  }
  return normalizeRelPath(trimmed)
}

function requireRoot(ctx: ToolExecutionContext): string {
  if (!ctx.rootDir) throw new Error('No workspace folder is currently open.')
  return ctx.rootDir
}

async function collectWorkspaceFiles(
  rootDir: string,
  subRelPath: string,
  limit = 4000
): Promise<string[]> {
  const { absPath, rootReal } = await assertInsideJail(rootDir, subRelPath)
  const files: string[] = []

  const walk = async (dirAbs: string, dirRel: string): Promise<void> => {
    if (files.length >= limit) return
    let entries
    try {
      entries = await readdir(dirAbs, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (files.length >= limit) return
      const rel = dirRel ? `${dirRel}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        if (shouldIgnoreEntry(entry.name, 'dir')) continue
        await walk(path.join(dirAbs, entry.name), rel)
      } else if (entry.isFile()) {
        if (shouldIgnoreEntry(entry.name, 'file')) continue
        try {
          await assertInsideJail(rootReal, rel)
          files.push(rel)
        } catch {
          // Skip symlink escapes.
        }
      }
    }
  }

  await walk(absPath, subRelPath)
  return files
}

async function applyOrStageWrite(
  ctx: ToolExecutionContext,
  relPath: string,
  kind: 'create' | 'modify',
  proposedContent: string,
  summary: string
): Promise<string> {
  const rootDir = requireRoot(ctx)
  if (!ctx.staging) {
    throw new Error('StagingQueue is not configured in this context.')
  }
  const staged = await ctx.staging.stage(rootDir, {
    relPath,
    kind,
    proposedContent,
    source: ctx.source,
    summary
  })

  if (ctx.editMode === 'auto-apply-checkpoint') {
    if (!ctx.checkpoints) {
      throw new Error('CheckpointStore is required for auto-apply-checkpoint mode.')
    }
    const accepted = await ctx.staging.accept(rootDir, [staged.id], ctx.checkpoints)
    ctx.onAppliedPaths?.(accepted.applied)
    if (ctx.onFileEdited) {
      await Promise.resolve(ctx.onFileEdited(relPath, 'ai')).catch(() => {})
      await ctx.memory
        ?.recordFiles(rootDir, 'touched', [relPath], ctx.source, { skipBrainFreshness: true })
        .catch(() => {})
    } else {
      await ctx.memory
        ?.recordFiles(rootDir, 'touched', [relPath], ctx.source, {
          editor: 'ai',
          includeSymbolHash: true
        })
        .catch(() => {})
    }
    await ctx.memory
      ?.appendEvent(rootDir, {
        kind: 'accept',
        summary: `Auto-applied ${kind}: ${relPath} (checkpoint ${accepted.checkpoint.id})`,
        files: [relPath],
        source: ctx.source
      })
      .catch(() => {})
    return `Applied ${kind} to ${relPath} (checkpoint: ${accepted.checkpoint.id}).`
  }

  ctx.onStagedPaths?.([staged.relPath])
  await ctx.memory
    ?.appendEvent(rootDir, {
      kind: 'stage',
      summary: `Staged ${kind}: ${staged.relPath}`,
      files: [staged.relPath],
      source: ctx.source
    })
    .catch(() => {})
  return `Staged ${kind} for ${staged.relPath} in Staging Diff queue (awaiting user review).`
}

/**
 * Unified ToolRegistry powering Web Tabs, Chrome CDP, Free API Agent, and external MCP servers.
 */
export class ToolRegistry {
  private readonly tools = new Map<string, RegisteredTool>()

  constructor(opts?: { includeDefaults?: boolean }) {
    if (opts?.includeDefaults !== false) {
      this.registerBuiltInTools()
    }
  }

  register(descriptor: ToolDescriptor, handler: ToolHandler): void {
    this.tools.set(descriptor.name, { descriptor, handler })
  }

  unregisterByServer(serverId: string): void {
    for (const [name, entry] of this.tools.entries()) {
      if (entry.descriptor.server === serverId) {
        this.tools.delete(name)
      }
    }
  }

  listDescriptors(availableOptional?: {
    attachFile?: boolean
    executeCommand?: boolean
    runInTerminal?: boolean
    terminalSession?: boolean
  }): ToolDescriptor[] {
    return Array.from(this.tools.values())
      .map((entry) => entry.descriptor)
      .filter((desc) => {
        if (!availableOptional) return true
        if (desc.name === 'attach_file' && availableOptional.attachFile === false) return false
        if (desc.name === 'execute_command' && availableOptional.executeCommand === false) return false
        if (desc.name === 'run_in_terminal' && availableOptional.runInTerminal === false) return false
        if (desc.name === 'terminal_session' && availableOptional.terminalSession === false) return false
        return true
      })
  }

  async executeCall(
    call: McpCallEnvelope,
    ctx: ToolExecutionContext
  ): Promise<McpResultEnvelope> {
    const entry = this.tools.get(call.name)
    if (!entry) {
      return {
        mcp_action: 'result',
        name: call.name,
        status: 'error',
        error: `Unknown tool: "${call.name}".`
      }
    }
    try {
      const output = await entry.handler(call.arguments ?? {}, ctx)
      return {
        mcp_action: 'result',
        name: call.name,
        status: 'success',
        output
      }
    } catch (err: unknown) {
      return {
        mcp_action: 'result',
        name: call.name,
        status: 'error',
        error: err instanceof Error ? err.message : String(err)
      }
    }
  }

  private registerBuiltInTools(): void {
    this.register(
      {
        name: 'read_file',
        description:
          'Read a UTF-8 text file inside the workspace (supports head, tail, start_line/end_line, show_line_numbers).',
        inputSchema: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Workspace-relative path using "/" separators.' },
            head: { type: 'integer', minimum: 1 },
            tail: { type: 'integer', minimum: 1 },
            start_line: { type: 'integer', minimum: 1 },
            end_line: { type: 'integer', minimum: 1 },
            show_line_numbers: { type: 'boolean', default: false }
          },
          required: ['path']
        },
        annotations: { readOnlyHint: true }
      },
      async (args, ctx) => {
        const rawPath = typeof args.path === 'string' ? args.path.trim() : ''
        if (rawPath.startsWith('.elixir-forge/builtin-skills/') && ctx.resolveVirtualFile) {
          const virtualText = await ctx.resolveVirtualFile(rawPath)
          if (virtualText === null) throw new Error(`Built-in skill file not found: ${rawPath}`)
          return virtualText
        }
        const relPath = validateWorkspaceRelPath(args.path)
        const rootDir = requireRoot(ctx)
        const file = await readTextPreserveEol(rootDir, relPath)
        if (file.sensitive) throw new Error(`Sensitive file blocked from read_file: ${relPath}`)

        const lines = file.content.split(/\r?\n/)
        let sliceStart = 1
        let sliceEnd = lines.length

        if (typeof args.head === 'number' && args.head >= 1) {
          sliceEnd = Math.min(lines.length, Math.floor(args.head))
        } else if (typeof args.tail === 'number' && args.tail >= 1) {
          sliceStart = Math.max(1, lines.length - Math.floor(args.tail) + 1)
        } else if (typeof args.start_line === 'number' && typeof args.end_line === 'number') {
          sliceStart = Math.max(1, Math.floor(args.start_line))
          sliceEnd = Math.min(lines.length, Math.floor(args.end_line))
          if (sliceEnd < sliceStart) {
            throw new Error('end_line must be greater than or equal to start_line.')
          }
        }

        const picked = lines.slice(sliceStart - 1, sliceEnd)
        const showNums = Boolean(args.show_line_numbers)
        const formatted = showNums
          ? picked.map((l, idx) => `${sliceStart + idx}: ${l}`).join('\n')
          : picked.join('\n')

        if (ctx.onFileRead) {
          await Promise.resolve(ctx.onFileRead(file.relPath)).catch(() => {})
          await ctx.memory
            ?.recordFiles(rootDir, 'recent', [file.relPath], ctx.source, {
              skipBrainFreshness: true
            })
            .catch(() => {})
        } else {
          await ctx.memory
            ?.recordFiles(rootDir, 'recent', [file.relPath], ctx.source, {
              includeSymbolHash: true
            })
            .catch(() => {})
        }
        await ctx.memory
          ?.appendEvent(rootDir, {
            kind: 'read',
            summary: `read_file ${file.relPath} (L${sliceStart}-${sliceEnd})`,
            files: [file.relPath],
            source: ctx.source
          })
          .catch(() => {})
        return formatted
      }
    )

    this.register(
      {
        name: 'write_file',
        description:
          'Create or completely overwrite a UTF-8 file inside the workspace (routes through Staging Diff queue).',
        inputSchema: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Workspace-relative path using "/" separators.' },
            content: { type: 'string', description: 'Complete UTF-8 file content.' }
          },
          required: ['path', 'content']
        },
        annotations: { readOnlyHint: false, idempotentHint: true, destructiveHint: true }
      },
      async (args, ctx) => {
        const relPath = validateWorkspaceRelPath(args.path)
        if (typeof args.content !== 'string') throw new Error('Argument "content" must be a string.')
        const rootDir = requireRoot(ctx)
        let exists = true
        try {
          await readTextPreserveEol(rootDir, relPath)
        } catch {
          exists = false
        }
        return applyOrStageWrite(
          ctx,
          relPath,
          exists ? 'modify' : 'create',
          args.content,
          exists ? 'Overwrite via write_file' : 'Create via write_file'
        )
      }
    )

    this.register(
      {
        name: 'edit_file',
        description:
          'Edit an existing UTF-8 workspace file using sequential exact replacements (edits) or a unified diff patch (patch). Supports dryRun.',
        inputSchema: {
          oneOf: [
            {
              type: 'object',
              properties: {
                path: { type: 'string' },
                edits: {
                  type: 'array',
                  minItems: 1,
                  items: {
                    type: 'object',
                    properties: {
                      oldText: { type: 'string', minLength: 1 },
                      newText: { type: 'string' },
                      replaceAll: { type: 'boolean' }
                    },
                    required: ['oldText', 'newText']
                  }
                },
                dryRun: { type: 'boolean', default: false }
              },
              required: ['path', 'edits']
            },
            {
              type: 'object',
              properties: {
                path: { type: 'string' },
                patch: { type: 'string', minLength: 1 },
                dryRun: { type: 'boolean', default: false }
              },
              required: ['path', 'patch']
            }
          ]
        },
        annotations: { readOnlyHint: false, idempotentHint: false, destructiveHint: true }
      },
      async (args, ctx) => {
        const relPath = validateWorkspaceRelPath(args.path)
        const rootDir = requireRoot(ctx)
        const existing = await readTextPreserveEol(rootDir, relPath)
        if (existing.sensitive) throw new Error(`Sensitive file blocked from edit_file: ${relPath}`)

        const hasEdits = Array.isArray(args.edits)
        const hasPatch = typeof args.patch === 'string'
        if (!hasEdits && !hasPatch) {
          throw new Error('edit_file requires either "edits" array or "patch" string.')
        }

        const result = hasEdits
          ? applyExactEdits(existing.content, args.edits as ExactTextEdit[])
          : applyUnifiedDiffPatch(existing.content, args.patch as string)

        if (!result.ok) {
          throw new Error(result.error || 'edit_file failed.')
        }

        const diffText = formatSimpleUnifiedDiff(relPath, existing.content, result.content)
        if (args.dryRun) {
          return '```diff\n' + diffText + '\n```'
        }

        const msg = await applyOrStageWrite(
          ctx,
          relPath,
          'modify',
          result.content,
          hasEdits ? `edit_file (${result.appliedCount} edit(s))` : `edit_file (${result.appliedCount} hunk(s))`
        )
        return `${msg}\n\n\`\`\`diff\n${diffText}\n\`\``
      }
    )

    this.register(
      {
        name: 'search_files',
        description: 'Search workspace file names and relative paths using substring or glob matching.',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string' },
            path: { type: 'string' },
            match: { type: 'string', enum: ['auto', 'substring', 'glob'], default: 'auto' },
            case_sensitive: { type: 'boolean', default: false },
            max_results: { type: 'integer', minimum: 1, maximum: 500, default: 200 }
          }
        },
        annotations: { readOnlyHint: true }
      },
      async (args, ctx) => {
        const rootDir = requireRoot(ctx)
        const subPath = validateWorkspaceRelPath(args.path ?? '', true)
        const query = typeof args.query === 'string' && args.query.trim() ? args.query.trim() : '*'
        const matchMode = (args.match as 'auto' | 'substring' | 'glob') || 'auto'
        const caseSensitive = Boolean(args.case_sensitive)
        const maxResults = Math.max(1, Math.min(Number(args.max_results ?? 200), 500))

        const files = await collectWorkspaceFiles(rootDir, subPath)
        const useGlob =
          matchMode === 'glob' || (matchMode === 'auto' && /[*?{}]/.test(query))
        const re = useGlob ? globToRegExp(query, caseSensitive) : null
        const qLower = query.toLowerCase()

        const hits: string[] = []
        for (const rel of files) {
          const target = caseSensitive ? rel : rel.toLowerCase()
          const ok = re
            ? re.test(rel) || re.test(path.posix.basename(rel))
            : query === '*' || target.includes(caseSensitive ? query : qLower)
          if (ok) hits.push(rel)
          if (hits.length >= maxResults) break
        }
        return hits.length > 0 ? hits.join('\n') : '(no matching files)'
      }
    )

    this.register(
      {
        name: 'search_code',
        description: 'Search literal text or regex inside workspace files (skips sensitive/ignored files).',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string', minLength: 1 },
            path: { type: 'string' },
            include: { type: 'string' },
            case_sensitive: { type: 'boolean', default: false },
            match: { type: 'string', enum: ['substring', 'regex'], default: 'substring' },
            max_results: { type: 'integer', minimum: 1, maximum: 500, default: 100 },
            max_line_chars: { type: 'integer', minimum: 80, maximum: 5000, default: 500 }
          },
          required: ['query']
        },
        annotations: { readOnlyHint: true }
      },
      async (args, ctx) => {
        const rootDir = requireRoot(ctx)
        const query = typeof args.query === 'string' ? args.query : ''
        if (!query) throw new Error('Argument "query" cannot be empty.')
        const subPath = validateWorkspaceRelPath(args.path ?? '', true)
        const include = typeof args.include === 'string' ? args.include.trim() : ''
        const caseSensitive = Boolean(args.case_sensitive)
        const matchMode = args.match === 'regex' ? 'regex' : 'substring'
        const maxResults = Math.max(1, Math.min(Number(args.max_results ?? 100), 500))
        const maxLineChars = Math.max(80, Math.min(Number(args.max_line_chars ?? 500), 5000))

        const matcher = matchMode === 'regex' ? new RegExp(query, caseSensitive ? '' : 'i') : null
        const qNeedle = caseSensitive ? query : query.toLowerCase()
        const includeRe = include ? globToRegExp(include, false) : null

        const files = await collectWorkspaceFiles(rootDir, subPath)
        const linesOut: string[] = []
        let limited = false

        for (const rel of files) {
          if (isSensitiveFile(path.posix.basename(rel))) continue
          if (includeRe && !includeRe.test(rel) && !includeRe.test(path.posix.basename(rel))) continue
          let file
          try {
            file = await readTextPreserveEol(rootDir, rel)
          } catch {
            continue
          }
          if (file.sensitive) continue
          const lines = file.content.split(/\r?\n/)
          for (let i = 0; i < lines.length; i += 1) {
            const lineText = lines[i]
            const hit = matcher
              ? matcher.test(lineText)
              : (caseSensitive ? lineText : lineText.toLowerCase()).includes(qNeedle)
            if (!hit) continue
            const cropped =
              lineText.length > maxLineChars
                ? lineText.slice(0, maxLineChars) + '...'
                : lineText
            linesOut.push(`${rel}:${i + 1}: ${cropped}`)
            if (linesOut.length >= maxResults) {
              limited = true
              break
            }
          }
          if (limited) break
        }

        await ctx.memory
          ?.appendEvent(rootDir, {
            kind: 'search',
            summary: `search_code "${query}" (${linesOut.length} match(es))`,
            source: ctx.source
          })
          .catch(() => {})

        if (linesOut.length === 0) return '(no matches)'
        return limited
          ? `${linesOut.join('\n')}\n[limited to ${maxResults} matches]`
          : linesOut.join('\n')
      }
    )

    this.register(
      {
        name: 'execute_command',
        description: 'Execute a short-lived command inside the workspace (guarded by CommandGuard approval).',
        inputSchema: {
          type: 'object',
          properties: {
            command: { type: 'string', minLength: 1 },
            path: { type: 'string' },
            profile: { type: 'string' },
            timeout: { type: 'integer', minimum: 1000, maximum: 120000, default: 60000 }
          },
          required: ['command']
        }
      },
      async (args, ctx) => {
        if (!ctx.executeCommand) {
          throw new Error('execute_command is not available in this context.')
        }
        const command = typeof args.command === 'string' ? args.command.trim() : ''
        if (!command) throw new Error('Argument "command" cannot be empty.')
        return ctx.executeCommand({
          command,
          path: typeof args.path === 'string' ? args.path : undefined,
          profile: typeof args.profile === 'string' ? args.profile : undefined,
          timeout: typeof args.timeout === 'number' ? args.timeout : undefined
        })
      }
    )

    this.register(
      {
        name: 'attach_file',
        description: 'Attach a workspace TXT, image, or PDF file (<=20 MB) to the active AI conversation.',
        inputSchema: {
          type: 'object',
          properties: {
            path: { type: 'string' }
          },
          required: ['path']
        },
        annotations: { readOnlyHint: true }
      },
      async (args, ctx) => {
        if (!ctx.attachFile) {
          throw new Error('attach_file is only available for Web/CDP conversations.')
        }
        const relPath = validateWorkspaceRelPath(args.path)
        return ctx.attachFile(relPath)
      }
    )

    this.register(
      {
        name: 'run_in_terminal',
        description: 'Run a command in a persistent background/visible terminal session and return session_id.',
        inputSchema: {
          type: 'object',
          properties: {
            command: { type: 'string', minLength: 1 },
            path: { type: 'string' },
            profile: { type: 'string' },
            auto_focus: { type: 'boolean', default: true }
          },
          required: ['command']
        }
      },
      async (args, ctx) => {
        if (!ctx.runInTerminal) {
          throw new Error('run_in_terminal is not available in this context.')
        }
        const command = typeof args.command === 'string' ? args.command.trim() : ''
        if (!command) throw new Error('Argument "command" cannot be empty.')
        return ctx.runInTerminal({
          command,
          path: typeof args.path === 'string' ? args.path : undefined,
          profile: typeof args.profile === 'string' ? args.profile : undefined,
          auto_focus: typeof args.auto_focus === 'boolean' ? args.auto_focus : true
        })
      }
    )

    this.register(
      {
        name: 'terminal_session',
        description: 'Manage persistent terminal sessions: list, read recent output, stop (SIGINT), or close.',
        inputSchema: {
          type: 'object',
          properties: {
            action: { type: 'string', enum: ['list', 'read', 'stop', 'close'] },
            session_id: { type: 'string' },
            tail_lines: { type: 'integer', minimum: 1, maximum: 2000, default: 200 },
            delay_seconds: { type: 'integer', minimum: 0, maximum: 10, default: 0 }
          },
          required: ['action']
        }
      },
      async (args, ctx) => {
        if (!ctx.terminalSession) {
          throw new Error('terminal_session is not available in this context.')
        }
        const action = args.action as 'list' | 'read' | 'stop' | 'close'
        if (!['list', 'read', 'stop', 'close'].includes(action)) {
          throw new Error('Invalid terminal_session action.')
        }
        return ctx.terminalSession({
          action,
          session_id: typeof args.session_id === 'string' ? args.session_id : undefined,
          tail_lines: typeof args.tail_lines === 'number' ? args.tail_lines : undefined,
          delay_seconds: typeof args.delay_seconds === 'number' ? args.delay_seconds : undefined
        })
      }
    )
  }
}
