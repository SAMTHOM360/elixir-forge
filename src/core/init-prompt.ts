import { execFile } from 'node:child_process'
import { readdir } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import type { ToolDescriptor } from './tool-protocol'
import { readTextPreserveEol, shouldIgnoreEntry } from './workspace-jail'

const execFileAsync = promisify(execFile)

export interface SkillDescriptor {
  name: string
  description: string
  relativePath: string
  sourceDir: string
  skillFilePath: string
  source: 'workspace' | 'builtin'
}

export interface GitSummaryMetadata {
  isRepository: boolean
  branchName?: string
  recentCommits?: Array<{ hash: string; date: string; subject: string }>
}

export interface BuildInitPromptOptions {
  rootDir: string | null
  tools: ToolDescriptor[]
  skills?: SkillDescriptor[]
  maxRuleChars?: number
  maxTreeEntries?: number
  editMode?: 'stage' | 'auto-apply-checkpoint'
}

async function readOptionalRuleFile(
  rootDir: string,
  relPath: string,
  maxChars: number
): Promise<string | null> {
  try {
    const res = await readTextPreserveEol(rootDir, relPath)
    if (res.sensitive) return null
    const content = res.content.trim()
    if (!content) return null
    return content.length > maxChars
      ? content.slice(0, maxChars) + '\n... [truncated]' 
      : content
  } catch {
    return null
  }
}

async function getGitMetadata(rootDir: string): Promise<GitSummaryMetadata> {
  try {
    const { stdout: branchOut } = await execFileAsync(
      'git',
      ['rev-parse', '--abbrev-ref', 'HEAD'],
      { cwd: rootDir, timeout: 3000 }
    )
    const branchName = branchOut.trim()
    const { stdout: logOut } = await execFileAsync(
      'git',
      ['log', '-n', '5', '--pretty=format:%h|%cs|%s'],
      { cwd: rootDir, timeout: 3000 }
    )
    const recentCommits = logOut
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((line) => {
        const [hash, date, ...rest] = line.split('|')
        return { hash: hash ?? '', date: date ?? '', subject: rest.join('|') }
      })
    return { isRepository: true, branchName, recentCommits }
  } catch {
    return { isRepository: false }
  }
}

async function buildDepth2Tree(rootDir: string, maxEntries: number): Promise<string[]> {
  const lines: string[] = [`${path.basename(rootDir)}/`]
  let count = 0

  const listDir = async (dirAbs: string, indent: string, depth: number): Promise<void> => {
    if (depth > 2 || count >= maxEntries) return
    let entries
    try {
      entries = await readdir(dirAbs, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1
      return a.name.localeCompare(b.name)
    })
    for (const entry of entries) {
      if (count >= maxEntries) return
      if (entry.isDirectory()) {
        const skipExpand = shouldIgnoreEntry(entry.name, 'dir')
        lines.push(`${indent}${entry.name}/`)
        count += 1
        if (!skipExpand && depth < 2) {
          await listDir(path.join(dirAbs, entry.name), indent + '  ', depth + 1)
        }
      } else if (entry.isFile() && !shouldIgnoreEntry(entry.name, 'file')) {
        lines.push(`${indent}${entry.name}`)
        count += 1
      }
    }
  }

  await listDir(rootDir, '  ', 1)
  return lines
}

export async function buildInitPrompt(opts: BuildInitPromptOptions): Promise<string> {
  const maxRuleChars = opts.maxRuleChars ?? 6000
  const maxTreeEntries = opts.maxTreeEntries ?? 80
  const editNote =
    opts.editMode === 'auto-apply-checkpoint'
      ? 'write_file/edit_file auto-create an atomic binary checkpoint before applying edits.'
      : 'write_file/edit_file route through the Staging Diff Queue for user review before touching disk.'

  const sections: string[] = [
    [
      '# ElixirForge Tool Protocol',
      '',
      'You are connected to the user\'s local ElixirForge workspace via a structured JSON tool bridge.',
      'When calling a tool, output **one JSON object per fenced `json` code block** (never a JSON array). Leave one blank line before and after each block.',
      '',
      '```json',
      '{',
      '  "mcp_action": "call",',
      '  "name": "tool_name",',
      '  "purpose": "short reason",',
      '  "arguments": { "key": "value" }',
      '}',
      '```',
      '',
      'Rules:',
      '1. Top-level fields may only be `mcp_action` ("call"), `name`, `purpose`, and `arguments`.',
      '2. Send multiple blocks in one reply only when independent; wait for results if a later call depends on an earlier output.',
      '3. Results are returned in exact call order with `"mcp_action": "result"` and `"status": "success" | "error"`.',
      '4. Prefer dedicated file tools (`search_files`, `search_code`, `read_file`, `edit_file`, `write_file`) over shell `grep`/`cat`/`sed`/`find`.',
      '5. Always use POSIX workspace-relative paths with `/`. Absolute paths, `~`, `..`, and backslashes are rejected.',
      `6. Edit safety: ${editNote}`,
      '7. Do not mix questions with tool calls in the same reply.'
    ].join('\n')
  ]

  if (opts.rootDir) {
    const ruleParts: string[] = []
    const userRules = await readOptionalRuleFile(opts.rootDir, 'USER_RULES.md', maxRuleChars)
    if (userRules) ruleParts.push(`## USER_RULES.md\n${userRules}`)

    const agentsRules = await readOptionalRuleFile(opts.rootDir, 'AGENTS.md', maxRuleChars)
    if (agentsRules) {
      ruleParts.push(`## AGENTS.md\n${agentsRules}`)
    } else {
      const claudeRules = await readOptionalRuleFile(opts.rootDir, 'CLAUDE.md', maxRuleChars)
      if (claudeRules) ruleParts.push(`## CLAUDE.md\n${claudeRules}`)
    }
    if (ruleParts.length > 0) {
      sections.push(`# Project Rules\n\n${ruleParts.join('\n\n')}`)
    }

    const [gitMeta, treeLines] = await Promise.all([
      getGitMetadata(opts.rootDir),
      buildDepth2Tree(opts.rootDir, maxTreeEntries)
    ])
    const meta = {
      projectName: path.basename(opts.rootDir),
      git: gitMeta,
      structure: {
        depth: 2,
        entries: treeLines
      }
    }
    sections.push(`# Project Context (Metadata Only)\n\`\`\`json\n${JSON.stringify(meta, null, 2)}\n\`\`\``)
  }

  sections.push(`# Available Tools\n\`\`\`json\n${JSON.stringify(opts.tools, null, 2)}\n\`\`\``)

  if (opts.skills && opts.skills.length > 0) {
    sections.push(`# Available Skills\n\`\`\`json\n${JSON.stringify(opts.skills, null, 2)}\n\`\`\``)
  }

  return sections.join('\n\n')
}
