import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { assertInsideJail } from './workspace-jail'

const CHECKPOINTS_REL_DIR = '.elixir-forge/checkpoints'

export interface CheckpointFileEntry {
  relPath: string
  existed: boolean
  snapshotName?: string
  sha256: string | null
}

export interface CheckpointManifest {
  id: string
  label: string
  createdAt: string
  files: CheckpointFileEntry[]
}

export interface CheckpointSummary {
  id: string
  label: string
  createdAt: string
  fileCount: number
  files: string[]
}

export function sha256Hex(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex')
}

function makeCheckpointId(): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const suffix = randomBytes(3).toString('hex')
  return `${stamp}-${suffix}`
}

async function writeFileAtomic(targetPath: string, content: string | Buffer): Promise<void> {
  await mkdir(path.dirname(targetPath), { recursive: true })
  const tmpPath = `${targetPath}.${randomBytes(4).toString('hex')}.tmp`
  await writeFile(tmpPath, content)
  await rename(tmpPath, targetPath)
}

function getCheckpointsRoot(rootReal: string): string {
  return path.join(rootReal, ...CHECKPOINTS_REL_DIR.split('/'))
}

/**
 * Stores pre-apply binary-safe file snapshots under `<root>/.elixir-forge/checkpoints/`
 * so any accepted batch can be rolled back cleanly on Ubuntu 22 and Windows 11.
 */
export class CheckpointStore {
  async create(
    rootDir: string,
    label: string,
    rawRelPaths: string[]
  ): Promise<CheckpointSummary> {
    const uniquePaths = Array.from(new Set(rawRelPaths))
    const resolvedList = await Promise.all(
      uniquePaths.map((rel) => assertInsideJail(rootDir, rel))
    )
    if (resolvedList.length === 0) {
      throw new Error('Cannot create checkpoint with zero files.')
    }

    const rootReal = resolvedList[0].rootReal
    const id = makeCheckpointId()
    const cpDir = path.join(getCheckpointsRoot(rootReal), id)
    const filesDir = path.join(cpDir, 'files')
    await mkdir(filesDir, { recursive: true })

    const files: CheckpointFileEntry[] = []

    for (let i = 0; i < resolvedList.length; i += 1) {
      const item = resolvedList[i]
      let raw: Buffer | null = null
      try {
        raw = await readFile(item.absPath)
      } catch (err: unknown) {
        const code = (err as NodeJS.ErrnoException)?.code
        if (code !== 'ENOENT') throw err
      }

      if (raw === null) {
        files.push({
          relPath: item.relPath,
          existed: false,
          sha256: null
        })
        continue
      }

      const digest = sha256Hex(raw)
      const snapshotName = `${i}-${digest.slice(0, 12)}.bak`
      await writeFileAtomic(path.join(filesDir, snapshotName), raw)
      files.push({
        relPath: item.relPath,
        existed: true,
        snapshotName,
        sha256: digest
      })
    }

    const manifest: CheckpointManifest = {
      id,
      label,
      createdAt: new Date().toISOString(),
      files
    }
    await writeFileAtomic(path.join(cpDir, 'manifest.json'), JSON.stringify(manifest, null, 2))

    return {
      id: manifest.id,
      label: manifest.label,
      createdAt: manifest.createdAt,
      fileCount: manifest.files.length,
      files: manifest.files.map((f) => f.relPath)
    }
  }

  async list(rootDir: string): Promise<CheckpointSummary[]> {
    const { rootReal } = await assertInsideJail(rootDir, '')
    const cpRoot = getCheckpointsRoot(rootReal)
    let entries: string[] = []
    try {
      entries = await readdir(cpRoot)
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException)?.code
      if (code === 'ENOENT') return []
      throw err
    }

    const manifests: CheckpointSummary[] = []
    for (const id of entries) {
      const manifestPath = path.join(cpRoot, id, 'manifest.json')
      try {
        const raw = await readFile(manifestPath, 'utf8')
        const parsed = JSON.parse(raw) as CheckpointManifest
        manifests.push({
          id: parsed.id,
          label: parsed.label,
          createdAt: parsed.createdAt,
          fileCount: parsed.files.length,
          files: parsed.files.map((f) => f.relPath)
        })
      } catch {
        // Ignore incomplete or corrupted checkpoint folders.
      }
    }

    manifests.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    return manifests
  }

  async restore(rootDir: string, checkpointId: string): Promise<{ restored: string[]; removed: string[] }> {
    if (!checkpointId || checkpointId.includes('/') || checkpointId.includes('\\') || checkpointId.includes('..')) {
      throw new Error(`Invalid checkpoint id: "${checkpointId}"`) 
    }

    const { rootReal } = await assertInsideJail(rootDir, '')
    const cpDir = path.join(getCheckpointsRoot(rootReal), checkpointId)
    const manifestPath = path.join(cpDir, 'manifest.json')
    const rawManifest = await readFile(manifestPath, 'utf8')
    const manifest = JSON.parse(rawManifest) as CheckpointManifest

    const restored: string[] = []
    const removed: string[] = []

    for (const entry of manifest.files) {
      const jailed = await assertInsideJail(rootReal, entry.relPath)
      if (!entry.existed) {
        try {
          await unlink(jailed.absPath)
          removed.push(jailed.relPath)
        } catch (err: unknown) {
          const code = (err as NodeJS.ErrnoException)?.code
          if (code !== 'ENOENT') throw err
        }
        continue
      }

      if (!entry.snapshotName) {
        throw new Error(`Missing snapshot data for "${entry.relPath}" in checkpoint ${checkpointId}`)
      }
      const snapPath = path.join(cpDir, 'files', entry.snapshotName)
      const snapBytes = await readFile(snapPath)
      await writeFileAtomic(jailed.absPath, snapBytes)
      restored.push(jailed.relPath)
    }

    return { restored, removed }
  }

  async remove(rootDir: string, checkpointId: string): Promise<void> {
    if (!checkpointId || checkpointId.includes('/') || checkpointId.includes('\\') || checkpointId.includes('..')) {
      throw new Error(`Invalid checkpoint id: "${checkpointId}"`) 
    }
    const { rootReal } = await assertInsideJail(rootDir, '')
    const cpDir = path.join(getCheckpointsRoot(rootReal), checkpointId)
    await rm(cpDir, { recursive: true, force: true })
  }
}
