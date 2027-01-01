export interface ElectronCookieLike {
  name: string
  value: string
  domain?: string
  path?: string
  secure?: boolean
  httpOnly?: boolean
  sameSite?: string
  expirationDate?: number
  session?: boolean
}

export interface ElectronCookieSetDetails {
  url: string
  name: string
  value: string
  domain?: string
  path?: string
  secure?: boolean
  httpOnly?: boolean
  sameSite?: 'unspecified' | 'no_restriction' | 'lax' | 'strict'
  expirationDate?: number
}

export type CdpSameSite = 'Strict' | 'Lax' | 'None'

/** 15 days in milliseconds for non-Google session expiry safety guard. */
export const SESSION_EXPIRY_WARN_MS = 15 * 24 * 60 * 60 * 1000

export interface CdpCookieParam {
  name: string
  value: string
  url?: string
  domain?: string
  path?: string
  secure?: boolean
  httpOnly?: boolean
  sameSite?: CdpSameSite
  expires?: number
}

export type GhostProfileState =
  | 'stopped'
  | 'starting'
  | 'syncing'
  | 'logging-in'
  | 'ready'
  | 'needs-login'
  | 'error'

export interface GhostLiveControlsSnapshot {
  currentModelId?: string
  currentModelLabel?: string
  currentThinkingLevel?: string
  thinkingLevels?: string[]
  models?: Array<{ id: string; label: string; matchText: string }>
  hasTemperature?: boolean
  updatedAt?: string
}

export interface GhostTargetStatus {
  accountId: string
  profileId?: string
  adapterId: string
  label: string
  state: GhostProfileState
  port?: number
  wsUrl?: string
  targetUrl?: string
  lastSyncedAt?: string
  syncedCookieCount?: number
  /** Epoch ms when idle auto-stop fires (undefined while paused or stopped). */
  idleStopAt?: number
  /** True while an operation/stream is active and the idle sleep timer is paused. */
  idleTimerPaused?: boolean
  /** Live model, thinking levels, and starred models scraped from the active Ghost tab. */
  liveControls?: GhostLiveControlsSnapshot
  errorMessage?: string
}

export interface GhostCdpTargetCandidate {
  id: string
  title: string
  url: string
  webSocketDebuggerUrl: string
  type?: string
}

const GOOGLE_AUTH_COOKIE_HOSTS = [
  'google.com',
  'googleapis.com',
  'gstatic.com',
  'googleusercontent.com',
  'withgoogle.com'
]

/** Returns true for adapters that should be classified as developer Playgrounds. */
export function isPlaygroundAdapter(adapterId: string): boolean {
  const id = adapterId.trim().toLowerCase()
  return id === 'ai-studio' || id.includes('playground')
}

/**
 * Returns true when a URL starts or participates in a Google Sign-In / OAuth flow
 * (used to catch Google logins in Electron tabs and offer official Chrome CDP login).
 */
export function isGoogleSignInUrl(url: string): boolean {
  if (!url) return false
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  const host = parsed.hostname.toLowerCase()
  const pathname = parsed.pathname.toLowerCase()
  if (host === 'accounts.google.com') {
    return (
      pathname.includes('/signin') ||
      pathname.includes('/servicelogin') ||
      pathname.includes('/o/oauth2') ||
      pathname.includes('/v3/signin') ||
      pathname.includes('/accountchooser') ||
      pathname.includes('/addsession') ||
      pathname.includes('/interactive') ||
      pathname === '/'
    )
  }
  if (host === 'oauth2.googleapis.com') return true
  return false
}

/**
 * Returns true when a URL belongs to the Google ecosystem (excluded from the
 * 15-day non-Google session expiry soft warning guard).
 */
export function isGoogleEcosystemUrl(targetUrl: string): boolean {
  if (!targetUrl) return false
  let host = ''
  try {
    host = new URL(targetUrl).hostname.toLowerCase()
  } catch {
    return false
  }
  return GOOGLE_AUTH_COOKIE_HOSTS.some((suffix) => host === suffix || host.endsWith(`.${suffix}`))
}

