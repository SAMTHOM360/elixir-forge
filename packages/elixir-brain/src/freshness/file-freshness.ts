import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { resolveJailedPath } from '../security/folder-jail.js'
import { atomicWriteJson, readJsonSafe } from '../storage/atomic-jsonl.js'
import {
  assertNotAborted,
  BrainError,
  type FileEditorKind,
  type FileFreshnessEntry,
  type FreshnessCheckResult
} from '../types/contracts.js'

interface PersistedFreshnessFile {
  schemaVersion: 1
  entries: Record<string, FileFreshnessEntry>
}

export function computeSha256(content: Buffer | string): string {
  return createHash('sha256').update(content).digest('hex')
}

export class FileFreshnessIndex {
  private readonly workspaceRoot: string
  private readonly indexPath: string
  private readonly entries = new Map<string, FileFreshnessEntry>()
  private loaded = false

  constructor(workspaceRoot: string, brainDir: string) {
    this.workspaceRoot = path.resolve(workspaceRoot)
    this.indexPath = path.join(brainDir, 'freshness.json')
  }

  async load(signal?: AbortSignal): Promise<void> {
    assertNotAborted(signal)
    const data = await readJsonSafe<PersistedFreshnessFile>(
      this.indexPath,
      { schemaVersion: 1, entries: {} },
      signal
    )
    this.entries.clear()
    if (data && typeof data === 'object' && data.entries && typeof data.entries === 'object') {
      for (const [relPath, entry] of Object.entries(data.entries)) {
        if (entry && typeof entry.contentSha256 === 'string') {
          this.entries.set(relPath, structuredClone(entry))
        }
      }
    }
    this.loaded = true
  }

  private assertLoaded(): void {
    if (!this.loaded) {
      throw new BrainError('NOT_INITIALIZED', 'FileFreshnessIndex must be loaded before use.')
    }
  }

  private async save(signal?: AbortSignal): Promise<void> {
    const obj: Record<string, FileFreshnessEntry> = {}
    for (const key of Array.from(this.entries.keys()).sort()) {
      const entry = this.entries.get(key)
      if (entry) obj[key] = entry
    }
    const payload: PersistedFreshnessFile = {
      schemaVersion: 1,
      entries: obj
    }
    await atomicWriteJson(this.indexPath, payload, signal)
  }

