import type { MemoryEvent, TaskState } from './memory-store'

export const DEFAULT_HANDOFF_MAX_TOKENS = 750

export interface HandoffBriefOptions {
  workspaceName?: string
  fromSource?: string
  toTarget?: string
  pendingPaths?: string[]
  maxTokens?: number
  includeResumeInstruction?: boolean
}

export interface HandoffBrief {
  markdown: string
  tokenEstimate: number
  truncated: boolean
}

/** Fast UTF-8 byte-based token estimate (approx. 4 bytes per token). */
export function estimateBriefTokens(text: string): number {
  if (!text) return 0
  return Math.ceil(text.length / 4)
}

function clampText(text: string, maxChars: number): string {
  const clean = text.trim()
  if (clean.length <= maxChars) return clean
  return `${clean.slice(0, Math.max(0, maxChars - 3)).trimEnd()}...`
}

/**
 * Builds a compact, free-tier-friendly Handoff Brief from externalized TaskState
 * and recent JSONL events. Never drops Goal, Next Step, or Active Error; trims
 * lower-priority history (events, recent files, decisions) to stay under maxTokens.
 */
export function buildHandoffBrief(
  state: TaskState,
  recentEvents: MemoryEvent[],
  options: HandoffBriefOptions = {}
): HandoffBrief {
  const maxTokens = Math.max(150, options.maxTokens ?? DEFAULT_HANDOFF_MAX_TOKENS)
  const pendingPaths = Array.from(new Set(options.pendingPaths ?? []))
  const includeResume = options.includeResumeInstruction ?? true

  const doneItems = state.checklist.filter((i) => i.done)
  const openItems = state.checklist.filter((i) => !i.done)
  const inferredNextStep = state.nextStep.trim() || openItems[0]?.text || ''

  const headerParts = ['# ElixirForge Handoff Brief']
  const meta: string[] = []
  if (options.workspaceName) meta.push(`Project: ${options.workspaceName}`)
  const fromLabel = options.fromSource || state.lastSource
  if (fromLabel && options.toTarget) meta.push(`Handoff: ${fromLabel} -> ${options.toTarget}`)
  else if (fromLabel) meta.push(`From: ${fromLabel}`)
  else if (options.toTarget) meta.push(`To: ${options.toTarget}`)
  if (meta.length > 0) headerParts.push(`_${meta.join(' | ')}_`)

  const coreSections: string[] = []
  if (state.goal.trim()) {
    coreSections.push(`## Goal\n${clampText(state.goal, 400)}`)
  }
  if (inferredNextStep) {
    coreSections.push(`## Next Step\n${clampText(inferredNextStep, 300)}`)
  }
  if (state.activeError.trim()) {
    coreSections.push(`## Active Error / Blocker\n${clampText(state.activeError, 350)}`)
  }

  const footer = includeResume
    ? 'Continue strictly from **Next Step** above. Use `elixir-read` / `elixir-search` only for specific files you need instead of guessing.'
    : ''

  // Progressive detail budgets (highest -> tightest) so we stay inside maxTokens.
  let truncated = false
  const plans = [
    { open: 8, done: 5, decisions: 5, touched: 10, recent: 6, pending: 10, events: 6 },
    { open: 5, done: 3, decisions: 3, touched: 6, recent: 4, pending: 6, events: 4 },
    { open: 3, done: 2, decisions: 2, touched: 4, recent: 0, pending: 4, events: 2 },
    { open: 2, done: 0, decisions: 1, touched: 3, recent: 0, pending: 3, events: 0 },
    { open: 0, done: 0, decisions: 0, touched: 0, recent: 0, pending: 0, events: 0 }
  ]

  const render = (plan: (typeof plans)[number]): string => {
    const sections: string[] = [...headerParts, ...coreSections]

    const checklistLines: string[] = []
    for (const item of openItems.slice(0, plan.open)) {
      checklistLines.push(`- [ ] ${clampText(item.text, 120)}`)
    }
    for (const item of doneItems.slice(-plan.done)) {
      if (plan.done > 0) checklistLines.push(`- [x] ${clampText(item.text, 100)}`)
    }
    if (checklistLines.length > 0) {
      const overflow =
        openItems.length > plan.open || doneItems.length > plan.done
          ? `\n_(+${Math.max(0, openItems.length - plan.open)} open, +${Math.max(0, doneItems.length - plan.done)} done omitted)_`
          : ''
      sections.push(`## Checklist\n${checklistLines.join('\n')}${overflow}`)
    }

    if (plan.pending > 0 && pendingPaths.length > 0) {
      const shown = pendingPaths.slice(0, plan.pending).map((p) => `\`${p}\``).join(', ')
      const more = pendingPaths.length > plan.pending ? ` (+${pendingPaths.length - plan.pending} more)` : ''
      sections.push(`## Pending Staging Diffs\n${shown}${more}`)
    }

    if (plan.touched > 0 && state.touchedFiles.length > 0) {
      const shown = state.touchedFiles.slice(0, plan.touched).map((p) => `\`${p}\``).join(', ')
      const more = state.touchedFiles.length > plan.touched ? ` (+${state.touchedFiles.length - plan.touched} more)` : ''
      sections.push(`## Files Changed\n${shown}${more}`)
    }

    if (plan.recent > 0 && state.recentFiles.length > 0) {
      const shown = state.recentFiles.slice(0, plan.recent).map((p) => `\`${p}\``).join(', ')
      sections.push(`## Recently Read\n${shown}`)
    }

    if (plan.decisions > 0 && state.decisions.length > 0) {
      const lines = state.decisions
        .slice(0, plan.decisions)
        .map((d) => `- ${clampText(d.text, 130)}`)
      sections.push(`## Key Decisions\n${lines.join('\n')}`)
    }

    if (plan.events > 0 && recentEvents.length > 0) {
      const lines = recentEvents
        .slice(0, plan.events)
        .map((e) => `- [${e.kind}] ${clampText(e.summary, 110)}`)
      sections.push(`## Recent Activity\n${lines.join('\n')}`)
    }

    if (footer) sections.push(footer)
    return sections.join('\n\n')
  }

  let markdown = ''
  for (let i = 0; i < plans.length; i += 1) {
    const plan = plans[i]
    markdown = render(plan)
    const omittedAny =
      openItems.length > plan.open ||
      doneItems.length > plan.done ||
      state.decisions.length > plan.decisions ||
      state.touchedFiles.length > plan.touched ||
      state.recentFiles.length > plan.recent ||
      pendingPaths.length > plan.pending ||
      recentEvents.length > plan.events
    if (estimateBriefTokens(markdown) <= maxTokens) {
      if (i > 0 || omittedAny) truncated = true
      break
    }
    truncated = true
  }

  // Final hard cap only if core goal/error/nextStep alone exceeded maxTokens.
  const maxChars = maxTokens * 4
  if (markdown.length > maxChars) {
    markdown = `${markdown.slice(0, Math.max(0, maxChars - 3)).trimEnd()}...`
    truncated = true
  }

  return {
    markdown,
    tokenEstimate: estimateBriefTokens(markdown),
    truncated
  }
}
