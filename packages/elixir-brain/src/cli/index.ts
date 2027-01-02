#!/usr/bin/env node
import { realpathSync } from 'node:fs'
import path from 'node:path'
import type { Readable, Writable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { ElixirBrain } from '../brain.js'
import { runStdioMcpServer } from '../mcp/server.js'
import { BrainError } from '../types/contracts.js'

const CLI_VERSION = '0.1.0'

export interface CliIo {
  stdin: Readable
  stdout: Writable
  stderr: Writable
  cwd: string
  env: NodeJS.ProcessEnv
}

function defaultIo(): CliIo {
  return {
    stdin: process.stdin,
    stdout: process.stdout,
    stderr: process.stderr,
    cwd: process.cwd(),
    env: process.env
  }
}

function writeLine(stream: Writable, text: string): void {
  stream.write(`${text}\n`, 'utf8')
}

function formatHelp(): string {
  return [
    'elixir-brain — Pure-TS + WASM cognitive & orchestration core',
    '',
    'Usage:',
    '  elixir-brain <command> [options]',
    '',
    'Commands:',
    '  init                  Initialize .elixir-brain/ store in workspace',
    '  status                Show ledger, freshness, and task DAG summary',
    '  freshness [relPath]   Check live SHA-256 disk freshness',
    '  repomap               Build reference-ranked WASM AST RepoMap',
    '  triage                Run 0-LLM complexity & coupling swarm triage guard',
    '  worktree <action>     Manage isolated git worktrees (list|create|diff|merge|cleanup)',
    '  gate <taskId>         Run 0-LLM deterministic verification gate inside worktree',
    '  blackboard [taskId]   List shared swarm blackboard findings & rulings',
    '  mcp                   Run standalone stdio JSON-RPC 2.0 MCP server',
    '',
    'Options:',
    '  -w, --workspace <dir> Workspace root directory (default: cwd or ELIXIR_BRAIN_WORKSPACE)',
    '  --brain-dir <dir>     State directory (default: <workspace>/.elixir-brain)',
    '  --json                Output machine-readable JSON',
    '  --stale-only          (freshness) Show only stale/deleted files',
    '  --tokens <n>          (repomap) Target token budget (default: 2200)',
    '  --max-files <n>       (repomap) Maximum files to scan (default: 400)',
    '  --focus <a,b>         (repomap) Comma-separated focus paths',
    '  --tasks <a,b>         (triage) Comma-separated task IDs to evaluate',
    '  --cmd <command>       (gate) Verification command to execute in worktree',
    '  --unresolved          (blackboard) Show only unresolved entries',
    '  -v, --version         Print version',
    '  -h, --help            Show help'
  ].join('\n')
}

interface ParsedCliArgs {
  command?: string
  positionals: string[]
  workspaceRoot: string
  brainDir?: string
  json: boolean
  staleOnly: boolean
  unresolvedOnly: boolean
  tokens?: number
  maxFiles?: number
  focusRelPaths?: string[]
  taskIds?: string[]
  verifyCmd?: string
  help: boolean
  version: boolean
}

function parsePositiveIntFlag(raw: string, flagName: string): number {
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || parsed < 1) {
    throw new BrainError('VALIDATION_ERROR', `Flag "${flagName}" requires a positive integer, got "${raw}".`)
  }
  return Math.floor(parsed)
}