  private async hashDiskFile(
    rawRelPath: string,
    signal?: AbortSignal
  ): Promise<{ relPath: string; sha256: string } | { relPath: string; missing: true }> {
    const resolved = await resolveJailedPath(this.workspaceRoot, rawRelPath, { signal })
    assertNotAborted(signal)
    try {
      const buf = await readFile(resolved.absPath)
      assertNotAborted(signal)
      return { relPath: resolved.relPath, sha256: computeSha256(buf) }
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
        return { relPath: resolved.relPath, missing: true }
      }
      throw new BrainError('IO_ERROR', `Failed to read file "${resolved.relPath}" for hashing`, {
        cause: err
      })
    }
  }

  async markRead(
    rawRelPath: string,
    seq: number,
    options?: { symbolSha256?: string; signal?: AbortSignal }
  ): Promise<FileFreshnessEntry> {
    this.assertLoaded()
    const hashed = await this.hashDiskFile(rawRelPath, options?.signal)
    if ('missing' in hashed) {
      throw new BrainError('NOT_FOUND', `Cannot mark missing file as read: "${hashed.relPath}"`) 
    }

    const prev = this.entries.get(hashed.relPath)
    const contentUnchanged = prev?.contentSha256 === hashed.sha256
    const nextSymbolSha256 = options?.symbolSha256
      ? options.symbolSha256
      : contentUnchanged && prev?.symbolSha256
        ? prev.symbolSha256
        : undefined
    const entry: FileFreshnessEntry = {
      relPath: hashed.relPath,
      contentSha256: hashed.sha256,
      ...(nextSymbolSha256 ? { symbolSha256: nextSymbolSha256 } : {}),
      lastReadSeq: seq,
      lastEditedSeq: prev?.lastEditedSeq ?? 0,
      lastEditor: prev?.lastEditor ?? 'user',
      updatedAt: new Date().toISOString()
    }
    this.entries.set(hashed.relPath, entry)
    await this.save(options?.signal)
    return structuredClone(entry)
  }

  async markEdited(
    rawRelPath: string,
    seq: number,
    editor: FileEditorKind,
    options?: { symbolSha256?: string; signal?: AbortSignal }
  ): Promise<FileFreshnessEntry> {
    this.assertLoaded()
    const hashed = await this.hashDiskFile(rawRelPath, options?.signal)
    if ('missing' in hashed) {
      throw new BrainError(
        'NOT_FOUND',
        `Cannot mark missing file as edited: "${hashed.relPath}" (use forget() for deletions)`
      )
    }

    const entry: FileFreshnessEntry = {
      relPath: hashed.relPath,
      contentSha256: hashed.sha256,
      ...(options?.symbolSha256 ? { symbolSha256: options.symbolSha256 } : {}),
      lastReadSeq: seq,
      lastEditedSeq: seq,
      lastEditor: editor,
      updatedAt: new Date().toISOString()
    }
    this.entries.set(hashed.relPath, entry)
    await this.save(options?.signal)
    return structuredClone(entry)
  }

  async forget(rawRelPath: string, signal?: AbortSignal): Promise<boolean> {
    this.assertLoaded()
    const resolved = await resolveJailedPath(this.workspaceRoot, rawRelPath, { signal })
    const deleted = this.entries.delete(resolved.relPath)
    if (deleted) await this.save(signal)
    return deleted
  }

  getEntry(relPath: string): FileFreshnessEntry | undefined {
    this.assertLoaded()
    const entry = this.entries.get(relPath)
    return entry ? structuredClone(entry) : undefined
  }

  getTrackedCount(): number {
    return this.entries.size
  }

  getMaxObservedSeq(): number {
    let maxSeq = 0
    for (const entry of this.entries.values()) {
      if (entry.lastReadSeq > maxSeq) maxSeq = entry.lastReadSeq
      if (entry.lastEditedSeq > maxSeq) maxSeq = entry.lastEditedSeq
    }
    return maxSeq
  }

  async checkFile(rawRelPath: string, signal?: AbortSignal): Promise<FreshnessCheckResult> {
    this.assertLoaded()
    const hashed = await this.hashDiskFile(rawRelPath, signal)
    const indexed = this.entries.get(hashed.relPath)

    if (!indexed) {
      return {
        relPath: hashed.relPath,
        status: 'untracked',
        ...('sha256' in hashed ? { diskSha256: hashed.sha256 } : {})
      }
    }

    if ('missing' in hashed) {
      return {
        relPath: hashed.relPath,
        status: 'deleted',
        indexedSha256: indexed.contentSha256,
        symbolSha256: indexed.symbolSha256,
        lastReadSeq: indexed.lastReadSeq,
        lastEditedSeq: indexed.lastEditedSeq,
        lastEditor: indexed.lastEditor
      }
    }

    return {
      relPath: hashed.relPath,
      status: indexed.contentSha256 === hashed.sha256 ? 'fresh' : 'stale',
      diskSha256: hashed.sha256,
      indexedSha256: indexed.contentSha256,
      symbolSha256: indexed.symbolSha256,
      lastReadSeq: indexed.lastReadSeq,
      lastEditedSeq: indexed.lastEditedSeq,
      lastEditor: indexed.lastEditor
    }
  }

  async checkAll(signal?: AbortSignal): Promise<FreshnessCheckResult[]> {
    this.assertLoaded()
    assertNotAborted(signal)
    const keys = Array.from(this.entries.keys()).sort()
    const results: FreshnessCheckResult[] = []
    for (const relPath of keys) {
      results.push(await this.checkFile(relPath, signal))
    }
    return results
  }

  async getStaleAlerts(signal?: AbortSignal): Promise<FreshnessCheckResult[]> {
    const all = await this.checkAll(signal)
    return all.filter((r) => r.status === 'stale' || r.status === 'deleted')
  }
}
