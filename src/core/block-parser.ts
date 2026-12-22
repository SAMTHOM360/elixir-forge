import { normalizeToLf } from './eol'
import { normalizeRelPath } from './workspace-jail'

export interface ReadCommand {
  type: 'read'
  paths: string[]
}

export interface SearchCommand {
  type: 'search'
  query: string
  include?: string
}

export interface WriteCommand {
  type: 'write'
  relPath: string
  kind: 'create' | 'modify' | 'delete'
  content: string
  summary?: string
}

export interface PatchHunk {
  search: string
  replace: string
}

export interface PatchCommand {
  type: 'patch'
  relPath: string
  hunks: PatchHunk[]
  summary?: string
}

export type ParsedBlockCommand = ReadCommand | SearchCommand | WriteCommand | PatchCommand

export interface ParseBlocksResult {
  commands: ParsedBlockCommand[]
  errors: string[]
}

function parseAttributes(rawAttrs: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  const attrRe = /([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+))/g
  let match: RegExpExecArray | null
  while ((match = attrRe.exec(rawAttrs)) !== null) {
    const key = match[1].toLowerCase()
    const val = match[2] ?? match[3] ?? match[4] ?? ''
    attrs[key] = val
  }
  return attrs
}

function extractBodyHeaders(
  body: string,
  requireSeparatorForContent: boolean
): { headers: Record<string, string>; content: string } {
  const lines = body.split('\n')
  const headers: Record<string, string> = {}
  let idx = 0
  let sawHeader = false

  while (idx < lines.length) {
    const line = lines[idx]
    const trimmed = line.trim()
    if (!trimmed) {
      if (sawHeader) {
        idx += 1
        continue
      }
      break
    }
    const kv = /^(path|kind|summary)\s*:\s*(.+)$/i.exec(trimmed)
    if (kv) {
      headers[kv[1].toLowerCase()] = kv[2].trim()
      sawHeader = true
      idx += 1
      continue
    }
    if (sawHeader && trimmed === '---') {
      idx += 1
      break
    }
    break
  }

  if (!sawHeader) {
    return { headers: {}, content: body }
  }
  if (requireSeparatorForContent && lines[idx - 1]?.trim() !== '---') {
    // Only consume leading metadata if we didn't accidentally stop mid-code; if headers existed
    // without '---', content starts at idx.
    return { headers, content: lines.slice(idx).join('\n') }
  }
  return { headers, content: lines.slice(idx).join('\n') }
}

function parsePatchHunks(body: string): PatchHunk[] {
  const hunks: PatchHunk[] = []
  const hunkRe = /<{5,9}\s*SEARCH\r?\n([\s\S]*?)\r?\n={5,9}\r?\n([\s\S]*?)\r?\n>{5,9}\s*REPLACE/g
  let match: RegExpExecArray | null
  while ((match = hunkRe.exec(body)) !== null) {
    hunks.push({
      search: normalizeToLf(match[1]),
      replace: normalizeToLf(match[2])
    })
  }
  return hunks
}

/**
 * Parses structured ElixirForge fenced blocks (`elixir-read`, `elixir-search`,
 * `elixir-write`, `elixir-patch`) out of any web-AI markdown response.
 * Supports 3+ backticks so markdown files with nested code blocks parse cleanly.
 */
