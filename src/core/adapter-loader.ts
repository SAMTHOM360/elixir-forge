import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'

export type AdapterAuthMode = 'webview-or-cdp' | 'cdp-recommended' | 'webview-only'
export type AdapterCategory = 'built-in' | 'custom'
export type AdapterThinkingMode = 'none' | 'toggle' | 'levels'

export interface SiteAdapterSelectors {
  input: string
  sendButton: string
  responseContainer: string
  stopButton: string
}

export interface AdapterModelOption {
  id: string
  label: string
  badge?: string
  matchText?: string
}

export interface AdapterControlSelectors {
  modelTrigger?: string
  modelOption?: string
  thinkingToggle?: string
  thinkingMenuTrigger?: string
  searchToggle?: string
  thinkingTrigger?: string
  thinkingOption?: string
  temperatureInput?: string
  systemPromptInput?: string
}

export interface SiteAdapterControls {
  models?: AdapterModelOption[]
  thinkingMode: AdapterThinkingMode
  thinkingLabel?: string
  thinkingLevels?: string[]
  supportsSearchToggle?: boolean
  searchLabel?: string
  supportsTemperature?: boolean
  temperatureMin?: number
  temperatureMax?: number
  temperatureStep?: number
  defaultTemperature?: number
  supportsSystemPrompt?: boolean
  selectors?: AdapterControlSelectors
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
  /** Drop the Electron and app tokens from this site's User-Agent. */
  cleanUserAgent?: boolean
  controls?: SiteAdapterControls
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
const VALID_THINKING_MODES = new Set<AdapterThinkingMode>(['none', 'toggle', 'levels'])

function validateAdapterControls(raw: unknown): SiteAdapterControls {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new AdapterValidationError('controls must be an object.')
  }
  const c = raw as Record<string, unknown>
  const thinkingMode: AdapterThinkingMode = VALID_THINKING_MODES.has(
    c.thinkingMode as AdapterThinkingMode
  )
    ? (c.thinkingMode as AdapterThinkingMode)
    : 'none'

  let models: AdapterModelOption[] | undefined
  if (c.models !== undefined) {
    if (!Array.isArray(c.models)) {
      throw new AdapterValidationError('controls.models must be an array.')
    }
    models = c.models
      .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object' && !Array.isArray(m)))
      .map((m) => {
        if (typeof m.id !== 'string' || !m.id.trim()) {
          throw new AdapterValidationError('Each model option requires a non-empty string id.')
        }
        if (typeof m.label !== 'string' || !m.label.trim()) {
          throw new AdapterValidationError('Each model option requires a non-empty string label.')
        }
        return {
          id: m.id.trim(),
          label: m.label.trim(),
          ...(typeof m.badge === 'string' && m.badge.trim() ? { badge: m.badge.trim() } : {}),
          ...(typeof m.matchText === 'string' && m.matchText.trim()
            ? { matchText: m.matchText.trim() }
            : {})
        }
      })
  }

  let thinkingLevels: string[] | undefined
  if (c.thinkingLevels !== undefined) {
    if (!Array.isArray(c.thinkingLevels)) {
      throw new AdapterValidationError('controls.thinkingLevels must be an array of strings.')
    }
    thinkingLevels = c.thinkingLevels
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .map((v) => v.trim())
  }

  const numOpt = (key: string): number | undefined => {
    const v = c[key]
    if (v === undefined) return undefined
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      throw new AdapterValidationError(`controls.${key} must be a finite number.`)
    }
    return v
  }

  const temperatureMin = numOpt('temperatureMin')
  const temperatureMax = numOpt('temperatureMax')
  const temperatureStep = numOpt('temperatureStep')
  const defaultTemperature = numOpt('defaultTemperature')
  if (
    temperatureMin !== undefined &&
    temperatureMax !== undefined &&
    temperatureMax < temperatureMin
  ) {
    throw new AdapterValidationError('controls.temperatureMax must be >= temperatureMin.')
  }

  let selectors: AdapterControlSelectors | undefined
  if (c.selectors !== undefined) {
    if (!c.selectors || typeof c.selectors !== 'object' || Array.isArray(c.selectors)) {
      throw new AdapterValidationError('controls.selectors must be an object.')
    }
    const s = c.selectors as Record<string, unknown>
    const strOpt = (key: string): string | undefined =>
      typeof s[key] === 'string' && (s[key] as string).trim().length > 0
        ? (s[key] as string).trim()
        : undefined
    selectors = {
      ...(strOpt('modelTrigger') ? { modelTrigger: strOpt('modelTrigger') } : {}),
      ...(strOpt('modelOption') ? { modelOption: strOpt('modelOption') } : {}),
      ...(strOpt('thinkingToggle') ? { thinkingToggle: strOpt('thinkingToggle') } : {}),
      ...(strOpt('thinkingMenuTrigger') ? { thinkingMenuTrigger: strOpt('thinkingMenuTrigger') } : {}),
      ...(strOpt('searchToggle') ? { searchToggle: strOpt('searchToggle') } : {}),
      ...(strOpt('thinkingTrigger') ? { thinkingTrigger: strOpt('thinkingTrigger') } : {}),
      ...(strOpt('thinkingOption') ? { thinkingOption: strOpt('thinkingOption') } : {}),
      ...(strOpt('temperatureInput') ? { temperatureInput: strOpt('temperatureInput') } : {}),
      ...(strOpt('systemPromptInput') ? { systemPromptInput: strOpt('systemPromptInput') } : {})
    }
  }

  return {
    ...(models ? { models } : {}),
    thinkingMode,
    ...(typeof c.thinkingLabel === 'string' && c.thinkingLabel.trim()
      ? { thinkingLabel: c.thinkingLabel.trim() }
      : {}),
    ...(typeof c.supportsSearchToggle === 'boolean'
      ? { supportsSearchToggle: c.supportsSearchToggle }
      : {}),
    ...(typeof c.searchLabel === 'string' && c.searchLabel.trim()
      ? { searchLabel: c.searchLabel.trim() }
      : {}),
    ...(thinkingLevels ? { thinkingLevels } : {}),
    ...(typeof c.supportsTemperature === 'boolean'
      ? { supportsTemperature: c.supportsTemperature }
      : {}),
    ...(temperatureMin !== undefined ? { temperatureMin } : {}),
    ...(temperatureMax !== undefined ? { temperatureMax } : {}),
    ...(temperatureStep !== undefined ? { temperatureStep } : {}),
    ...(defaultTemperature !== undefined ? { defaultTemperature } : {}),
    ...(typeof c.supportsSystemPrompt === 'boolean'
      ? { supportsSystemPrompt: c.supportsSystemPrompt }
      : {}),
    ...(selectors && Object.keys(selectors).length > 0 ? { selectors } : {})
  }
}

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

  const controls = obj.controls !== undefined ? validateAdapterControls(obj.controls) : undefined
  const notes = typeof obj.notes === 'string' ? obj.notes : undefined
  const cleanUserAgent = obj.cleanUserAgent === true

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
    ...(controls !== undefined ? { controls } : {}),
    ...(cleanUserAgent ? { cleanUserAgent } : {}),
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
