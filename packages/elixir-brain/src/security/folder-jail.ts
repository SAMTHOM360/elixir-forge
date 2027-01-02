import { realpath } from 'node:fs/promises'
import path from 'node:path'
import { assertNotAborted, BrainError } from '../types/contracts.js'

const IGNORED_SEGMENTS = new Set([
  '.git',
  'node_modules',
  'dist',
  'out',
  '.cache',
  '.elixir-brain',
  'coverage',
  '.next',
  '.nuxt'
])

const SENSITIVE_FILENAMES = new Set([
  '.env',
  '.npmrc',
  '.pypirc',
  '.netrc',
  'credentials.json',
  'secrets.json'
])

const SENSITIVE_EXTENSIONS = new Set(['.pem', '.key', '.p12', '.pfx', '.jks', '.keystore'])

/**
 * Normalizes a workspace-relative path to POSIX '/' format.
 * Rejects absolute paths, Windows drive letters, UNC paths, home '~', null bytes, and '..' traversal.
 */
export function normalizeRelPath(rawPath: string): string {
  if (typeof rawPath !== 'string') {
    throw new BrainError('JAIL_VIOLATION', 'Path must be a string.')
  }
  if (rawPath.includes('\0')) {
    throw new BrainError('JAIL_VIOLATION', 'Path contains null byte.')
  }

  const trimmed = rawPath.trim()
  if (!trimmed) {
    throw new BrainError('JAIL_VIOLATION', 'Path cannot be empty.')
  }
  if (trimmed.startsWith('~')) {
    throw new BrainError('JAIL_VIOLATION', `Home directory paths are rejected: "${rawPath}"`) 
  }
  if (/^[a-zA-Z]:/.test(trimmed)) {
    throw new BrainError('JAIL_VIOLATION', `Drive-letter paths are rejected: "${rawPath}"`) 
  }
  if (trimmed.startsWith('/') || trimmed.startsWith('\\')) {
    throw new BrainError('JAIL_VIOLATION', `Absolute or UNC paths are rejected: "${rawPath}"`) 
  }

  const posixRaw = trimmed.replace(/\\+/g, '/').replace(/\/+$/g, '')
  if (!posixRaw || posixRaw === '.') return '.'

  const segments = posixRaw.split('/')
  const normalized: string[] = []
  for (const seg of segments) {
    if (!seg || seg === '.') continue
    if (seg === '..') {
      throw new BrainError('JAIL_VIOLATION', `Parent traversal '..' is rejected: "${rawPath}"`) 
    }
    normalized.push(seg)
  }
  return normalized.length > 0 ? normalized.join('/') : '.'
}

/**
 * Checks whether targetPath is inside (or equal to) rootPath without sibling prefix collisions.
 */
export function isPathInsideRoot(
  rootPath: string,
  targetPath: string,
  platform: NodeJS.Platform = process.platform
): boolean {
  const p = platform === 'win32' ? path.win32 : path.posix
  const resolvedRoot = p.resolve(rootPath)
  const resolvedTarget = p.resolve(targetPath)

  const cmpRoot = platform === 'win32' ? resolvedRoot.toLowerCase() : resolvedRoot
  const cmpTarget = platform === 'win32' ? resolvedTarget.toLowerCase() : resolvedTarget

  if (cmpTarget === cmpRoot) return true
  const rootWithSep = cmpRoot.endsWith(p.sep) ? cmpRoot : `${cmpRoot}${p.sep}`
  return cmpTarget.startsWith(rootWithSep)
}

/** Returns true if any segment is a VCS, dependency, build output, or brain internal directory. */
export function shouldIgnoreRelPath(relPath: string): boolean {
  if (relPath === '.') return false
  return relPath.split('/').some((seg) => IGNORED_SEGMENTS.has(seg))
}

/** Returns true for secrets/keyfiles that should never be casually indexed or leaked into prompts. */
export function isSensitiveRelPath(relPath: string): boolean {
  const lower = relPath.toLowerCase()
  const base = path.posix.basename(lower)

  if (base === '.env.example' || base === '.env.sample' || base === '.env.template') {
    return false
  }
  if (SENSITIVE_FILENAMES.has(base) || base.startsWith('.env.')) {
    return true
  }
  if (base.startsWith('id_rsa') || base.startsWith('id_ed25519')) {
    return true
  }
  const ext = path.posix.extname(base)
  return SENSITIVE_EXTENSIONS.has(ext)
}

export interface JailedPathResolution {
  relPath: string
  absPath: string
  realRoot: string
}

/**
 * Resolves a workspace-relative path safely inside rootPath.
 * Walks to the nearest existing ancestor to validate realpath against symlink escapes
 * even when the target file does not yet exist.
 */
export async function resolveJailedPath(
  rootPath: string,
  rawRelPath: string,
  options?: { allowInternalDir?: boolean; allowRoot?: boolean; signal?: AbortSignal }
): Promise<JailedPathResolution> {
  assertNotAborted(options?.signal)

  const relPath = normalizeRelPath(rawRelPath)
  if (relPath === '.' && !options?.allowRoot) {
    throw new BrainError('JAIL_VIOLATION', 'File path cannot point to workspace root ".".')
  }
  if (!options?.allowInternalDir && relPath !== '.') {
    const firstSeg = relPath.split('/')[0]
    if (firstSeg === '.git' || firstSeg === '.elixir-brain') {
      throw new BrainError(
        'JAIL_VIOLATION',
        `Direct access to internal directory "${firstSeg}" is restricted.`
      )
    }
  }

  let realRoot: string
  try {
    realRoot = await realpath(path.resolve(rootPath))
  } catch (err) {
    throw new BrainError('IO_ERROR', `Workspace root does not exist: "${rootPath}"`, {
      cause: err
    })
  }
  assertNotAborted(options?.signal)

  const absPath = relPath === '.' ? realRoot : path.resolve(realRoot, ...relPath.split('/'))
  if (!isPathInsideRoot(realRoot, absPath)) {
    throw new BrainError('JAIL_VIOLATION', `Path escapes workspace root: "${rawRelPath}"`) 
  }

  // Walk up to nearest existing ancestor and verify realpath containment (blocks symlink escapes).
  const trailing: string[] = []
  let cursor = absPath
  while (true) {
    assertNotAborted(options?.signal)
    try {
      const realAncestor = await realpath(cursor)
      if (!isPathInsideRoot(realRoot, realAncestor)) {
        throw new BrainError(
          'JAIL_VIOLATION',
          `Symlink target escapes workspace root: "${rawRelPath}"`) 
      }
      const resolvedReal = trailing.length > 0 ? path.join(realAncestor, ...trailing) : realAncestor
      return {
        relPath,
        absPath: resolvedReal,
        realRoot
      }
    } catch (err) {
      if (err instanceof BrainError) throw err
      const code = (err as NodeJS.ErrnoException)?.code
      if (code !== 'ENOENT') {
        throw new BrainError('IO_ERROR', `Failed to resolve path "${rawRelPath}"`, { cause: err })
      }
      const parent = path.dirname(cursor)
      if (parent === cursor) {
        throw new BrainError('JAIL_VIOLATION', `Cannot resolve path inside root: "${rawRelPath}"`) 
      }
      trailing.unshift(path.basename(cursor))
      cursor = parent
    }
  }
}
