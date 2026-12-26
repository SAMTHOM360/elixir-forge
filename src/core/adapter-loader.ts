import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'

export type AdapterAuthMode = 'webview-or-cdp' | 'cdp-recommended' | 'webview-only'
export type AdapterCategory = 'built-in' | 'custom'

export interface SiteAdapterSelectors {
  input: string
  sendButton: string
  responseContainer: string
  stopButton: string
}

export interface SiteAdapter {
  schemaVersion: 1
  id: string
  name: string
  url: string
  category: AdapterCategory
  enabled: boolean
  authMode: AdapterAuthMode
  selectors: SiteAdapterSelectors
  limitKeywords: string[]
  maxInputChars?: number
  notes?: string
}

export interface AdapterLoadIssue {
  file: string
  error: string
}

export interface LoadAdaptersResult {
  adapters: SiteAdapter[]
  issues: AdapterLoadIssue[]
}

const SAFE_ID_RE = /^[a-z0-9][a-z0-9-_]{0,63}$/
const VALID_AUTH_MODES = new Set<AdapterAuthMode>([
  'webview-or-cdp',
  'cdp-recommended',
  'webview-only'
])

export class AdapterValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AdapterValidationError'
  }
}

export function validateSiteAdapter(raw: unknown): SiteAdapter {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new AdapterValidationError('Adapter JSON must be an object.')
  }
  const obj = raw as Record<string, unknown>

  if (obj.schemaVersion !== 1) {
    throw new AdapterValidationError('schemaVersion must be 1.')
  }
  if (typeof obj.id !== 'string' || !SAFE_ID_RE.test(obj.id)) {
    throw new AdapterValidationError('id must match /^[a-z0-9][a-z0-9-_]{0,63}$/.')
  }
  if (typeof obj.name !== 'string' || obj.name.trim().length === 0) {
    throw new AdapterValidationError('name must be a non-empty string.')
  }
  if (typeof obj.url !== 'string') {
    throw new AdapterValidationError('url must be a string.')
  }

  let parsedUrl: URL
  try {
    parsedUrl = new URL(obj.url)
  } catch {
    throw new AdapterValidationError(`Invalid adapter URL: "${obj.url}"`) 
  }
  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    throw new AdapterValidationError(`Adapter URL must use http or https: "${obj.url}"`) 
  }

  const category: AdapterCategory = obj.category === 'custom' ? 'custom' : 'built-in'
  const enabled = typeof obj.enabled === 'boolean' ? obj.enabled : true
  const authMode: AdapterAuthMode = VALID_AUTH_MODES.has(obj.authMode as AdapterAuthMode)
    ? (obj.authMode as AdapterAuthMode)
    : 'webview-or-cdp'

  if (!obj.selectors || typeof obj.selectors !== 'object' || Array.isArray(obj.selectors)) {
    throw new AdapterValidationError('selectors must be an object.')
  }
  const sel = obj.selectors as Record<string, unknown>
  for (const key of ['input', 'sendButton', 'responseContainer'] as const) {
    if (typeof sel[key] !== 'string' || sel[key].trim().length === 0) {
      throw new AdapterValidationError(`selectors.${key} must be a non-empty CSS selector string.`)
    }
  }
  const stopButton = typeof sel.stopButton === 'string' ? sel.stopButton : ''

  if (!Array.isArray(obj.limitKeywords)) {
    throw new AdapterValidationError('limitKeywords must be an array of strings.')
  }
  const limitKeywords = obj.limitKeywords
    .filter((k): k is string => typeof k === 'string' && k.trim().length > 0)
    .map((k) => k.trim())

  let maxInputChars: number | undefined
  if (obj.maxInputChars !== undefined) {
    if (
      typeof obj.maxInputChars !== 'number' ||
      !Number.isFinite(obj.maxInputChars) ||
      obj.maxInputChars < 500
    ) {
      throw new AdapterValidationError('maxInputChars must be a finite number >= 500.')
    }
    maxInputChars = Math.floor(obj.maxInputChars)
  }

  const notes = typeof obj.notes === 'string' ? obj.notes : undefined

  return {
    schemaVersion: 1,
    id: obj.id,
    name: obj.name.trim(),
    url: parsedUrl.toString(),
    category,
    enabled,
    authMode,
    selectors: {
      input: sel.input as string,
      sendButton: sel.sendButton as string,
      responseContainer: sel.responseContainer as string,
      stopButton
    },
    limitKeywords,
    ...(maxInputChars !== undefined ? { maxInputChars } : {}),
    ...(notes !== undefined ? { notes } : {})
  }
}

/**
 * Loads all JSON adapters from one or more directories (later dirs override earlier
 * ones with the same adapter id, allowing user custom overrides).
 * Skips template files starting with '_'.
 */
export async function loadAdaptersFromDirs(dirs: string[]): Promise<LoadAdaptersResult> {
  const byId = new Map<string, SiteAdapter>()
  const issues: AdapterLoadIssue[] = []

  for (const dir of dirs) {
    let files: string[]
    try {
      files = await readdir(dir)
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException)?.code
      if (code === 'ENOENT') continue
      throw err
    }

    files.sort((a, b) => a.localeCompare(b))
    for (const file of files) {
      if (!file.endsWith('.json') || file.startsWith('_')) continue
      const fullPath = path.join(dir, file)
      try {
        const rawText = await readFile(fullPath, 'utf8')
        const parsed = JSON.parse(rawText) as unknown
        const adapter = validateSiteAdapter(parsed)
        byId.set(adapter.id, adapter)
      } catch (err: unknown) {
        issues.push({
          file: fullPath,
          error: err instanceof Error ? err.message : 'Unknown adapter parse error'
        })
      }
    }
  }

  const adapters = Array.from(byId.values()).sort((a, b) => {
    if (a.category !== b.category) return a.category === 'built-in' ? -1 : 1
    return a.name.localeCompare(b.name)
  })

  return { adapters, issues }
}

export async function saveCustomAdapter(dir: string, adapterInput: SiteAdapter): Promise<string> {
  const validated = validateSiteAdapter({ ...adapterInput, category: 'custom' })
  await mkdir(dir, { recursive: true })
  const targetPath = path.join(dir, `${validated.id}.json`)
  await writeFile(targetPath, `${JSON.stringify(validated, null, 2)}\n`, 'utf8')
  return targetPath
}

/** Checks whether extracted page text matches any rate-limit keyword on the adapter. */
export function detectRateLimitSignal(text: string, adapter: Pick<SiteAdapter, 'limitKeywords'>): string | null {
  if (!text) return null
  const lower = text.toLowerCase()
  for (const kw of adapter.limitKeywords) {
    if (lower.includes(kw.toLowerCase())) {
      return kw
    }
  }
  return null
}
