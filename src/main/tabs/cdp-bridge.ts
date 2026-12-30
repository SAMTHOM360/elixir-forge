import { execFile, spawn } from 'node:child_process'
import { access, readdir } from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import { promisify } from 'node:util'
import { sanitizeHeadlessUserAgent, type CdpCookieParam } from '@core/ghost-cdp'

const execFileAsync = promisify(execFile)

export interface CdpTargetInfo {
  id: string
  title: string
  url: string
  webSocketDebuggerUrl: string
  type: string
}

const TEXT_ONLY_CSS = `
  *, *::before, *::after {
    animation: none !important;
    animation-duration: 0s !important;
    animation-delay: 0s !important;
    transition: none !important;
    transition-duration: 0s !important;
    scroll-behavior: auto !important;
    caret-color: transparent !important;
  }
`.trim()

const TEXT_ONLY_INJECT_SOURCE = `(() => {
  const id = 'elixir-text-only-style';
  const install = () => {
    if (document.getElementById(id)) return;
    const root = document.head || document.documentElement;
    if (!root) return;
    const style = document.createElement('style');
    style.id = id;
    style.textContent = ${JSON.stringify(TEXT_ONLY_CSS)};
    root.appendChild(style);
  };
  install();
  if (!document.getElementById(id)) {
    document.addEventListener('DOMContentLoaded', install, { once: true });
  }
})();`

const cachedUaByExe = new Map<string, string>()

async function fileExists(p: string): Promise<boolean> {
  try {
    await access(p)
    return true
  } catch {
    return false
  }
}

/** Finds system Google Chrome / Chromium / Edge executable across Ubuntu 22 and Windows 11. */
export async function detectSystemChromeExecutable(): Promise<string | null> {
  const candidates: string[] = []

  if (process.platform === 'win32') {
    const pf = process.env['PROGRAMFILES'] || 'C:\\Program Files'
    const pf86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)'
    const localApp = process.env['LOCALAPPDATA'] || ''
    candidates.push(
      path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      ...(localApp ? [path.join(localApp, 'Google', 'Chrome', 'Application', 'chrome.exe')] : []),
      path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe')
    )
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium'
    )
  } else {
    candidates.push(
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/snap/bin/chromium'
    )
  }

  for (const candidate of candidates) {
    if (await fileExists(candidate)) {
      return candidate
    }
  }
  return null
}

/** Lists open page targets from a local Chrome DevTools Protocol port (127.0.0.1 only). */
export async function listCdpTargets(port = 9222): Promise<CdpTargetInfo[]> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 2000)
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: controller.signal })
    if (!res.ok) {
      throw new Error(`CDP HTTP ${res.status}`)
    }
    const raw = (await res.json()) as Array<Record<string, unknown>>
    return raw
      .filter(
        (item) =>
          item.type === 'page' &&
          typeof item.webSocketDebuggerUrl === 'string' &&
          typeof item.url === 'string' &&
          !String(item.url).startsWith('devtools://')
      )
      .map((item) => ({
        id: String(item.id ?? ''),
        title: String(item.title ?? item.url ?? 'Chrome Tab'),
        url: String(item.url ?? ''),
        webSocketDebuggerUrl: String(item.webSocketDebuggerUrl),
        type: String(item.type)
      }))
  } finally {
    clearTimeout(timer)
  }
}

/** Launches real system Chrome with a dedicated CDP profile so Google AI Studio sign-in works natively. */
export async function launchSystemChromeForCdp(
  port: number,
  profileDir: string,
  initialUrl: string
): Promise<{ executable: string }> {
  // If CDP is already listening on this port, open a new tab via CDP HTTP instead of spawning.
  const existing = await listCdpTargets(port).catch(() => null)
  if (existing !== null) {
    const res = await fetch(
      `http://127.0.0.1:${port}/json/new?${encodeURIComponent(initialUrl)}`,
      { method: 'PUT' }
    ).catch(() => null)
    if (res && res.ok) {
      return { executable: 'already-running' }
    }
  }

  const executable = await detectSystemChromeExecutable()
  if (!executable) {
    throw new Error(
      'Could not find Google Chrome or Chromium. Start Chrome manually with --remote-debugging-port=' +
        port
    )
  }

  const child = spawn(
    executable,
    [
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profileDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      initialUrl
    ],
    {
      detached: true,
      stdio: 'ignore'
    }
  )
  child.unref()
  return { executable }
}