/**
 * Determines whether a non-Google tab should display the soft 15-day session
 * expiry warning prompt.
 */
export function isSessionExpiryWarningDue(input: {
  targetUrl: string
  lastVerifiedAt?: string
  dismissedAt?: string
  nowMs?: number
}): boolean {
  if (isGoogleEcosystemUrl(input.targetUrl)) return false
  if (!input.lastVerifiedAt) return false
  const verifiedMs = Date.parse(input.lastVerifiedAt)
  if (!Number.isFinite(verifiedMs)) return false
  const nowMs = input.nowMs ?? Date.now()
  if (nowMs - verifiedMs <= SESSION_EXPIRY_WARN_MS) return false
  if (input.dismissedAt) {
    const dismissedMs = Date.parse(input.dismissedAt)
    if (Number.isFinite(dismissedMs) && nowMs - dismissedMs <= SESSION_EXPIRY_WARN_MS) {
      return false
    }
  }
  return true
}

/** Sanitizes an account/tab ID into a safe cross-OS profile folder name. */
export function sanitizeProfileId(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
  return cleaned || 'default'
}

function getRegistrableSuffix(hostname: string): string {
  const clean = hostname.toLowerCase().replace(/^\.+|\.+$/g, '')
  const parts = clean.split('.').filter(Boolean)
  if (parts.length <= 2) return clean
  // Handle common two-part ccTLDs such as .co.uk / .co.in / .com.au.
  const lastTwo = parts.slice(-2).join('.')
  const multiPartTlds = new Set(['co.uk', 'co.in', 'com.au', 'co.jp', 'com.br', 'org.uk'])
  if (multiPartTlds.has(lastTwo) && parts.length >= 3) {
    return parts.slice(-3).join('.')
  }
  return parts.slice(-2).join('.')
}

/** Computes allowed cookie domain suffixes for a target URL. */
export function extractCookieHostFilter(targetUrl: string): string[] {
  let parsed: URL
  try {
    parsed = new URL(targetUrl)
  } catch {
    return []
  }
  const host = parsed.hostname.toLowerCase()
  const root = getRegistrableSuffix(host)
  const hosts = new Set<string>([host, root])
  if (host === 'google.com' || host.endsWith('.google.com')) {
    for (const h of GOOGLE_AUTH_COOKIE_HOSTS) hosts.add(h)
  }
  return Array.from(hosts)
}

/** Checks whether an Electron cookie domain matches any allowed domain suffix. */
export function cookieMatchesHosts(
  cookieDomain: string | undefined,
  allowedDomains: string[]
): boolean {
  if (!cookieDomain) return false
  if (allowedDomains.length === 0) return true
  const normalized = cookieDomain.trim().toLowerCase().replace(/^\.+/, '')
  if (!normalized) return false
  return allowedDomains.some((allowedRaw) => {
    const allowed = allowedRaw.trim().toLowerCase().replace(/^\.+/, '')
    if (!allowed) return false
    return normalized === allowed || normalized.endsWith(`.${allowed}`)
  })
}

/** Maps Electron cookie `sameSite` values to CDP `Network.CookieSameSite`. */
const AUTH_SESSION_COOKIE_NAMES = new Set([
  'SID',
  'HSID',
  'SSID',
  'APISID',
  'SAPISID',
  'LSID',
  'OSID',
  '__Secure-1PSID',
  '__Secure-3PSID',
  '__Secure-1PAPISID',
  '__Secure-3PAPISID',
  '__Host-1PLSID',
  '__Host-3PLSID',
  '__Secure-OSID',
  '__Secure-next-auth.session-token',
  '__Secure-authjs.session-token',
  'sessionKey'
])

