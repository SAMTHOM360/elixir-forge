export interface McpToolAnnotations {
  readOnlyHint?: boolean
  idempotentHint?: boolean
  destructiveHint?: boolean
}

export interface ToolDescriptor {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  annotations?: McpToolAnnotations
  server?: string
}

export interface McpCallEnvelope {
  mcp_action: 'call'
  name: string
  purpose: string
  arguments: Record<string, unknown>
}

export interface McpResultEnvelope {
  mcp_action: 'result'
  name: string
  status: 'success' | 'error'
  output?: string
  error?: string
}

export interface ParsedMcpCallsResult {
  calls: McpCallEnvelope[]
  errors: string[]
}

const ALLOWED_CALL_KEYS = new Set(['mcp_action', 'name', 'purpose', 'arguments'])

function extractBalancedJsonObjects(text: string): string[] {
  const out: string[] = []
  let i = 0
  while (i < text.length) {
    if (text[i] !== '{') {
      i += 1
      continue
    }
    const start = i
    let depth = 0
    let inString = false
    let escaped = false
    let foundEnd = -1

    for (let j = i; j < text.length; j += 1) {
      const ch = text[j]
      if (inString) {
        if (escaped) {
          escaped = false
        } else if (ch === '\\') {
          escaped = true
        } else if (ch === '"') {
          inString = false
        }
        continue
      }
      if (ch === '"') {
        inString = true
      } else if (ch === '{') {
        depth += 1
      } else if (ch === '}') {
        depth -= 1
        if (depth === 0) {
          foundEnd = j
          break
        }
      }
    }

    if (foundEnd > start) {
      const slice = text.slice(start, foundEnd + 1)
      if (slice.includes('"mcp_action"')) {
        out.push(slice)
      }
      i = foundEnd + 1
    } else {
      i += 1
    }
  }
  return out
}

function extractFencedCandidates(text: string): string[] {
  const candidates: string[] = []
  const fenceRe = /`{3,}[^\n]*\n([\s\S]*?)`{3,}/g
  let match: RegExpExecArray | null
  while ((match = fenceRe.exec(text)) !== null) {
    const body = match[1].trim()
    if (!body || !body.includes('"mcp_action"')) continue
    candidates.push(body)
  }
  return candidates
}

function validateCallObject(raw: unknown): { call?: McpCallEnvelope; error?: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { error: 'Tool call must be a single JSON object, not an array or primitive.' }
  }
  const obj = raw as Record<string, unknown>
  if (obj.mcp_action !== 'call') {
    return {}
  }

  const extraKeys = Object.keys(obj).filter((k) => !ALLOWED_CALL_KEYS.has(k))
  if (extraKeys.length > 0) {
    return { error: `Unexpected top-level field(s) in tool call: ${extraKeys.join(', ')}` }
  }
  if (typeof obj.name !== 'string' || !obj.name.trim()) {
    return { error: 'Tool call missing non-empty string field "name".' }
  }
  if (typeof obj.purpose !== 'string' || !obj.purpose.trim()) {
    return { error: `Tool call "${obj.name}" missing non-empty string field "purpose".` }
  }
  const args = obj.arguments
  if (args !== undefined && (!args || typeof args !== 'object' || Array.isArray(args))) {
    return { error: `Tool call "${obj.name}" field "arguments" must be a JSON object.` }
  }

  return {
    call: {
      mcp_action: 'call',
      name: obj.name.trim(),
      purpose: obj.purpose.trim(),
      arguments: (args as Record<string, unknown>) ?? {}
    }
  }
}

/**
 * Parses mcp_action JSON tool calls from both fenced code blocks and raw rendered text.
 * Resilient against web markdown renderers that strip fence language tags or alter backticks.
 */
export function parseMcpToolCalls(rawText: string): ParsedMcpCallsResult {
  const calls: McpCallEnvelope[] = []
  const errors: string[] = []
  const seenErrors = new Set<string>()
  const seenFingerprints = new Set<string>()
  const pushError = (msg: string): void => {
    if (seenErrors.has(msg)) return
    seenErrors.add(msg)
    errors.push(msg)
  }

  const ingestCandidate = (candidate: string, fromFence: boolean): void => {
    const trimmed = candidate.trim()
    if (!trimmed) return

    if (trimmed.startsWith('[')) {
      try {
        const arr = JSON.parse(trimmed) as unknown
        if (Array.isArray(arr) && arr.some((x) => (x as Record<string, unknown>)?.mcp_action === 'call')) {
          pushError('Multiple tool calls must use separate JSON blocks, not a JSON array.')
          return
        }
      } catch {
        // Not valid JSON array.
      }
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch (err: unknown) {
      if (fromFence && trimmed.includes('"mcp_action"') && trimmed.includes('"call"')) {
        pushError(`Malformed JSON tool call block: ${err instanceof Error ? err.message : 'parse error'}`)
      }
      return
    }

    const checked = validateCallObject(parsed)
    if (checked.error) {
      if (fromFence || checked.error.includes('Unexpected') || checked.error.includes('missing')) {
        pushError(checked.error)
      }
      return
    }
    if (!checked.call) return

    const fp = JSON.stringify([
      checked.call.name,
      checked.call.purpose,
      checked.call.arguments
    ])
    if (seenFingerprints.has(fp)) return
    seenFingerprints.add(fp)
    calls.push(checked.call)
  }

  const fenced = extractFencedCandidates(rawText)
  for (const block of fenced) {
    ingestCandidate(block, true)
  }

  // Detect unfenced JSON arrays containing mcp_action calls (e.g. [{"mcp_action":"call",...}])
  const trimmedAll = rawText.trim()
  if (trimmedAll.startsWith('[') && trimmedAll.includes('"mcp_action"')) {
    try {
      const arr = JSON.parse(trimmedAll) as unknown
      if (Array.isArray(arr) && arr.some((x) => (x as Record<string, unknown>)?.mcp_action === 'call')) {
        pushError('Multiple tool calls must use separate JSON blocks, not a JSON array.')
        return { calls, errors }
      }
    } catch {
      // Fall through to object extraction.
    }
  }

  const balanced = extractBalancedJsonObjects(rawText)
  for (const objStr of balanced) {
    ingestCandidate(objStr, false)
  }

  return { calls, errors }
}

/** Returns true when parsed text looks like protocol documentation rather than a live tool call. */
export function isProtocolTemplateCall(call: McpCallEnvelope): boolean {
  if (call.name === 'tool name' || call.name === 'tool_name') return true
  if (call.purpose === 'brief reason for this action') return true
  return false
}

export function formatMcpResultBlock(result: McpResultEnvelope): string {
  return '```json\n' + JSON.stringify(result, null, 2) + '\n```'
}

export function formatMcpResults(results: McpResultEnvelope[]): string {
  return results.map(formatMcpResultBlock).join('\n\n')
}
