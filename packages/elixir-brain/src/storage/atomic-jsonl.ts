import { randomBytes } from 'node:crypto'
import { appendFile, mkdir, open, readFile, rename, rm } from 'node:fs/promises'
import path from 'node:path'
import { assertNotAborted, BrainError } from '../types/contracts.js'

const fileLocks = new Map<string, Promise<unknown>>()

/** Serializes async file mutations per absolute path so concurrent writes never interleave. */
export async function withFileLock<T>(filePath: string, fn: () => Promise<T>): Promise<T> {
  const key = path.resolve(filePath)
  const prev = fileLocks.get(key) ?? Promise.resolve()
  let release!: () => void
  const next = new Promise<void>((resolve) => {
    release = resolve
  })
  const chained = prev.then(() => next)
  fileLocks.set(key, chained)

  try {
    await prev
    return await fn()
  } finally {
    release()
    if (fileLocks.get(key) === chained) {
      fileLocks.delete(key)
    }
  }
}

async function renameWithWinRetry(tmpPath: string, targetPath: string): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await rename(tmpPath, targetPath)
      return
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code
      if ((code === 'EPERM' || code === 'EBUSY') && attempt < 2) {
        await new Promise((r) => setTimeout(r, 20 * (attempt + 1)))
        continue
      }
      throw err
    }
  }
}

/** Atomically writes UTF-8 content via temp file + fsync + rename. */
export async function atomicWriteFile(
  targetPath: string,
  content: string,
  signal?: AbortSignal
): Promise<void> {
  assertNotAborted(signal)
  await withFileLock(targetPath, async () => {
    assertNotAborted(signal)
    await mkdir(path.dirname(targetPath), { recursive: true })
    const tmpPath = `${targetPath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
    const handle = await open(tmpPath, 'w', 0o600)
    try {
      await handle.writeFile(content, 'utf8')
      await handle.sync()
    } catch (err) {
      await handle.close().catch(() => {})
      await rm(tmpPath, { force: true }).catch(() => {})
      throw new BrainError('IO_ERROR', `Failed atomic write for "${targetPath}"`, { cause: err })
    }
    await handle.close()
    try {
      await renameWithWinRetry(tmpPath, targetPath)
    } catch (err) {
      await rm(tmpPath, { force: true }).catch(() => {})
      throw new BrainError('IO_ERROR', `Failed atomic rename for "${targetPath}"`, { cause: err })
    }
  })
}

export async function atomicWriteJson(
  targetPath: string,
  data: unknown,
  signal?: AbortSignal
): Promise<void> {
  await atomicWriteFile(targetPath, `${JSON.stringify(data, null, 2)}\n`, signal)
}

export async function readJsonSafe<T>(
  targetPath: string,
  fallback: T,
  signal?: AbortSignal
): Promise<T> {
  assertNotAborted(signal)
  try {
    const raw = await readFile(targetPath, 'utf8')
    assertNotAborted(signal)
    return JSON.parse(raw) as T
  } catch (err) {
    if (err instanceof BrainError) throw err
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return fallback
    }
    throw new BrainError('IO_ERROR', `Failed to read JSON file "${targetPath}"`, { cause: err })
  }
}

/** Appends a single JSON object as one LF-terminated JSONL line under a per-file mutex. */
export async function appendJsonlLine(
  targetPath: string,
  record: unknown,
  signal?: AbortSignal
): Promise<void> {
  assertNotAborted(signal)
  const line = `${JSON.stringify(record)}\n`
  await withFileLock(targetPath, async () => {
    assertNotAborted(signal)
    await mkdir(path.dirname(targetPath), { recursive: true })
    try {
      await appendFile(targetPath, line, 'utf8')
    } catch (err) {
      throw new BrainError('IO_ERROR', `Failed to append JSONL line to "${targetPath}"`, {
        cause: err
      })
    }
  })
}

export interface JsonlReadResult<T> {
  records: T[]
  corruptLines: Array<{ lineNumber: number; raw: string; error: string }>
}

/**
 * Reads a JSONL file safely, returning valid parsed records and reporting any corrupt lines
 * (e.g. from an abrupt crash mid-append) without discarding valid history.
 */
export async function readJsonlSafe<T>(
  targetPath: string,
  signal?: AbortSignal
): Promise<JsonlReadResult<T>> {
  assertNotAborted(signal)
  let raw: string
  try {
    raw = await readFile(targetPath, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return { records: [], corruptLines: [] }
    }
    throw new BrainError('IO_ERROR', `Failed to read JSONL file "${targetPath}"`, { cause: err })
  }
  assertNotAborted(signal)

  const records: T[] = []
  const corruptLines: Array<{ lineNumber: number; raw: string; error: string }> = []
  const lines = raw.split(/\r?\n/)

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]?.trim()
    if (!line) continue
    try {
      records.push(JSON.parse(line) as T)
    } catch (err) {
      corruptLines.push({
        lineNumber: i + 1,
        raw: line,
        error: err instanceof Error ? err.message : 'Invalid JSON'
      })
    }
  }

  return { records, corruptLines }
}
