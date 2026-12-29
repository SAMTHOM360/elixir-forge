import { useCallback, useEffect, useRef, useState } from 'react'
import type { ApiChatMessageDto, ProviderPublicDto } from '@shared/ipc'
import type { ApiChatDisplayItem } from '../components/ApiChatPane'

interface UseApiAgentChatOptions {
  selectedRanges: Map<string, string>
  showNotice: (msg: string) => void
  refreshStagingAndCheckpoints: () => Promise<void>
  refreshMemory: () => Promise<void>
  onAssistantMessage?: (payload: {
    id: string
    content: string
    engineLabel: string
    tools?: string[]
    staged?: string[]
    applied?: string[]
    error?: string
  }) => void
}

export function useApiAgentChat({
  selectedRanges,
  showNotice,
  refreshStagingAndCheckpoints,
  refreshMemory,
  onAssistantMessage
}: UseApiAgentChatOptions) {
  const [providers, setProviders] = useState<ProviderPublicDto[]>([])
  const [selectedProviderId, setSelectedProviderId] = useState<string | null>(null)
  const [readyApiCount, setReadyApiCount] = useState<number>(0)
  const [apiChatActive, setApiChatActive] = useState<boolean>(false)
  const [apiDisplayMessages, setApiDisplayMessages] = useState<ApiChatDisplayItem[]>([])
  const [apiHistory, setApiHistory] = useState<ApiChatMessageDto[]>([])
  const [apiBusy, setApiBusy] = useState<boolean>(false)
  const [apiStatusText, setApiStatusText] = useState<string>('')
  const [apiStreamingText, setApiStreamingText] = useState<string>('')
  const [apiErrorText, setApiErrorText] = useState<string | null>(null)
  const activeApiRunIdRef = useRef<string | null>(null)
  const activeApiStepRef = useRef<number>(0)
  const activeApiToolsRef = useRef<string[]>([])
  const activeApiStagedRef = useRef<string[]>([])

  const refreshProviders = useCallback(async () => {
    try {
      const provRes = await window.elixir.listProviders()
      setProviders(provRes.providers)
      const ready = provRes.providers.filter(
        (p) => p.enabled && p.baseUrl.trim() && p.model.trim() && (!p.requiresKey || p.hasApiKey)
      ).length
      setReadyApiCount(ready)
    } catch {
      // Ignore transient IPC read errors.
    }
  }, [])

  useEffect(() => {
    let mounted = true
    window.elixir
      .listProviders()
      .then((provRes) => {
        if (!mounted) return
        setProviders(provRes.providers)
        const ready = provRes.providers.filter(
          (p) => p.enabled && p.baseUrl.trim() && p.model.trim() && (!p.requiresKey || p.hasApiKey)
        ).length
        setReadyApiCount(ready)
      })
      .catch(() => {})

    const unsubAgent = window.elixir.onApiAgentEvent((ev) => {
      if (!activeApiRunIdRef.current || ev.runId !== activeApiRunIdRef.current) return
      if (ev.type === 'status') {
        if (ev.step !== activeApiStepRef.current) {
          activeApiStepRef.current = ev.step
          setApiStreamingText('')
        }
        setApiStatusText(ev.text)
      } else if (ev.type === 'delta') {
        setApiStreamingText((prev) => prev + ev.delta)
      } else if (ev.type === 'tool') {
        activeApiToolsRef.current = [...activeApiToolsRef.current, ev.summary]
      } else if (ev.type === 'staged') {
        activeApiStagedRef.current = Array.from(
          new Set([...activeApiStagedRef.current, ...ev.paths])
        )
      } else if (ev.type === 'error') {
        setApiErrorText(ev.message)
      }
    })

    return () => {
      mounted = false
      unsubAgent()
    }
  }, [])

  const handleSendApiPrompt = useCallback(
    async (opts: {
      promptText: string
      includeContext: boolean
      includeMemory: boolean
      attachmentPaths?: string[]
      preferredProviderId?: string | null
      modelOverride?: string
      temperature?: number
      systemPrompt?: string
    }): Promise<boolean> => {
      const runId = `run-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`
      activeApiRunIdRef.current = runId
      activeApiStepRef.current = 0
      activeApiToolsRef.current = []
      activeApiStagedRef.current = []
      setApiBusy(true)
      setApiStatusText('Connecting to API fallback chain...')
      setApiStreamingText('')
      setApiErrorText(null)

      const userLabel = opts.promptText.trim() || '(Send selected files)'
      setApiDisplayMessages((prev) => [
        ...prev,
        { id: `${runId}-u`, role: 'user', content: userLabel }
      ])

      try {
        const contextItems = opts.includeContext
          ? Array.from(selectedRanges.entries()).map(([relPath, lineRange]) => ({
              relPath,
              lineRange: lineRange.trim() || undefined
            }))
          : []
        const preferred =
          opts.preferredProviderId !== undefined
            ? opts.preferredProviderId ?? undefined
            : selectedProviderId ?? undefined
        const res = await window.elixir.runApiAgent({
          runId,
          history: apiHistory,
          userPrompt: opts.promptText,
          contextItems,
          attachmentPaths: opts.attachmentPaths,
          includeMemory: opts.includeMemory,
          preferredProviderId: preferred,
          modelOverride: opts.modelOverride,
          temperature: opts.temperature,
          systemPrompt: opts.systemPrompt,
          maxSteps: 4
        })

        if (!res.ok) {
          setApiErrorText(res.error || 'API Agent failed.')
          onAssistantMessage?.({
            id: `${runId}-a-err`,
            content: '',
            engineLabel: 'API Router',
            error: res.error || 'API Agent failed.'
          })
          return false
        }

        setApiHistory((prev) => [...prev, ...res.newMessages])
        const engineLabel = `${res.providerName ?? 'API'}${res.model ? ` · ${res.model}` : ''}`
        const assistantContent = res.finalContent || '(Empty response)'
        const errorMsg = res.errors.length > 0 ? res.errors.join(' | ') : undefined
        setApiDisplayMessages((prev) => [
          ...prev,
          {
            id: `${runId}-a`,
            role: 'assistant',
            content: assistantContent,
            meta: engineLabel,
            tools: activeApiToolsRef.current,
            staged: res.stagedPaths,
            error: errorMsg
          }
        ])
        onAssistantMessage?.({
          id: `${runId}-a`,
          content: assistantContent,
          engineLabel,
          tools: activeApiToolsRef.current,
          staged: res.stagedPaths,
          applied: res.appliedPaths,
          error: errorMsg
        })
        if (res.appliedPaths && res.appliedPaths.length > 0) {
          await refreshStagingAndCheckpoints()
          showNotice(`API Agent auto-applied ${res.appliedPaths.length} edit(s) with checkpoint`)
        } else if (res.stagedPaths.length > 0) {
          await refreshStagingAndCheckpoints()
          showNotice(`API staged ${res.stagedPaths.length} edit(s) into Staging Diff`)
        } else if (res.readCount > 0 || res.searchCount > 0) {
          await refreshMemory()
        }
        return true
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'API Agent request failed.'
        setApiErrorText(msg)
        onAssistantMessage?.({
          id: `${runId}-a-err`,
          content: '',
          engineLabel: 'API Router',
          error: msg
        })
        return false
      } finally {
        activeApiRunIdRef.current = null
        setApiBusy(false)
        setApiStatusText('')
        setApiStreamingText('')
      }
    },
    [
      apiHistory,
      onAssistantMessage,
      refreshMemory,
      refreshStagingAndCheckpoints,
      selectedProviderId,
      selectedRanges,
      showNotice
    ]
  )

  const handleAbortApiAgent = useCallback(() => {
    const runId = activeApiRunIdRef.current
    if (!runId) return
    void window.elixir.abortApiAgent(runId)
    setApiStatusText('Stopping...')
  }, [])

  const clearApiChat = useCallback(() => {
    setApiDisplayMessages([])
    setApiHistory([])
    setApiErrorText(null)
  }, [])

  return {
    providers,
    selectedProviderId,
    setSelectedProviderId,
    refreshProviders,
    readyApiCount,
    setReadyApiCount,
    apiChatActive,
    setApiChatActive,
    apiDisplayMessages,
    apiBusy,
    apiStatusText,
    apiStreamingText,
    apiErrorText,
    handleSendApiPrompt,
    handleAbortApiAgent,
    clearApiChat
  }
}