/** Allocates an ephemeral free TCP port bound exclusively to 127.0.0.1. */
export async function findFreeLoopbackPort(): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const server = net.createServer()
    server.unref()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      if (!addr || typeof addr === 'string') {
        server.close(() => reject(new Error('Failed to allocate loopback port.')))
        return
      }
      const { port } = addr
      server.close((err) => {
        if (err) reject(err)
        else resolve(port)
      })
    })
  })
}

/** Opens a new page target inside an already-running loopback CDP browser. */
export async function createCdpTarget(port: number, url = 'about:blank'): Promise<CdpTargetInfo> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 3000)
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`, {
      method: 'PUT',
      signal: controller.signal
    })
    if (!res.ok) {
      throw new Error(`CDP /json/new HTTP ${res.status}`)
    }
    const item = (await res.json()) as Record<string, unknown>
    if (typeof item.webSocketDebuggerUrl !== 'string') {
      throw new Error('CDP /json/new returned no webSocketDebuggerUrl.')
    }
    return {
      id: String(item.id ?? ''),
      title: String(item.title ?? url),
      url: String(item.url ?? url),
      webSocketDebuggerUrl: String(item.webSocketDebuggerUrl),
      type: String(item.type ?? 'page')
    }
  } finally {
    clearTimeout(timer)
  }
}

/** Sends a single CDP command over a loopback WebSocket and returns the raw result object. */
export async function sendCdpCommand<T = Record<string, unknown>>(
  wsUrl: string,
  method: string,
  params: Record<string, unknown> = {},
  timeoutMs = 10000
): Promise<T> {
  const parsed = new URL(wsUrl)
  if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') {
    throw new Error('Refusing non-loopback CDP WebSocket target.')
  }

  return new Promise<T>((resolve, reject) => {
    const ws = new WebSocket(wsUrl)
    const msgId = 1
    let settled = false

    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      try {
        ws.close()
      } catch {
        // Ignore close errors
      }
      reject(new Error(`CDP command "${method}" timed out.`))
    }, timeoutMs)

    const finish = (err: Error | null, value?: T) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        ws.close()
      } catch {
        // Ignore close errors
      }
      if (err) reject(err)
      else resolve(value as T)
    }

    ws.addEventListener('open', () => {
      ws.send(
        JSON.stringify({
          id: msgId,
          method,
          params
        })
      )
    })

    ws.addEventListener('message', (event) => {
      try {
        const data = JSON.parse(String(event.data)) as {
          id?: number
          error?: { message?: string }
          result?: T
        }
        if (data.id !== msgId) return
        if (data.error) {
          finish(new Error(data.error.message || `CDP protocol error (${method})`))
          return
        }
        finish(null, data.result as T)
      } catch (err: unknown) {
        finish(err instanceof Error ? err : new Error('Failed to parse CDP response'))
      }
    })

    ws.addEventListener('error', () => {
      finish(new Error('Failed to connect to Chrome CDP WebSocket.'))
    })
  })
}

/** Pushes serialized cookies into Chrome via CDP `Storage.setCookies`. */
export async function setCdpCookies(
  wsUrl: string,
  cookies: CdpCookieParam[],
  timeoutMs = 10000
): Promise<void> {
  if (cookies.length === 0) return
  try {
    await sendCdpCommand(wsUrl, 'Storage.setCookies', { cookies }, timeoutMs)
  } catch {
    await sendCdpCommand(wsUrl, 'Network.setCookies', { cookies }, timeoutMs)
  }
}

/** Reads all cookies from a running CDP target and normalizes them into CookieParam entries. */
export async function getCdpCookies(
  wsUrl: string,
  timeoutMs = 10000
): Promise<CdpCookieParam[]> {
  let rawCookies: Array<Record<string, unknown>> = []
  try {
    const res = await sendCdpCommand<{ cookies?: Array<Record<string, unknown>> }>(
      wsUrl,
      'Storage.getCookies',
      {},
      timeoutMs
    )
    rawCookies = res?.cookies ?? []
  } catch {
    const res = await sendCdpCommand<{ cookies?: Array<Record<string, unknown>> }>(
      wsUrl,
      'Network.getAllCookies',
      {},
      timeoutMs
    )
    rawCookies = res?.cookies ?? []
  }

  const out: CdpCookieParam[] = []
  for (const c of rawCookies) {
    const name = typeof c.name === 'string' ? c.name.trim() : ''
    const value = typeof c.value === 'string' ? c.value : ''
    const domain = typeof c.domain === 'string' ? c.domain : ''
    if (!name || !domain) continue
    const isHost = name.startsWith('__Host-')
    const param: CdpCookieParam = {
      name,
      value,
      path: isHost ? '/' : typeof c.path === 'string' ? c.path : '/',
      secure: Boolean(c.secure) || isHost || name.startsWith('__Secure-'),
      httpOnly: Boolean(c.httpOnly)
    }
    if (isHost) {
      param.url = `https://${domain.replace(/^\.+/, '')}/`
    } else {
      param.domain = domain
    }
    if (c.sameSite === 'Strict' || c.sameSite === 'Lax' || c.sameSite === 'None') {
      param.sameSite = c.sameSite
      if (c.sameSite === 'None') param.secure = true
    }
    if (!c.session && typeof c.expires === 'number' && Number.isFinite(c.expires) && c.expires > 0) {
      param.expires = Math.floor(c.expires)
    }
    out.push(param)
  }
  return out
}

