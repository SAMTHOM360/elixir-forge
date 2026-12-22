import { spawn } from 'node:child_process'
import { access } from 'node:fs/promises'
import path from 'node:path'

export interface CdpTargetInfo {
  id: string
  title: string
  url: string
  webSocketDebuggerUrl: string
  type: string
}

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

/** Executes a JS expression inside an attached Chrome CDP target using Node's native WebSocket. */
export async function evalInCdpTarget<T = unknown>(
  wsUrl: string,
  expression: string,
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
      reject(new Error('CDP evaluation timed out.'))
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
          method: 'Runtime.evaluate',
          params: {
            expression,
            awaitPromise: true,
            returnByValue: true
          }
        })
      )
    })

    ws.addEventListener('message', (event) => {
      try {
        const data = JSON.parse(String(event.data)) as {
          id?: number
          error?: { message?: string }
          result?: {
            exceptionDetails?: { text?: string; exception?: { description?: string } }
            result?: { value?: T }
          }
        }
        if (data.id !== msgId) return
        if (data.error) {
          finish(new Error(data.error.message || 'CDP protocol error'))
          return
        }
        if (data.result?.exceptionDetails) {
          const msg =
            data.result.exceptionDetails.exception?.description ||
            data.result.exceptionDetails.text ||
            'CDP script exception'
          finish(new Error(msg))
          return
        }
        finish(null, data.result?.result?.value)
      } catch (err: unknown) {
        finish(err instanceof Error ? err : new Error('Failed to parse CDP response'))
      }
    })

    ws.addEventListener('error', () => {
      finish(new Error('Failed to connect to Chrome CDP WebSocket.'))
    })
  })
}
