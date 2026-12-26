export interface ExactTextEdit {
  oldText: string
  newText: string
  replaceAll?: boolean
}

export interface ApplyEditOutcome {
  ok: boolean
  content: string
  error?: string
  appliedCount: number
}

function normalizeLf(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
}

/** Applies sequential exact text replacements on LF-normalized text. */
export function applyExactEdits(originalContent: string, edits: ExactTextEdit[]): ApplyEditOutcome {
  if (!Array.isArray(edits) || edits.length === 0) {
    return { ok: false, content: originalContent, error: 'edits array cannot be empty.', appliedCount: 0 }
  }

  let current = normalizeLf(originalContent)
  let appliedCount = 0

  for (let idx = 0; idx < edits.length; idx += 1) {
    const edit = edits[idx]
    const oldText = normalizeLf(edit.oldText ?? '')
    const newText = normalizeLf(edit.newText ?? '')
    if (!oldText) {
      return {
        ok: false,
        content: originalContent,
        error: `Edit #${idx + 1}: oldText cannot be empty.`,
        appliedCount
      }
    }

    if (edit.replaceAll) {
      if (!current.includes(oldText)) {
        return {
          ok: false,
          content: originalContent,
          error: `Edit #${idx + 1}: oldText not found in file.`,
          appliedCount
        }
      }
      const parts = current.split(oldText)
      appliedCount += parts.length - 1
      current = parts.join(newText)
      continue
    }

    const firstIdx = current.indexOf(oldText)
    if (firstIdx === -1) {
      return {
        ok: false,
        content: originalContent,
        error: `Edit #${idx + 1}: oldText not found in file.`,
        appliedCount
      }
    }
    const secondIdx = current.indexOf(oldText, firstIdx + 1)
    if (secondIdx !== -1) {
      return {
        ok: false,
        content: originalContent,
        error: `Edit #${idx + 1}: oldText matched multiple locations; include more context or set replaceAll: true.`,
        appliedCount
      }
    }

    current = current.slice(0, firstIdx) + newText + current.slice(firstIdx + oldText.length)
    appliedCount += 1
  }

  return { ok: true, content: current, appliedCount }
}

interface DiffHunk {
  oldStart: number
  lines: string[]
}

function parseUnifiedHunks(patchText: string): DiffHunk[] {
  const lines = normalizeLf(patchText).split('\n')
  const hunks: DiffHunk[] = []
  let active: DiffHunk | null = null

  for (const line of lines) {
    const header = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/.exec(line)
    if (header) {
      if (active) hunks.push(active)
      active = { oldStart: Number.parseInt(header[1], 10), lines: [] }
      continue
    }
    if (!active) continue
    if (line.startsWith(' ') || line.startsWith('+') || line.startsWith('-') || line === '') {
      active.lines.push(line)
    } else if (line.startsWith('\\')) {
      // Ignore "\ No newline at end of file" marker.
    }
  }
  if (active) hunks.push(active)
  return hunks
}

function matchesAt(targetLines: string[], pos: number, expected: string[]): boolean {
  if (pos < 0 || pos + expected.length > targetLines.length) return false
  for (let i = 0; i < expected.length; i += 1) {
    if (targetLines[pos + i] !== expected[i]) return false
  }
  return true
}

/** Applies standard unified diff @@ hunks cleanly on LF-normalized text. */
export function applyUnifiedDiffPatch(originalContent: string, patchText: string): ApplyEditOutcome {
  const hunks = parseUnifiedHunks(patchText)
  if (hunks.length === 0) {
    return {
      ok: false,
      content: originalContent,
      error: 'No valid unified diff @@ hunks found in patch.',
      appliedCount: 0
    }
  }

  let fileLines = normalizeLf(originalContent).split('\n')
  let appliedCount = 0
  let lineOffset = 0

  for (let hIdx = 0; hIdx < hunks.length; hIdx += 1) {
    const hunk = hunks[hIdx]
    const expectedOld: string[] = []
    const replacement: string[] = []

    for (const raw of hunk.lines) {
      if (raw.startsWith('-')) {
        expectedOld.push(raw.slice(1))
      } else if (raw.startsWith('+')) {
        replacement.push(raw.slice(1))
      } else if (raw.startsWith(' ')) {
        const txt = raw.slice(1)
        expectedOld.push(txt)
        replacement.push(txt)
      } else if (raw === '') {
        // Trailing blank line inside a hunk acts as empty context only before EOF.
      }
    }

    const hintIdx = Math.max(0, hunk.oldStart - 1 + lineOffset)
    let matchPos = -1
    if (matchesAt(fileLines, hintIdx, expectedOld)) {
      matchPos = hintIdx
    } else {
      for (let i = 0; i <= fileLines.length - expectedOld.length; i += 1) {
        if (matchesAt(fileLines, i, expectedOld)) {
          if (matchPos !== -1) {
            return {
              ok: false,
              content: originalContent,
              error: `Hunk #${hIdx + 1} context matched multiple locations; include more surrounding lines.`,
              appliedCount
            }
          }
          matchPos = i
        }
      }
    }

    if (matchPos === -1) {
      return {
        ok: false,
        content: originalContent,
        error: `Hunk #${hIdx + 1} failed to apply (context/removed lines did not match around line ${hunk.oldStart}).`,
        appliedCount
      }
    }

    fileLines = [
      ...fileLines.slice(0, matchPos),
      ...replacement,
      ...fileLines.slice(matchPos + expectedOld.length)
    ]
    lineOffset += replacement.length - expectedOld.length
    appliedCount += 1
  }

  return { ok: true, content: fileLines.join('\n'), appliedCount }
}

/** Builds a compact unified diff snippet suitable for dryRun preview responses. */
export function formatSimpleUnifiedDiff(relPath: string, before: string, after: string): string {
  const a = normalizeLf(before).split('\n')
  const b = normalizeLf(after).split('\n')
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1
  let endA = a.length - 1
  let endB = b.length - 1
  while (endA >= start && endB >= start && a[endA] === b[endB]) {
    endA -= 1
    endB -= 1
  }
  if (start > endA && start > endB) {
    return `--- ${relPath}\n+++ ${relPath}\n(no changes)`
  }
  const ctxStart = Math.max(0, start - 2)
  const ctxEndA = Math.min(a.length - 1, endA + 2)
  const ctxEndB = Math.min(b.length - 1, endB + 2)
  const out: string[] = [
    `--- ${relPath}`,
    `+++ ${relPath}`,
    `@@ -${ctxStart + 1},${ctxEndA - ctxStart + 1} +${ctxStart + 1},${ctxEndB - ctxStart + 1} @@`
  ]
  for (let i = ctxStart; i < start; i += 1) out.push(` ${a[i]}`)
  for (let i = start; i <= endA; i += 1) out.push(`-${a[i]}`)
  for (let i = start; i <= endB; i += 1) out.push(`+${b[i]}`)
  for (let i = endA + 1; i <= ctxEndA; i += 1) out.push(` ${a[i]}`)
  return out.join('\n')
}