/** Resolves a genuine desktop Chrome User-Agent matching the installed Chrome major version. */
export async function resolveCleanChromeUserAgent(executable: string): Promise<string | null> {
  const cached = cachedUaByExe.get(executable)
  if (cached) return cached

  let major: string | null = null
  try {
    if (process.platform === 'win32') {
      const entries = await readdir(path.dirname(executable))
      const verDir = entries.find((e) => /^\d+\.\d+\.\d+\.\d+$/.test(e))
      if (verDir) major = verDir.split('.')[0]
    } else {
      const { stdout } = await execFileAsync(executable, ['--version'], { timeout: 2500 })
      const m = stdout.match(/(\d+)\.\d+\.\d+\.\d+/)
      if (m) major = m[1]
    }
  } catch {
    // Fall back to CDP Browser.getVersion override after spawn.
  }

  if (!major) return null
  const osToken =
    process.platform === 'win32'
      ? 'Windows NT 10.0; Win64; x64'
      : process.platform === 'darwin'
        ? 'Macintosh; Intel Mac OS X 10_15_7'
        : 'X11; Linux x86_64'
  const ua = `Mozilla/5.0 (${osToken}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`
  cachedUaByExe.set(executable, ua)
  return ua
}

/** Overrides HeadlessChrome UA and Sec-CH-UA client hints to match normal desktop Chrome. */
export async function applyCleanChromeUserAgentOverride(
  wsUrl: string,
  timeoutMs = 5000
): Promise<void> {
  const ver = await sendCdpCommand<{ product?: string; userAgent?: string }>(
    wsUrl,
    'Browser.getVersion',
    {},
    timeoutMs
  ).catch(() => null)
  const rawUa = ver?.userAgent
  if (!rawUa) return
  const cleanUa = sanitizeHeadlessUserAgent(rawUa)
  const majorMatch = cleanUa.match(/Chrome\/(\d+)/)
  const major = majorMatch?.[1] ?? '131'
  const fullVersion = ver?.product?.replace(/^Chrome\//, '') || `${major}.0.0.0`
  const platformName =
    process.platform === 'win32'
      ? 'Windows'
      : process.platform === 'darwin'
        ? 'macOS'
        : 'Linux'

  await sendCdpCommand(
    wsUrl,
    'Emulation.setUserAgentOverride',
    {
      userAgent: cleanUa,
      userAgentMetadata: {
        brands: [
          { brand: 'Chromium', version: major },
          { brand: 'Google Chrome', version: major },
          { brand: 'Not_A Brand', version: '24' }
        ],
        fullVersionList: [
          { brand: 'Chromium', version: fullVersion },
          { brand: 'Google Chrome', version: fullVersion },
          { brand: 'Not_A Brand', version: '24.0.0.0' }
        ],
        platform: platformName,
        platformVersion: '',
        architecture: process.arch === 'arm64' ? 'arm' : 'x86',
        model: '',
        mobile: false
      }
    },
    timeoutMs
  ).catch(() => {})
}

/** Sets realistic desktop screen dimensions so headless pages do not expose 800x600. */
export async function applyCleanScreenMetrics(
  wsUrl: string,
  width = 1280,
  height = 900,
  timeoutMs = 5000
): Promise<void> {
  await sendCdpCommand(
    wsUrl,
    'Emulation.setDeviceMetricsOverride',
    {
      width,
      height,
      screenWidth: width,
      screenHeight: height,
      deviceScaleFactor: 1,
      mobile: false
    },
    timeoutMs
  ).catch(() => {})
}

/**
 * Ghost-mode only: permanently disables CSS animations, transitions, and caret blink
 * across all loads on this target so headless Chromium renders zero decorative motion.
 * Never call on visible official Chrome Login / Debug windows.
 */
export async function applyTextOnlyAnimationKiller(
  wsUrl: string,
  timeoutMs = 5000
): Promise<void> {
  await sendCdpCommand(wsUrl, 'Page.enable', {}, timeoutMs).catch(() => {})
  await sendCdpCommand(
    wsUrl,
    'Emulation.setEmulatedMedia',
    {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }]
    },
    timeoutMs
  ).catch(() => {})
  await sendCdpCommand(
    wsUrl,
    'Page.addScriptToEvaluateOnNewDocument',
    { source: TEXT_ONLY_INJECT_SOURCE },
    timeoutMs
  ).catch(() => {})
  await evalInCdpTarget(wsUrl, TEXT_ONLY_INJECT_SOURCE, timeoutMs).catch(() => {})
}

