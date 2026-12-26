import { readdir } from 'node:fs/promises'
import path from 'node:path'
import type { SkillDescriptor } from './init-prompt'
import { assertInsideJail, normalizeRelPath, readTextPreserveEol } from './workspace-jail'

export const BUILTIN_SKILLS_VIRTUAL_PREFIX = '.elixir-forge/builtin-skills'
const WORKSPACE_SKILL_DIRS = ['.agents/skills', '.codex/skills'] as const

interface BuiltinSkillEntry {
  name: string
  description: string
  content: string
}

const BUILTIN_SKILLS: readonly BuiltinSkillEntry[] = [
  {
    name: 'elixir-handoff',
    description:
      'Write a compact cross-AI handoff brief and keep ElixirForge Shared Memory accurate when approaching rate limits or switching models.',
    content: [
      '---',
      'name: elixir-handoff',
      'description: Write a compact cross-AI handoff brief and keep ElixirForge Shared Memory accurate.',
      '---',
      '',
      '# ElixirForge Handoff Workflow',
      '',
      '1. State the exact current goal, last working verified state, and active error (if any).',
      '2. List only modified/relevant workspace-relative POSIX paths.',
      '3. Provide one concrete next immediate step so the incoming AI can resume without re-scanning the repo.',
      '4. Do not duplicate full file contents inside the brief — reference paths and line numbers.'
    ].join('\n')
  },
  {
    name: 'elixir-diff-safety',
    description:
      'Apply minimal, safe workspace edits using edit_file (with dryRun when unsure) and verify with the smallest relevant test/build command.',
    content: [
      '---',
      'name: elixir-diff-safety',
      'description: Apply minimal, safe workspace edits using edit_file and verify cleanly.',
      '---',
      '',
      '# ElixirForge Diff Safety Workflow',
      '',
      '1. Always call `read_file` before editing unfamiliar code.',
      '2. Prefer `edit_file` (exact replacements or unified diff) over full-file `write_file` overwrites.',
      '3. Never copy `43: ` line-number prefixes from `read_file` output into edits or patches.',
      '4. Preserve original line endings (`LF`/`CRLF`) and repo style; keep changes tightly scoped.',
      '5. Run the smallest relevant check (e.g. `npm run typecheck` or targeted test) after edits.'
    ].join('\n')
  }
]

function unquoteYamlScalar(raw: string): string {
  const trimmed = raw.trim()
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).replace(/\\"/g, '"').replace(/\\'/g, "'")
  }
  return trimmed
}

export function parseSkillFrontmatter(markdown: string): { name?: string; description?: string } {
  const normalized = markdown.replace(/\r\n/g, '\n').replace(/^\uFEFF/, '')
  if (!normalized.startsWith('---\n')) return {}
  const endIdx = normalized.indexOf('\n---', 3)
  if (endIdx < 0) return {}

  const block = normalized.slice(4, endIdx)
  const result: { name?: string; description?: string } = {}
  for (const line of block.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const colonIdx = trimmed.indexOf(':')
    if (colonIdx <= 0) continue
    const key = trimmed.slice(0, colonIdx).trim().toLowerCase()
    const val = unquoteYamlScalar(trimmed.slice(colonIdx + 1))
    if (!val) continue
    if (key === 'name' && !result.name) result.name = val
    else if (key === 'description' && !result.description) result.description = val
  }
  return result
}

export function resolveBuiltinSkillFile(virtualPath: string): string | null {
  const trimmed = virtualPath.trim()
  if (!trimmed || trimmed.includes('\\') || trimmed.includes('..') || trimmed.startsWith('/')) {
    return null
  }
  let normalized: string
  try {
    normalized = normalizeRelPath(trimmed)
  } catch {
    return null
  }
  for (const entry of BUILTIN_SKILLS) {
    const expected = `${BUILTIN_SKILLS_VIRTUAL_PREFIX}/${entry.name}/SKILL.md`
    if (normalized === expected) {
      return entry.content
    }
  }
  return null
}

export function listBuiltinSkills(): SkillDescriptor[] {
  return BUILTIN_SKILLS.map((entry) => ({
    name: entry.name,
    description: entry.description,
    relativePath: `${BUILTIN_SKILLS_VIRTUAL_PREFIX}/${entry.name}`,
    sourceDir: BUILTIN_SKILLS_VIRTUAL_PREFIX,
    skillFilePath: `${BUILTIN_SKILLS_VIRTUAL_PREFIX}/${entry.name}/SKILL.md`,
    source: 'builtin'
  }))
}

async function scanWorkspaceSkillDir(
  rootDir: string,
  sourceDirRel: string
): Promise<SkillDescriptor[]> {
  const found: SkillDescriptor[] = []
  let dirAbs: string
  try {
    const jailed = await assertInsideJail(rootDir, sourceDirRel)
    dirAbs = jailed.absPath
  } catch {
    return found
  }

  let entries
  try {
    entries = await readdir(dirAbs, { withFileTypes: true })
  } catch {
    return found
  }

  entries.sort((a, b) => a.name.localeCompare(b.name))
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const relDir = `${sourceDirRel}/${entry.name}`
    const skillFileRel = `${relDir}/SKILL.md`
    try {
      await assertInsideJail(rootDir, skillFileRel)
      const file = await readTextPreserveEol(rootDir, skillFileRel)
      if (file.sensitive) continue
      const meta = parseSkillFrontmatter(file.content)
      const name = meta.name?.trim() || entry.name
      const description = meta.description?.trim() || `Workspace skill from ${relDir}`
      found.push({
        name,
        description,
        relativePath: relDir,
        sourceDir: sourceDirRel,
        skillFilePath: skillFileRel,
        source: 'workspace'
      })
    } catch {
      // Skip folders without readable SKILL.md or outside jail.
    }
  }
  return found
}

/**
 * Loads workspace skills (.agents/skills, .codex/skills) and built-in virtual skills.
 * Workspace skills take precedence when sharing the same skill name.
 */
export async function loadSkills(rootDir: string | null): Promise<SkillDescriptor[]> {
  const byName = new Map<string, SkillDescriptor>()
  for (const builtin of listBuiltinSkills()) {
    byName.set(builtin.name, builtin)
  }

  if (rootDir) {
    for (const sourceDir of WORKSPACE_SKILL_DIRS) {
      const wsSkills = await scanWorkspaceSkillDir(rootDir, sourceDir)
      for (const skill of wsSkills) {
        byName.set(skill.name, skill)
      }
    }
  }

  return Array.from(byName.values()).sort((a, b) => {
    if (a.source !== b.source) return a.source === 'workspace' ? -1 : 1
    return path.posix.basename(a.relativePath).localeCompare(path.posix.basename(b.relativePath))
  })
}