/**
 * Returns true when a cookie jar appears to hold authenticated session cookies
 * rather than only anonymous tracking/pre-login cookies (NID, _ga, __Host-GAPS, etc.).
 */
export function hasAuthenticatedCookies(cookies: ElectronCookieLike[]): boolean {
  return cookies.some(
    (c) => Boolean(c.value) && AUTH_SESSION_COOKIE_NAMES.has(c.name?.trim() ?? '')
  )
}

/**
 * Returns true when an official Chrome login window appears to have finished
 * authenticating on the target service (no longer on an auth/OAuth page, on a
 * matching host, and holding authenticated cookies or hydrated input + cookies).
 */
export function isLoginCompleteOnTarget(input: {
  currentUrl: string
  targetUrl: string
  cookies: ElectronCookieLike[]
  hasInput?: boolean
}): boolean {
  const { currentUrl, targetUrl, cookies, hasInput } = input
  if (!currentUrl || currentUrl === 'about:blank') return false
  if (isGoogleSignInUrl(currentUrl)) return false
  if (detectAuthRedirectUrl(currentUrl, targetUrl)) return false

  let currHost = ''
  try {
    currHost = new URL(currentUrl).hostname.toLowerCase()
  } catch {
    return false
  }
  const allowedHosts = extractCookieHostFilter(targetUrl)
  if (allowedHosts.length > 0 && !cookieMatchesHosts(currHost, allowedHosts)) {
    return false
  }

  if (hasAuthenticatedCookies(cookies)) {
    return true
  }
  // For non-Google custom sites with non-standard session cookie names, require an input element and scoped cookies.
  if (!isGoogleEcosystemUrl(targetUrl) && hasInput) {
    return cookies.some((c) => Boolean(c.value) && cookieMatchesHosts(c.domain, allowedHosts))
  }
  return false
}