/**
 * Activates a CDP page target by id (brings it to foreground inside its browser window).
 * Used to toggle between the active SPA tab and an idle `about:blank` parking tab so
 * headless Chromium drops the SPA to `visibilityState = "hidden"` without freezing JS.
 */
export async function activateCdpTarget(
  port: number,
  targetId: string,
  wsUrl?: string,
  timeoutMs = 3000
): Promise<boolean> {
  if (!targetId) return false
  if (wsUrl) {
    try {
      await sendCdpCommand(wsUrl, 'Target.activateTarget', { targetId }, timeoutMs)
      return true
    } catch {
      // Fall back to loopback HTTP activation endpoint.
    }
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(
      `http://127.0.0.1:${port}/json/activate/${encodeURIComponent(targetId)}`,
      { signal: controller.signal }
    )
    return res.ok
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

/** Navigates a CDP page target to the given URL. */
export async function navigateCdpTarget(
  wsUrl: string,
  url: string,
  timeoutMs = 10000
): Promise<void> {
  await sendCdpCommand(wsUrl, 'Page.navigate', { url }, timeoutMs)
}

/** Executes a JS expression inside an attached Chrome CDP target using Node's native WebSocket. */
export async function evalInCdpTarget<T = unknown>(
  wsUrl: string,
  expression: string,
  timeoutMs = 10000
): Promise<T> {
  const result = await sendCdpCommand<{
    exceptionDetails?: { text?: string; exception?: { description?: string } }
    result?: { value?: T }
  }>(
    wsUrl,
    'Runtime.evaluate',
    {
      expression,
      awaitPromise: true,
      returnByValue: true
    },
    timeoutMs
  )
  if (result?.exceptionDetails) {
    const msg =
      result.exceptionDetails.exception?.description ||
      result.exceptionDetails.text ||
      'CDP script exception'
    throw new Error(msg)
  }
  return result?.result?.value as T
}