export function parseCliArgs(
  argv: string[],
  cwd: string = process.cwd(),
  env: NodeJS.ProcessEnv = process.env
): ParsedCliArgs {
  let workspaceArg = env.ELIXIR_BRAIN_WORKSPACE
  let brainDirArg = env.ELIXIR_BRAIN_DIR
  let json = false
  let staleOnly = false
  let unresolvedOnly = false
  let tokens: number | undefined
  let maxFiles: number | undefined
  let focusRelPaths: string[] | undefined
  let taskIds: string[] | undefined
  let verifyCmd: string | undefined
  let help = false
  let version = false
  const positionals: string[] = []

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!
    if (arg === '-h' || arg === '--help') {
      help = true
    } else if (arg === '-v' || arg === '--version') {
      version = true
    } else if (arg === '--json') {
      json = true
    } else if (arg === '--stale-only') {
      staleOnly = true
    } else if (arg === '--unresolved') {
      unresolvedOnly = true
    } else if (arg === '--workspace' || arg === '-w') {
      if (i + 1 >= argv.length) throw new BrainError('VALIDATION_ERROR', `Missing value for ${arg}.`)
      workspaceArg = argv[++i]
    } else if (arg.startsWith('--workspace=')) {
      workspaceArg = arg.slice('--workspace='.length)
    } else if (arg === '--brain-dir') {
      if (i + 1 >= argv.length) throw new BrainError('VALIDATION_ERROR', 'Missing value for --brain-dir.')
      brainDirArg = argv[++i]
    } else if (arg.startsWith('--brain-dir=')) {
      brainDirArg = arg.slice('--brain-dir='.length)
    } else if (arg === '--tokens') {
      if (i + 1 >= argv.length) throw new BrainError('VALIDATION_ERROR', 'Missing value for --tokens.')
      tokens = parsePositiveIntFlag(argv[++i]!, '--tokens')
    } else if (arg.startsWith('--tokens=')) {
      tokens = parsePositiveIntFlag(arg.slice('--tokens='.length), '--tokens')
    } else if (arg === '--max-files') {
      if (i + 1 >= argv.length) throw new BrainError('VALIDATION_ERROR', 'Missing value for --max-files.')
      maxFiles = parsePositiveIntFlag(argv[++i]!, '--max-files')
    } else if (arg.startsWith('--max-files=')) {
      maxFiles = parsePositiveIntFlag(arg.slice('--max-files='.length), '--max-files')
    } else if (arg === '--focus') {
      if (i + 1 >= argv.length) throw new BrainError('VALIDATION_ERROR', 'Missing value for --focus.')
      focusRelPaths = argv[++i]!
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    } else if (arg.startsWith('--focus=')) {
      focusRelPaths = arg
        .slice('--focus='.length)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    } else if (arg === '--tasks') {
      if (i + 1 >= argv.length) throw new BrainError('VALIDATION_ERROR', 'Missing value for --tasks.')
      taskIds = argv[++i]!
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    } else if (arg.startsWith('--tasks=')) {
      taskIds = arg
        .slice('--tasks='.length)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    } else if (arg === '--cmd') {
      if (i + 1 >= argv.length) throw new BrainError('VALIDATION_ERROR', 'Missing value for --cmd.')
      verifyCmd = argv[++i]
    } else if (arg.startsWith('--cmd=')) {
      verifyCmd = arg.slice('--cmd='.length)
    } else if (arg.startsWith('-')) {
      throw new BrainError('VALIDATION_ERROR', `Unknown option: "${arg}"`) 
    } else {
      positionals.push(arg)
    }
  }

  const [command, ...rest] = positionals
  return {
    ...(command ? { command } : {}),
    positionals: rest,
    workspaceRoot: path.resolve(cwd, workspaceArg ?? '.'),
    ...(brainDirArg ? { brainDir: path.resolve(cwd, brainDirArg) } : {}),
    json,
    staleOnly,
    unresolvedOnly,
    ...(tokens !== undefined ? { tokens } : {}),
    ...(maxFiles !== undefined ? { maxFiles } : {}),
    ...(focusRelPaths && focusRelPaths.length > 0 ? { focusRelPaths } : {}),
    ...(taskIds && taskIds.length > 0 ? { taskIds } : {}),
    ...(verifyCmd ? { verifyCmd } : {}),
    help,
    version
  }
}

