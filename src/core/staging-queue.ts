import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { applyEol, detectEol, normalizeToLf, type LineEnding } from './eol'
import { CheckpointStore, sha256Hex, type CheckpointSummary } from './checkpoints'
import { assertInsideJail, DEFAULT_MAX_FILE_BYTES, JailError } from './workspace-jail'

export type PendingEditKind = 'create' | 'modify' | 'delete'

export interface StageEditInput {
  relPath: string
  kind: PendingEditKind
  proposedContent?: string
  source: string
  summary?: string
}

export interface PendingEdit {
  id: string
  relPath: string
  kind: PendingEditKind
  source: string
  summary?: string
  baseExists: boolean
  baseHash: string | null
  baseContent: string
  proposedContent: string
  originalEol: LineEnding
  createdAt: string
  conflict: boolean
  conflictReason?: string
}

export interface AcceptEditsResult {
  checkpoint: CheckpointSummary
  applied: string[]
}

async function readRawIfExists(absPath: string): Promise<Buffer | null> {
  try {
    return await readFile(absPath)
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException)?.code
    if (code === 'ENOENT') return null
    throw err
  }
}

async function writeFileAtomic(absPath: string, content: string): Promise<void> {
  await mkdir(path.dirname(absPath), { recursive: true })
  const tmpPath = `${absPath}.${randomBytes(4).toString('hex')}.tmp`
  await writeFile(tmpPath, content, 'utf8')
  await rename(tmpPath, absPath)
}

/**
 * Holds AI-proposed edits in memory until the user explicitly reviews and
 * accepts them. Checks disk hashes for conflicts and always creates a
 * pre-apply checkpoint before writing inside the Folder Jail.
 */
export class StagingQueue {
  private readonly edits = new Map<string, PendingEdit>()

  clear(): void {
    this.edits.clear()
  }

  private findByRelPath(relPath: string): PendingEdit | undefined {
    for (const edit of this.edits.values()) {
      if (edit.relPath === relPath) return edit
    }
    return undefined
  }

  private async computeConflict(rootDir: string, edit: PendingEdit): Promise<{ conflict: boolean; conflictReason?: string }> {
    const { absPath } = await assertInsideJail(rootDir, edit.relPath)
    const currentRaw = await readRawIfExists(absPath)
    if (!edit.baseExists) {
      if (currentRaw !== null) {
        return {
          conflict: true,
          conflictReason: 'File was created on disk after this edit was staged.'
        }
      }
      return { conflict: false }
    }
    if (currentRaw === null) {
      return {
        conflict: true,
        conflictReason: 'File was deleted on disk after this edit was staged.'
      }
    }
    const currentHash = sha256Hex(currentRaw)
    if (currentHash !== edit.baseHash) {
      return {
        conflict: true,
        conflictReason: 'File was modified on disk after this edit was staged.'
      }
    }
    return { conflict: false }
  }

  async stage(rootDir: string, input: StageEditInput): Promise<PendingEdit> {
    const { absPath, relPath } = await assertInsideJail(rootDir, input.relPath)
    if (!relPath) {
      throw new JailError('Cannot stage an edit targeting the workspace root.')
    }

    const existingRaw = await readRawIfExists(absPath)
    if (existingRaw !== null) {
      if (existingRaw.byteLength > DEFAULT_MAX_FILE_BYTES) {
        throw new JailError(`File exceeds staging size limit (${DEFAULT_MAX_FILE_BYTES} bytes): "${relPath}"`) 
      }
      if (existingRaw.includes(0)) {
        throw new JailError(`Binary files cannot be staged for text diff: "${relPath}"`) 
      }
    }

    if (input.kind === 'create' && existingRaw !== null) {
      throw new Error(`Cannot stage create for existing file: "${relPath}". Use "modify" instead.`)
    }
    if ((input.kind === 'modify' || input.kind === 'delete') && existingRaw === null) {
      throw new Error(`Cannot stage ${input.kind} for missing file: "${relPath}".`)
    }

    const existingText = existingRaw ? existingRaw.toString('utf8') : ''
    const originalEol: LineEnding = existingRaw ? detectEol(existingText) : 'lf'
    const baseContent = normalizeToLf(existingText)
    const proposedContent = input.kind === 'delete' ? '' : normalizeToLf(input.proposedContent ?? '')

    // Replace any previous staged edit for the same file so the queue stays unambiguous.
    const prev = this.findByRelPath(relPath)
    if (prev) {
      this.edits.delete(prev.id)
    }

    const id = randomBytes(6).toString('hex')
    const edit: PendingEdit = {
      id,
      relPath,
      kind: input.kind,
      source: input.source,
      summary: input.summary,
      baseExists: existingRaw !== null,
      baseHash: existingRaw ? sha256Hex(existingRaw) : null,
      baseContent,
      proposedContent,
      originalEol,
      createdAt: new Date().toISOString(),
      conflict: false
    }

    this.edits.set(id, edit)
    return { ...edit }
  }

  async list(rootDir: string): Promise<PendingEdit[]> {
    const out: PendingEdit[] = []
    for (const edit of this.edits.values()) {
      const status = await this.computeConflict(rootDir, edit)
      edit.conflict = status.conflict
      edit.conflictReason = status.conflictReason
      out.push({ ...edit })
    }
    out.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    return out
  }

  reject(id: string): boolean {
    return this.edits.delete(id)
  }

  rejectAll(): number {
    const count = this.edits.size
    this.edits.clear()
    return count
  }

  async accept(
    rootDir: string,
    ids: string[],
    checkpoints: CheckpointStore,
    label?: string
  ): Promise<AcceptEditsResult> {
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new Error('No pending edit IDs provided.')
    }

    const selected: PendingEdit[] = []
    for (const id of Array.from(new Set(ids))) {
      const edit = this.edits.get(id)
      if (!edit) {
        throw new Error(`Pending edit not found: "${id}"`) 
      }
      selected.push(edit)
    }

    // All-or-nothing conflict pre-check before touching a single file on disk.
    const conflicts: string[] = []
    for (const edit of selected) {
      const status = await this.computeConflict(rootDir, edit)
      edit.conflict = status.conflict
      edit.conflictReason = status.conflictReason
      if (status.conflict) {
        conflicts.push(`${edit.relPath}: ${status.conflictReason}`)
      }
    }
    if (conflicts.length > 0) {
      throw new Error(`Refusing to apply due to conflict(s):\n${conflicts.join('\n')}`)
    }

    const checkpointLabel =
      label ??
      (selected.length === 1
        ? `Apply ${selected[0].kind} ${selected[0].relPath}`
        : `Apply ${selected.length} staged edits`)

    const checkpoint = await checkpoints.create(
      rootDir,
      checkpointLabel,
      selected.map((e) => e.relPath)
    )

    const applied: string[] = []
    for (const edit of selected) {
      const jailed = await assertInsideJail(rootDir, edit.relPath)
      if (edit.kind === 'delete') {
        try {
          await unlink(jailed.absPath)
        } catch (err: unknown) {
          const code = (err as NodeJS.ErrnoException)?.code
          if (code !== 'ENOENT') throw err
        }
      } else {
        const finalText = applyEol(edit.proposedContent, edit.originalEol)
        await writeFileAtomic(jailed.absPath, finalText)
      }
      this.edits.delete(edit.id)
      applied.push(edit.relPath)
    }

    return { checkpoint, applied }
  }
}
