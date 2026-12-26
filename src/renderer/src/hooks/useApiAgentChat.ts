import { useCallback, useEffect, useRef, useState } from 'react'
import type { ApiChatMessageDto } from '@shared/ipc'
import type { ApiChatDisplayItem } from '../components/ApiChatPane'

interface UseApiAgentChatOptions {
  selectedRanges: Map<string, string>
  showNotice: (msg: string) => void
  refreshStagingAndCheckpoints: () => Promise<void>
  refreshMemory: () => Promise<void>
}

export function useApiAgentChat({
  selectedRanges,
  showNotice,
  refreshStagingAndCheckpoints,
  refreshMemory
}: UseApiAgentChatOptions) {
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

  useEffect(() => {
    let mounted = true
    window.elixir
      .listProviders()
      .then((provRes) => {
        if (!mounted) return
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
        const res = await window.elixir.runApiAgent({
          runId,
          history: apiHistory,
          userPrompt: opts.promptText,
          contextItems,
          includeMemory: opts.includeMemory,
          maxSteps: 4
        })

        if (!res.ok) {
          setApiErrorText(res.error || 'API Agent failed.')
          return false
        }

        setApiHistory((prev) => [...prev, ...res.newMessages])
        setApiDisplayMessages((prev) => [
          ...prev,
          {
            id: `${runId}-a`,
            role: 'assistant',
            content: res.finalContent || '(Empty response)',
            meta: `${res.providerName ?? 'API'} · ${res.model ?? ''}`,
            tools: activeApiToolsRef.current,
            staged: res.stagedPaths,
            error: res.errors.length > 0 ? res.errors.join(' | ') : undefined
          }
        ])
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
        setApiErrorText(err instanceof Error ? err.message : 'API Agent request failed.')
        return false
      } finally {
        activeApiRunIdRef.current = null
        setApiBusy(false)
        setApiStatusText('')
        setApiStreamingText('')
      }
    },
    [apiHistory, refreshMemory, refreshStagingAndCheckpoints, selectedRanges, showNotice]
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