/** Removes HeadlessChrome markers from a Chromium User-Agent string. */
export function sanitizeHeadlessUserAgent(userAgent: string): string {
  return userAgent.replace(/HeadlessChrome\//g, 'Chrome/')
}

export function mapSameSiteToCdp(sameSite?: string): CdpSameSite | undefined {
  switch ((sameSite || '').toLowerCase()) {
    case 'strict':
      return 'Strict'
    case 'lax':
      return 'Lax'
    case 'no_restriction':
    case 'none':
      return 'None'
    default:
      return undefined
  }
}

/** Maps CDP `Network.CookieSameSite` values to Electron `session.cookies.set()` values. */
export function mapSameSiteToElectron(
  sameSite?: CdpSameSite
): ElectronCookieSetDetails['sameSite'] | undefined {
  switch (sameSite) {
    case 'Strict':
      return 'strict'
    case 'Lax':
      return 'lax'
    case 'None':
      return 'no_restriction'
    default:
      return undefined
  }
}

/**
 * Converts CDP cookies captured from official Chrome / Ghost CDP into Electron
 * `session.cookies.set()` payloads, scoped to allowed hosts for the target URL.
 */
export function cdpCookiesToElectronDetails(
  cookies: CdpCookieParam[],
  options: {
    targetUrl: string
    allowedDomains?: string[]
    nowSec?: number
  }
): ElectronCookieSetDetails[] {
  const nowSec = options.nowSec ?? Date.now() / 1000
  const allowedDomains =
    options.allowedDomains && options.allowedDomains.length > 0
      ? options.allowedDomains
      : extractCookieHostFilter(options.targetUrl)

  const out: ElectronCookieSetDetails[] = []
  for (const cookie of cookies) {
    const name = cookie.name?.trim()
    if (!name) continue
    if (typeof cookie.expires === 'number' && Number.isFinite(cookie.expires) && cookie.expires <= nowSec) {
      continue
    }

    const isHostPrefix = name.startsWith('__Host-')
    const isSecurePrefix = name.startsWith('__Secure-')
    let rawHost = ''
    if (cookie.url) {
      try {
        rawHost = new URL(cookie.url).hostname
      } catch {
        rawHost = ''
      }
    } else if (cookie.domain) {
      rawHost = cookie.domain.trim()
    }
    const cleanHost = rawHost.replace(/^\.+/, '')
    if (!cleanHost) continue
    if (!cookieMatchesHosts(cleanHost, allowedDomains)) continue

    const secure = Boolean(cookie.secure) || isHostPrefix || isSecurePrefix || cookie.sameSite === 'None'
    const path = isHostPrefix ? '/' : cookie.path?.trim() || '/'
    const scheme = secure ? 'https' : 'http'
    const detail: ElectronCookieSetDetails = {
      url: `${scheme}://${cleanHost}${path.startsWith('/') ? path : `/${path}`}`,
      name,
      value: cookie.value ?? '',
      path,
      secure,
      httpOnly: Boolean(cookie.httpOnly)
    }

    if (!isHostPrefix && cookie.domain && cookie.domain.startsWith('.')) {
      detail.domain = cookie.domain
    }
    const sameSite = mapSameSiteToElectron(cookie.sameSite)
    if (sameSite) detail.sameSite = sameSite
    if (typeof cookie.expires === 'number' && Number.isFinite(cookie.expires) && cookie.expires > nowSec) {
      detail.expirationDate = Math.floor(cookie.expires)
    }
    out.push(detail)
  }
  return out
}

/**
 * Filters and converts Electron `session.cookies.get()` entries into CDP
 * `Storage.setCookies` / `Network.CookieParam` objects.
 */
export function serializeElectronCookiesForCdp(
  cookies: ElectronCookieLike[],
  options: {
    targetUrl: string
    allowedDomains?: string[]
    nowSec?: number
  }
): CdpCookieParam[] {
  const nowSec = options.nowSec ?? Date.now() / 1000
  const allowedDomains =
    options.allowedDomains && options.allowedDomains.length > 0
      ? options.allowedDomains
      : extractCookieHostFilter(options.targetUrl)

  const deduped = new Map<string, CdpCookieParam>()

  for (const cookie of cookies) {
    const name = cookie.name?.trim()
    if (!name) continue
    if (!cookieMatchesHosts(cookie.domain, allowedDomains)) continue

    const isSession = Boolean(cookie.session) || typeof cookie.expirationDate !== 'number'
    if (!isSession && cookie.expirationDate! <= nowSec) continue

    const rawDomain = (cookie.domain ?? '').trim()
    const cleanHost = rawDomain.replace(/^\.+/, '')
    if (!cleanHost) continue

    const isHostPrefix = name.startsWith('__Host-')
    const isSecurePrefix = name.startsWith('__Secure-')
    const sameSite = mapSameSiteToCdp(cookie.sameSite)
    const secure = Boolean(cookie.secure) || isHostPrefix || isSecurePrefix || sameSite === 'None'
    const path = isHostPrefix ? '/' : cookie.path?.trim() || '/'

    const param: CdpCookieParam = {
      name,
      value: cookie.value ?? '',
      path,
      secure,
      httpOnly: Boolean(cookie.httpOnly)
    }

    if (sameSite) {
      param.sameSite = sameSite
    }
    if (!isSession && typeof cookie.expirationDate === 'number' && Number.isFinite(cookie.expirationDate)) {
      param.expires = Math.floor(cookie.expirationDate)
    }

    if (isHostPrefix) {
      // RFC 6265bis / CDP requires __Host- cookies to be scoped via url with no domain.
      param.url = `https://${cleanHost}/`
    } else if (rawDomain.startsWith('.')) {
      param.domain = rawDomain
    } else {
      param.domain = cleanHost
    }

    const key = `${param.name}|${param.url ?? param.domain ?? ''}|${param.path ?? '/'}`
    const prev = deduped.get(key)
    if (!prev) {
      deduped.set(key, param)
      continue
    }
    // Prefer the cookie with a later expiry (or non-empty value if tied).
    const prevExp = prev.expires ?? Number.MAX_SAFE_INTEGER
    const nextExp = param.expires ?? Number.MAX_SAFE_INTEGER
    if (nextExp > prevExp || (nextExp === prevExp && !prev.value && Boolean(param.value))) {
      deduped.set(key, param)
    }
  }

  return Array.from(deduped.values())
}

/** Detects whether a navigation landed on a sign-in, consent, or OAuth challenge page. */
export function detectAuthRedirectUrl(currentUrl: string, targetUrl: string): boolean {
  if (!currentUrl) return false
  let curr: URL
  let target: URL
  try {
    curr = new URL(currentUrl)
    target = new URL(targetUrl)
  } catch {
    return false
  }
  const host = curr.hostname.toLowerCase()
  const pathname = curr.pathname.toLowerCase()
  if (host === 'accounts.google.com' || host === 'consent.google.com') return true
  if (host.includes('accounts.') && host !== target.hostname.toLowerCase()) return true
  if (
    host !== target.hostname.toLowerCase() &&
    /(login|signin|sign-in|oauth|challenge|servicelogin)/i.test(pathname)
  ) {
    return true
  }
  if (/(^|\/)(servicelogin|signin|login|oauth2|challenge)(\/|$)/i.test(pathname)) {
    return true
  }
  return false
}

/** Selects the best CDP page target matching the requested adapter URL. */
export function chooseBestCdpTarget(
  targets: GhostCdpTargetCandidate[],
  targetUrl: string,
  excludeIds?: ReadonlySet<string>
): GhostCdpTargetCandidate | null {
  const pageTargets = targets.filter(
    (t) =>
      (!t.type || t.type === 'page') &&
      Boolean(t.webSocketDebuggerUrl) &&
      !t.url.startsWith('devtools://') &&
      !(excludeIds && excludeIds.has(t.id))
  )
  if (pageTargets.length === 0) return null

  let targetOrigin = ''
  let targetHost = ''
  try {
    const parsed = new URL(targetUrl)
    targetOrigin = parsed.origin.toLowerCase()
    targetHost = parsed.hostname.toLowerCase()
  } catch {
    return pageTargets[0]
  }

  const exactOrigin = pageTargets.find((t) => {
    try {
      return new URL(t.url).origin.toLowerCase() === targetOrigin
    } catch {
      return false
    }
  })
  if (exactOrigin) return exactOrigin

  const sameHost = pageTargets.find((t) => {
    try {
      return new URL(t.url).hostname.toLowerCase() === targetHost
    } catch {
      return false
    }
  })
  if (sameHost) return sameHost

  const blank = pageTargets.find((t) => t.url === 'about:blank' || t.url.startsWith('chrome://'))
  return blank ?? pageTargets[0]
}

/** Pure-TS runtime status tracker for Ghost Headless Chrome accounts. */
export class GhostStateRegistry {
  private readonly entries = new Map<string, GhostTargetStatus>()

  get(accountId: string): GhostTargetStatus | undefined {
    const item = this.entries.get(accountId)
    return item ? { ...item } : undefined
  }

  list(): GhostTargetStatus[] {
    return Array.from(this.entries.values()).map((item) => ({ ...item }))
  }

  upsert(status: GhostTargetStatus): GhostTargetStatus {
    const copy = { ...status }
    this.entries.set(status.accountId, copy)
    return { ...copy }
  }

  patch(accountId: string, partial: Partial<Omit<GhostTargetStatus, 'accountId'>>): GhostTargetStatus | undefined {
    const existing = this.entries.get(accountId)
    if (!existing) return undefined
    const next: GhostTargetStatus = { ...existing, ...partial }
    this.entries.set(accountId, next)
    return { ...next }
  }

  remove(accountId: string): boolean {
    return this.entries.delete(accountId)
  }

  clear(): void {
    this.entries.clear()
  }
}