export async function runCli(argv: string[], partialIo?: Partial<CliIo>): Promise<number> {
  const io: CliIo = { ...defaultIo(), ...partialIo }

  let parsed: ParsedCliArgs
  try {
    parsed = parseCliArgs(argv, io.cwd, io.env)
  } catch (err) {
    writeLine(io.stderr, err instanceof Error ? err.message : String(err))
    return 1
  }

  if (parsed.version) {
    writeLine(io.stdout, CLI_VERSION)
    return 0
  }

  if (parsed.help || !parsed.command) {
    writeLine(io.stdout, formatHelp())
    return parsed.command || parsed.help ? 0 : 1
  }

  if (parsed.command === 'mcp') {
    // Zero stdout diagnostics before/during MCP JSON-RPC stdio transport.
    try {
      await runStdioMcpServer({
        workspaceRoot: parsed.workspaceRoot,
        ...(parsed.brainDir ? { brainDir: parsed.brainDir } : {}),
        input: io.stdin,
        output: io.stdout,
        stderr: io.stderr
      })
      return 0
    } catch (err) {
      writeLine(io.stderr, err instanceof Error ? err.message : String(err))
      return 1
    }
  }

  const brain = new ElixirBrain({
    workspaceRoot: parsed.workspaceRoot,
    ...(parsed.brainDir ? { brainDir: parsed.brainDir } : {})
  })

  try {
    const summary = await brain.open()

    switch (parsed.command) {
      case 'init': {
        if (parsed.json) {
          writeLine(io.stdout, JSON.stringify({ initialized: true, brainDir: brain.brainDir, summary }, null, 2))
        } else {
          writeLine(io.stdout, `Initialized ElixirBrain at ${brain.brainDir}`)
          writeLine(
            io.stdout,
            `workspace=${summary.workspaceRoot} seq=${summary.latestSeq} events=${summary.eventCount} facts=${summary.activeFactCount}/${summary.totalFactCount} tracked=${summary.trackedFileCount} tasks=${summary.taskCount}`
          )
        }
        return 0
      }

      case 'status': {
        if (parsed.json) {
          writeLine(io.stdout, JSON.stringify(summary, null, 2))
        } else {
          writeLine(io.stdout, `Workspace: ${summary.workspaceRoot}`)
          writeLine(io.stdout, `Brain Dir: ${brain.brainDir}`)
          writeLine(io.stdout, `Latest Seq: ${summary.latestSeq} (events=${summary.eventCount})`)
          writeLine(
            io.stdout,
            `Facts: active=${summary.activeFactCount} total=${summary.totalFactCount}`
          )
          writeLine(
            io.stdout,
            `Freshness: tracked=${summary.trackedFileCount} stale=${summary.staleFileCount} deleted=${summary.deletedFileCount}`
          )
          writeLine(
            io.stdout,
            `Tasks: total=${summary.taskCount} ready=${summary.readyTaskCount}`
          )
          writeLine(
            io.stdout,
            `Swarm: activeWorktrees=${summary.activeWorktreeCount} unresolvedBlackboard=${summary.unresolvedBlackboardCount}`
          )
          if (summary.corruptLogLines > 0) {
            writeLine(io.stdout, `Corrupt Log Lines Skipped: ${summary.corruptLogLines}`)
          }
        }
        return 0
      }

      case 'freshness': {
        const targetRel = parsed.positionals[0]
        if (targetRel) {
          const check = await brain.checkFileFreshness(targetRel)
          if (parsed.json) {
            writeLine(io.stdout, JSON.stringify(check, null, 2))
          } else {
            writeLine(
              io.stdout,
              `${check.relPath}: ${check.status} (disk=${check.diskSha256?.slice(0, 12) ?? 'missing'}, indexed=${check.indexedSha256?.slice(0, 12) ?? 'none'})`
            )
          }
          return 0
        }

        const results = parsed.staleOnly
          ? await brain.getStaleAlerts()
          : await brain.checkAllFreshness()
        if (parsed.json) {
          writeLine(io.stdout, JSON.stringify({ count: results.length, results }, null, 2))
        } else if (results.length === 0) {
          writeLine(io.stdout, parsed.staleOnly ? 'No stale or deleted files.' : 'No tracked files.')
        } else {
          for (const r of results) {
            writeLine(io.stdout, `[${r.status.toUpperCase()}] ${r.relPath}`)
          }
        }
        return 0
      }

      case 'repomap': {
        const res = await brain.buildRepoMap({
          ...(parsed.tokens !== undefined ? { targetTokens: parsed.tokens } : {}),
          ...(parsed.maxFiles !== undefined ? { maxFiles: parsed.maxFiles } : {}),
          ...(parsed.focusRelPaths ? { focusRelPaths: parsed.focusRelPaths } : {})
        })
        if (parsed.json) {
          writeLine(
            io.stdout,
            JSON.stringify(
              {
                estimatedTokens: res.estimatedTokens,
                targetTokens: res.targetTokens,
                filesIndexed: res.filesIndexed,
                filesSkipped: res.filesSkipped,
                cacheHits: res.cacheHits,
                markdown: res.markdown
              },
              null,
              2
            )
          )
        } else {
          io.stdout.write(res.markdown, 'utf8')
        }
        return 0
      }

      case 'triage': {
        const decision = await brain.evaluateSwarmTriage({
          ...(parsed.taskIds ? { taskIds: parsed.taskIds } : {})
        })
        if (parsed.json) {
          writeLine(io.stdout, JSON.stringify(decision, null, 2))
        } else {
          writeLine(
            io.stdout,
            `Swarm Triage: mode=${decision.mode} approved=${decision.approved} selected=[${decision.selectedTaskIds.join(', ')}]`
          )
          for (const reason of decision.reasons) {
            writeLine(io.stdout, `- [${reason.code}] ${reason.message}`)
          }
        }
        return 0
      }

      case 'worktree': {
        const sub = parsed.positionals[0] ?? 'list'
        const taskId = parsed.positionals[1]
        if (sub === 'list') {
          const worktrees = await brain.listWorktrees()
          if (parsed.json) {
            writeLine(io.stdout, JSON.stringify({ worktrees }, null, 2))
          } else {
            for (const wt of worktrees) {
              writeLine(
                io.stdout,
                `${wt.worktreePath} branch=${wt.branch ?? 'detached'} task=${wt.taskId ?? '-'} status=${wt.status ?? '-'}`
              )
            }
          }
          return 0
        }
        if (!taskId) {
          writeLine(io.stderr, `Command "worktree ${sub}" requires a <taskId> argument.`)
          return 1
        }
        if (sub === 'create') {
          const record = await brain.createWorktree({ taskId })
          writeLine(
            io.stdout,
            parsed.json
              ? JSON.stringify(record, null, 2)
              : `Created worktree ${record.worktreePath} (branch=${record.branchName})`
          )
          return 0
        }
        if (sub === 'diff') {
          const report = await brain.checkWorktreeOwnership(taskId)
          writeLine(
            io.stdout,
            parsed.json
              ? JSON.stringify(report, null, 2)
              : `Diff ${taskId}: changed=${report.changedFiles.length} compliant=${report.ownershipCompliant}`
          )
          return report.ownershipCompliant ? 0 : 1
        }
        if (sub === 'merge') {
          const merge = await brain.mergeWorktree(taskId)
          writeLine(
            io.stdout,
            parsed.json
              ? JSON.stringify(merge, null, 2)
              : `Merged ${merge.taskId} (${merge.mergeCommitSha.slice(0, 8)}) files=${merge.mergedFiles.length}`
          )
          return 0
        }
        if (sub === 'cleanup') {
          const record = await brain.cleanupWorktree(taskId)
          writeLine(
            io.stdout,
            parsed.json
              ? JSON.stringify(record, null, 2)
              : `Cleaned worktree for ${record.taskId}`
          )
          return 0
        }
        writeLine(io.stderr, `Unknown worktree subcommand: "${sub}"`)
        return 1
      }

      case 'gate': {
        const taskId = parsed.positionals[0]
        if (!taskId) {
          writeLine(io.stderr, 'Command "gate" requires a <taskId> argument.')
          return 1
        }
        const gate = await brain.runDeterministicGate({
          taskId,
          ...(parsed.verifyCmd ? { verifyCmd: parsed.verifyCmd } : {})
        })
        writeLine(
          io.stdout,
          parsed.json ? JSON.stringify(gate, null, 2) : gate.handoverSummary
        )
        return gate.passed ? 0 : 1
      }

      case 'blackboard': {
        const taskId = parsed.positionals[0]
        const entries = brain.queryBlackboard({
          ...(taskId ? { taskId } : {}),
          ...(parsed.unresolvedOnly ? { unresolvedOnly: true } : {})
        })
        if (parsed.json) {
          writeLine(io.stdout, JSON.stringify({ count: entries.length, entries }, null, 2))
        } else if (entries.length === 0) {
          writeLine(io.stdout, 'No blackboard entries.')
        } else {
          for (const e of entries) {
            writeLine(
              io.stdout,
              `[${e.kind}|${e.severity}${e.resolved ? '|resolved' : ''}] ${e.id} (${e.taskId ?? 'global'}): ${e.title}`
            )
          }
        }
        return 0
      }

      default:
        writeLine(io.stderr, `Unknown command: "${parsed.command}". Run "elixir-brain --help" for usage.`) 
        return 1
    }
  } catch (err) {
    writeLine(io.stderr, err instanceof Error ? err.message : String(err))
    return 1
  } finally {
    brain.close()
  }
}

function isExecutedDirectly(): boolean {
  const entry = process.argv[1]
  if (!entry) return false
  try {
    return realpathSync(path.resolve(entry)) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isExecutedDirectly()) {
  runCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code
    })
    .catch((err) => {
      process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`, 'utf8')
      process.exitCode = 1
    })
}
