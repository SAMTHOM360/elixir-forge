import { useCallback, useState } from 'react'
import type { CommandAssessmentDto, TerminalRunResultDto } from '@shared/ipc'
import type { PendingAiApprovalPayload } from './useBridgeTabs'

interface UseTerminalAndApprovalOptions {
  showNotice: (msg: string) => void
  onAiResultMarkdown: (markdown: string) => void
}

export function useTerminalAndApproval({
  showNotice,
  onAiResultMarkdown
}: UseTerminalAndApprovalOptions) {
  const [terminalOpen, setTerminalOpen] = useState<boolean>(false)
  const [pendingApproval, setPendingApproval] = useState<PendingAiApprovalPayload | null>(null)
  const [approvalBusy, setApprovalBusy] = useState<boolean>(false)
  const [lastTermResult, setLastTermResult] = useState<TerminalRunResultDto | null>(null)

  const handleRequestTerminalApproval = useCallback(
    (assessment: CommandAssessmentDto, cwd: string) => {
      setPendingApproval({ assessment, cwd })
    },
    []
  )

  const handleApproveOnce = useCallback(() => {
    if (!pendingApproval) return
    const current = pendingApproval
    void (async () => {
      setApprovalBusy(true)
      try {
        const { token } = await window.elixir.approveCommandOnce(current.assessment.command)
        if (current.fromAi) {
          const res = await window.elixir.approveAndExecuteAiCommand({
            command: current.assessment.command,
            path: current.path,
            approvalToken: token,
            callName: current.callName,
            toolArgs: current.toolArgs
          })
          if (res.ok) {
            onAiResultMarkdown(res.resultMarkdown)
            showNotice('AI command executed — result ready in follow-up composer')
          } else {
            showNotice(res.error || 'AI command execution failed.')
          }
          setPendingApproval(null)
        } else {
          const res = await window.elixir.runTerminalCommand({
            runId: `term-apr-${Date.now()}`,
            command: current.assessment.command,
            approvalToken: token
          })
          setLastTermResult(res)
          setPendingApproval(null)
        }
      } catch (err: unknown) {
        showNotice(err instanceof Error ? err.message : 'Approval failed.')
        setPendingApproval(null)
      } finally {
        setApprovalBusy(false)
      }
    })()
  }, [onAiResultMarkdown, pendingApproval, showNotice])

  return {
    terminalOpen,
    setTerminalOpen,
    pendingApproval,
    setPendingApproval,
    approvalBusy,
    lastTermResult,
    handleRequestTerminalApproval,
    handleApproveOnce
  }
}
