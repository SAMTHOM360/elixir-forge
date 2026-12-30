import { AiStudioNetworkTracker, type AiStudioNetworkSnapshot } from '@core/aistudio-rpc'

export interface ObservedAiStudioSnapshot extends AiStudioNetworkSnapshot {
  connected: boolean
}

export interface AiStudioNetworkObserverCallbacks {
  onGenerationStart?: () => void
  onGenerationEnd?: (snapshot: AiStudioNetworkSnapshot) => void
}

/**
 * Observes AI Studio `MakerSuiteService/GenerateContent` and `UpdatePrompt` over
 * CDP's browser-level `Network` domain (zero JS prototype tampering, zero DOM polling).
 */
export class AiStudioNetworkObserver {
  private readonly tracker = new AiStudioNetworkTracker()
  private readonly callbacks: AiStudioNetworkObserverCallbacks
  private readonly pendingBodyReqIds = new Map<number, string>()
  private ws: WebSocket | null = null
  private wsUrl: string | null = null
  private connected = false
  private nextMsgId = 1
  private inFlightCallbacks = new Set<string>()

  constructor(callbacks: AiStudioNetworkObserverCallbacks = {}) {
    this.callbacks = callbacks
  }

  private finishTrackedCallback(requestId: string, snapshot: AiStudioNetworkSnapshot | null): void {
    if (!this.inFlightCallbacks.has(requestId)) return
    this.inFlightCallbacks.delete(requestId)
    if (snapshot) {
      this.callbacks.onGenerationEnd?.(snapshot)
    }
  }

  private flushInFlightCallbacks(): void {
    if (this.inFlightCallbacks.size === 0) return
    const snap = this.tracker.getSnapshot()
    for (const reqId of Array.from(this.inFlightCallbacks)) {
      this.inFlightCallbacks.delete(reqId)
      this.callbacks.onGenerationEnd?.(snap)
      void reqId
    }
  }

  private send(method: string, params: Record<string, unknown> = {}): number | null {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return null
    const id = this.nextMsgId++
    try {
      this.ws.send(JSON.stringify({ id, method, params }))
      return id
    } catch {
      return null
    }
  }

  start(wsUrl: string): void {
    const parsed = new URL(wsUrl)
    if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') {
      throw new Error('Refusing non-loopback CDP WebSocket target.')
    }

    if (this.ws && this.wsUrl === wsUrl && this.ws.readyState !== WebSocket.CLOSED && this.ws.readyState !== WebSocket.CLOSING) {
      return
    }

    this.stop()
    this.wsUrl = wsUrl
    this.tracker.reset()

    const ws = new WebSocket(wsUrl)
    this.ws = ws

    ws.addEventListener('open', () => {
      if (this.ws !== ws) return
      this.connected = true
      this.send('Network.enable', { maxPostDataSize: 0 })
    })

    ws.addEventListener('message', (event) => {
      if (this.ws !== ws) return
      let msg: {
        id?: number
        method?: string
        params?: Record<string, unknown>
        result?: { body?: string; base64Encoded?: boolean }
        error?: { message?: string }
      }
      try {
        msg = JSON.parse(String(event.data))
      } catch {
        return
      }

      // Handle Network.getResponseBody responses.
      if (typeof msg.id === 'number') {
        const reqId = this.pendingBodyReqIds.get(msg.id)
        if (reqId) {
          this.pendingBodyReqIds.delete(msg.id)
          let rawBody: string | undefined
          if (!msg.error && typeof msg.result?.body === 'string') {
            rawBody = msg.result.base64Encoded
              ? Buffer.from(msg.result.body, 'base64').toString('utf8')
              : msg.result.body
          }
          const snap = this.tracker.onLoadingFinished(reqId, rawBody)
          this.finishTrackedCallback(reqId, snap)
        }
        return
      }

      const method = msg.method
      const params = msg.params
      if (!method || !params) return

      if (method === 'Network.requestWillBeSent') {
        const requestId = typeof params.requestId === 'string' ? params.requestId : ''
        const request = params.request as { url?: string; method?: string } | undefined
        if (!requestId || !request?.url || !request?.method) return
        const kind = this.tracker.onRequestWillBeSent({
          requestId,
          url: request.url,
          method: request.method
        })
        if (kind === 'generate') {
          this.inFlightCallbacks.add(requestId)
          this.callbacks.onGenerationStart?.()
        }
        return
      }

      if (method === 'Network.responseReceived') {
        const requestId = typeof params.requestId === 'string' ? params.requestId : ''
        const response = params.response as { status?: number } | undefined
        if (requestId && typeof response?.status === 'number') {
          this.tracker.onResponseReceived({ requestId, status: response.status })
        }
        return
      }

      if (method === 'Network.loadingFinished') {
        const requestId = typeof params.requestId === 'string' ? params.requestId : ''
        if (!requestId) return
        if (this.tracker.isTrackedUpdateRequest(requestId)) {
          this.tracker.onLoadingFinished(requestId)
          return
        }
        if (this.tracker.isTrackedGenerateRequest(requestId)) {
          const cmdId = this.send('Network.getResponseBody', { requestId })
          if (cmdId !== null) {
            this.pendingBodyReqIds.set(cmdId, requestId)
          } else {
            const snap = this.tracker.onLoadingFinished(requestId)
            this.finishTrackedCallback(requestId, snap)
          }
        }
        return
      }

      if (method === 'Network.loadingFailed') {
        const requestId = typeof params.requestId === 'string' ? params.requestId : ''
        if (!requestId) return
        const errorText = typeof params.errorText === 'string' ? params.errorText : undefined
        const snap = this.tracker.onLoadingFailed(requestId, errorText)
        this.finishTrackedCallback(requestId, snap)
      }
    })

    const cleanup = () => {
      if (this.ws !== ws) return
      this.connected = false
      this.ws = null
      this.wsUrl = null
      this.pendingBodyReqIds.clear()
      this.flushInFlightCallbacks()
    }

    ws.addEventListener('close', cleanup)
    ws.addEventListener('error', cleanup)
  }

  getSnapshot(): ObservedAiStudioSnapshot {
    return {
      connected: this.connected && this.ws !== null,
      ...this.tracker.getSnapshot()
    }
  }

  stop(): void {
    const prev = this.ws
    this.ws = null
    this.wsUrl = null
    this.connected = false
    this.pendingBodyReqIds.clear()
    this.flushInFlightCallbacks()
    if (prev) {
      try {
        prev.close()
      } catch {
        // Ignore close errors.
      }
    }
    this.tracker.reset()
  }
}