export function parseElixirBlocks(responseText: string): ParseBlocksResult {
  const normalized = normalizeToLf(responseText)
  const lines = normalized.split('\n')

  const commands: ParsedBlockCommand[] = []
  const errors: string[] = []

  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    const openMatch = /^\s*(`{3,})\s*(elixir-(?:read|search|write|patch))\b(.*)$/i.exec(line)
    if (!openMatch) {
      i += 1
      continue
    }

    const fence = openMatch[1]
    const tag = openMatch[2].toLowerCase()
    const rawAttrs = openMatch[3].trim()
    const closeRe = new RegExp(`^\\s*${fence}\\s*$`)

    const bodyLines: string[] = []
    i += 1
    let closed = false
    while (i < lines.length) {
      if (closeRe.test(lines[i])) {
        closed = true
        i += 1
        break
      }
      bodyLines.push(lines[i])
      i += 1
    }

    if (!closed) {
      errors.push(`Unclosed ${tag} block starting near "${line.trim()}".`)
      continue
    }

    const body = bodyLines.join('\n')
    const attrs = parseAttributes(rawAttrs)

    try {
      if (tag === 'elixir-read') {
        const paths = body
          .split('\n')
          .map((l) => l.trim().replace(/^[-*]\s*/, ''))
          .filter((l) => l.length > 0 && !l.startsWith('#'))
          .map((p) => normalizeRelPath(p))
          .filter((p) => p.length > 0)

        if (paths.length === 0) {
          errors.push('elixir-read block contained no valid file paths.')
          continue
        }
        commands.push({ type: 'read', paths })
        continue
      }

      if (tag === 'elixir-search') {
        let query = ''
        let include: string | undefined
        for (const rawLine of body.split('\n')) {
          const trimmed = rawLine.trim()
          if (!trimmed) continue
          if (/^query\s*:/i.test(trimmed)) {
            query = trimmed.replace(/^query\s*:/i, '').trim()
          } else if (/^include\s*:/i.test(trimmed)) {
            include = trimmed.replace(/^include\s*:/i, '').trim() || undefined
          } else if (!query) {
            query = trimmed
          }
        }
        if (!query) {
          errors.push('elixir-search block had an empty query.')
          continue
        }
        commands.push({ type: 'search', query, include })
        continue
      }

      if (tag === 'elixir-write') {
        const { headers, content: bodyContent } = extractBodyHeaders(body, true)
        const rawPath = attrs.path || headers.path
        if (!rawPath) {
          errors.push('elixir-write block missing required path.')
          continue
        }
        const relPath = normalizeRelPath(rawPath)
        if (!relPath) {
          errors.push('elixir-write block path cannot target workspace root.')
          continue
        }
        const rawKind = (attrs.kind || headers.kind || 'modify').toLowerCase()
        if (rawKind !== 'create' && rawKind !== 'modify' && rawKind !== 'delete') {
          errors.push(`Invalid kind="${rawKind}" in elixir-write for "${relPath}".`)
          continue
        }
        commands.push({
          type: 'write',
          relPath,
          kind: rawKind,
          content: rawKind === 'delete' ? '' : bodyContent,
          summary: attrs.summary || headers.summary
        })
        continue
      }

      if (tag === 'elixir-patch') {
        const { headers, content: patchBody } = extractBodyHeaders(body, false)
        const rawPath = attrs.path || headers.path
        if (!rawPath) {
          errors.push('elixir-patch block missing required path.')
          continue
        }
        const relPath = normalizeRelPath(rawPath)
        if (!relPath) {
          errors.push('elixir-patch block path cannot target workspace root.')
          continue
        }
        const hunks = parsePatchHunks(patchBody)
        if (hunks.length === 0) {
          errors.push(`elixir-patch for "${relPath}" contained no valid SEARCH/REPLACE hunks.`)
          continue
        }
        commands.push({
          type: 'patch',
          relPath,
          hunks,
          summary: attrs.summary || headers.summary
        })
      }
    } catch (err: unknown) {
      errors.push(err instanceof Error ? err.message : `Failed to parse ${tag} block.`)
    }
  }

  return { commands, errors }
}

export type ApplyPatchResult =
  | { ok: true; content: string }
  | { ok: false; error: string }

/**
 * Applies SEARCH/REPLACE hunks sequentially to LF-normalized file text.
 * Uses exact matching first, then falls back to trailing-whitespace-trimmed line matching.
 */
export function applyPatchHunks(baseContent: string, hunks: PatchHunk[]): ApplyPatchResult {
  let current = normalizeToLf(baseContent)

  for (let idx = 0; idx < hunks.length; idx += 1) {
    const hunk = hunks[idx]
    const exactMatches: number[] = []
    let searchFrom = 0
    while (searchFrom <= current.length) {
      const found = current.indexOf(hunk.search, searchFrom)
      if (found === -1) break
      const end = found + hunk.search.length
      const startsAtLine = found === 0 || current[found - 1] === '\n'
      const endsAtLine = end === current.length || current[end] === '\n'
      if (startsAtLine && endsAtLine) {
        exactMatches.push(found)
      }
      searchFrom = found + 1
    }
    if (exactMatches.length > 1) {
      return {
        ok: false,
        error: `Hunk #${idx + 1} matched multiple locations; include more surrounding context.`
      }
    }
    if (exactMatches.length === 1) {
      const pos = exactMatches[0]
      current =
        current.slice(0, pos) +
        hunk.replace +
        current.slice(pos + hunk.search.length)
      continue
    }

    // Fallback: line-by-line match ignoring trailing spaces on each line.
    const fileLines = current.split('\n')
    const searchLines = hunk.search.split('\n').map((l) => l.trimEnd())
    const matchesAt: number[] = []
    for (let start = 0; start <= fileLines.length - searchLines.length; start += 1) {
      let matched = true
      for (let offset = 0; offset < searchLines.length; offset += 1) {
        if (fileLines[start + offset].trimEnd() !== searchLines[offset]) {
          matched = false
          break
        }
      }
      if (matched) matchesAt.push(start)
    }

    if (matchesAt.length === 0) {
      return {
        ok: false,
        error: `Hunk #${idx + 1} SEARCH block was not found in target file.`
      }
    }
    if (matchesAt.length > 1) {
      return {
        ok: false,
        error: `Hunk #${idx + 1} matched multiple locations; include more surrounding context.`
      }
    }

    const pos = matchesAt[0]
    const replacementLines = hunk.replace.split('\n')
    fileLines.splice(pos, searchLines.length, ...replacementLines)
    current = fileLines.join('\n')
  }

  return { ok: true, content: current }
}

/** Compact prompt instructions injected once to teach any free web AI ElixirForge's block syntax. */
export function buildElixirPromptInstructions(): string {
  return [
    'When you need workspace files or want to propose code changes in ElixirForge, use these fenced blocks:',
    '',
    '1) Read files:',
    '```elixir-read',
    'src/path/to/file.ts',
    '```',
    '',
    '2) Search text:',
    '```elixir-search',
    'query: symbolName',
    'include: *.ts',
    '```',
    '',
    '3) Patch an existing file (preferred for edits — saves tokens):',
    '```elixir-patch',
    'path: src/path/to/file.ts',
    'summary: short reason',
    '<<<<<<< SEARCH',
    'exact existing lines',
    '=======',
    'new replacement lines',
    '>>>>>>> REPLACE',
    '```',
    '',
    '4) Create, overwrite, or delete a file:',
    '```elixir-write',
    'path: src/path/to/file.ts',
    'kind: create',
    'summary: short reason',
    '---',
    'full file content (omit for kind: delete)',
    '```',
    '',
    'Rules: Always use workspace-relative paths with "/". Never omit lines inside SEARCH. Proposed edits go to Staging Diff for user review.'
  ].join('\n')
}
