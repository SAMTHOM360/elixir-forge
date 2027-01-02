import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { lstat, mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, describe, it } from 'node:test'
import { promisify } from 'node:util'
import {
  BrainError,
  ElixirBrain,
  ElixirBrainMcpServer,
  runCli,
  runDeterministicGate,
  type JsonRpcResponse
} from '../src/index.js'
import {
  quoteWindowsCmdArg,
  resolveGateInvocation
} from '../src/swarm/deterministic-gate.js'

const execFileAsync = promisify(execFile)
const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true })
  }
})

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', args, { cwd, encoding: 'utf8' })
  return stdout.trim()
}

async function createTempGitProject(namePrefix: string): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), namePrefix))
  tempDirs.push(root)

  await mkdir(path.join(root, 'src'), { recursive: true })
  await mkdir(path.join(root, 'node_modules', 'tiny-dep'), { recursive: true })
  await writeFile(
    path.join(root, '.gitignore'),
    'node_modules/\n.env\n.elixir-brain/\n',
    'utf8'
  )
  await writeFile(
    path.join(root, 'package.json'),
    JSON.stringify({ name: 'tmp-swarm-proj', type: 'module' }, null, 2) + '\n',
    'utf8'
  )
  await writeFile(
    path.join(root, 'src', 'a.ts'),
    'export function calcA(n: number): number { return n + 1 }\n',
    'utf8'
  )
  await writeFile(
    path.join(root, 'src', 'b.ts'),
    'export function calcB(n: number): number { return n * 3 }\n',
    'utf8'
  )
  await writeFile(
    path.join(root, 'src', 'contracts.ts'),
    'export interface ResultShape { value: number }\n',
    'utf8'
  )

  await git(root, ['init'])
  await git(root, ['config', 'user.name', 'Swarm Tester'])
  await git(root, ['config', 'user.email', 'swarm@local'])
  await git(root, ['add', '-A'])
  await git(root, ['commit', '-m', 'initial commit'])

  // Untracked secrets, lockfile, and dependency directory in base workspace.
  await writeFile(path.join(root, '.env'), 'SECRET_KEY=top-secret-do-not-commit\n', 'utf8')
  await writeFile(path.join(root, 'package-lock.json'), '{"lockfileVersion":3}\n', 'utf8')
  await writeFile(
    path.join(root, 'node_modules', 'tiny-dep', 'index.js'),
    'export const depVal = 7\n',
    'utf8'
  )

  return root
}

describe('Universe B Worktree Swarm, 0-LLM Gate, Critic/Arbiter & Merge Integration', () => {
  it('enforces worktree isolation, provisioning policy, ownedFiles[], 0-LLM gate bounce, Critic/Arbiter review, and clean merge + SHA-256/DAG update', async () => {
    const root = await createTempGitProject('eb-swarm-e2e-')

    const brain = new ElixirBrain({ workspaceRoot: root })
    const events: string[] = []
    brain.on('worktreeCreated', (e) => events.push(`wt-created:${e.taskId}`))
    brain.on('deterministicGateCompleted', (e) =>
      events.push(`gate:${e.taskId}:${e.passed}`)
    )
    brain.on('reviewCompleted', (e) =>
      events.push(`review:${e.taskId}:${e.outcome}:llm=${e.llmCallsMade}`)
    )
    brain.on('worktreeMerged', (e) => events.push(`merged:${e.taskId}`))
    brain.on('worktreeCleaned', (e) => events.push(`cleaned:${e.taskId}`))

    await brain.open()

    // Seed initial freshness hashes for src/a.ts and src/b.ts.
    await brain.markFileRead('src/a.ts', { includeSymbolHash: true })
    await brain.markFileRead('src/b.ts', { includeSymbolHash: true })

    // Create parallel tasks + a downstream dependent task.
    await brain.createTask({
      id: 'task-a',
      title: 'Update module A',
      ownedFiles: ['src/a.ts'],
      contractRefs: ['src/contracts.ts']
    })
    await brain.createTask({
      id: 'task-b',
      title: 'Update module B',
      ownedFiles: ['src/b.ts'],
      contractRefs: ['src/contracts.ts']
    })
    await brain.createTask({
      id: 'task-integrate',
      title: 'Integrate A and B',
      deps: ['task-a', 'task-b'],
      ownedFiles: ['src/contracts.ts']
    })

    // 1. Triage approves parallel worktrees for task-a and task-b.
    const triage = await brain.evaluateSwarmTriage()
    assert.equal(triage.approved, true)
    assert.deepEqual(triage.selectedTaskIds, ['task-a', 'task-b'])
    assert.equal(brain.getTask('task-integrate')?.status, 'pending')

    // 2. Create isolated worktrees and claim both tasks.
    const wtA = await brain.createWorktree({
      taskId: 'task-a',
      claimTask: true,
      worker: 'worker-gemini'
    })
    const wtB = await brain.createWorktree({
      taskId: 'task-b',
      claimTask: true,
      worker: 'worker-claude'
    })

    assert.equal(brain.getTask('task-a')?.status, 'in_progress')
    assert.equal(brain.getTask('task-b')?.status, 'in_progress')

    // Verify provisioning: .env & package-lock.json copied, node_modules symlinked/junctioned.
    const envInA = await readFile(path.join(wtA.worktreePath, '.env'), 'utf8')
    assert.ok(envInA.includes('SECRET_KEY=top-secret-do-not-commit'))
    const lockInA = await readFile(path.join(wtA.worktreePath, 'package-lock.json'), 'utf8')
    assert.ok(lockInA.includes('lockfileVersion'))
    const nmStatA = await lstat(path.join(wtA.worktreePath, 'node_modules'))
    assert.equal(nmStatA.isSymbolicLink(), true)

    const liveList = await brain.listWorktrees()
    assert.equal(liveList.filter((w) => w.taskId).length, 2)

    // 3. Ownership enforcement blocks out-of-scope edits before merge or LLM wake.
    await writeFile(
      path.join(wtA.worktreePath, 'src', 'b.ts'),
      'export function calcB(n: number): number { return -1 }\n',
      'utf8'
    )
    const ownershipFail = await brain.checkWorktreeOwnership('task-a')
    assert.equal(ownershipFail.ownershipCompliant, false)
    assert.deepEqual(ownershipFail.ownershipViolations, ['src/b.ts'])

    await assert.rejects(
      () => brain.mergeWorktree('task-a'),
      (err: unknown) => err instanceof BrainError && err.code === 'CONFLICT'
    )

    let criticCalls = 0
    let arbiterCalls = 0
    const ownershipBounce = await brain.runCriticArbiterReview({
      taskId: 'task-a',
      steps: [{ name: 'smoke', command: process.execPath, args: ['-e', 'process.exit(0)'] }],
      critic: async () => {
        criticCalls += 1
        return { decision: 'approve', summary: 'should not be reached' }
      },
      arbiter: async () => {
        arbiterCalls += 1
        return { ruling: 'approve', summary: 'should not be reached' }
      }
    })
    assert.equal(ownershipBounce.outcome, 'gate_failed')
    assert.equal(ownershipBounce.llmCallsMade, 0)
    assert.equal(criticCalls, 0)
    assert.equal(arbiterCalls, 0)
    assert.equal(brain.getTask('task-a')?.status, 'gate_failed')

    // Restore out-of-scope src/b.ts in wtA, then write a real failing check in src/a.ts.
    await git(wtA.worktreePath, ['checkout', '--', 'src/b.ts'])
    await brain.claimTask('task-a', { worker: 'worker-gemini' })
    await writeFile(
      path.join(wtA.worktreePath, 'src', 'a.ts'),
      'export function calcA(n: number): number { return n + 100 }\n',
      'utf8'
    )

    // Base workspace & wtB remain completely isolated from wtA's edit.
    const rootAContent = await readFile(path.join(root, 'src', 'a.ts'), 'utf8')
    assert.ok(rootAContent.includes('return n + 1'))
    const wtBAContent = await readFile(path.join(wtB.worktreePath, 'src', 'a.ts'), 'utf8')
    assert.ok(wtBAContent.includes('return n + 1'))

    // 4. Deterministic command failure gate bounces with 0 LLM calls!
    const failingCheckScript =
      'import { readFileSync } from "node:fs"; const s = readFileSync("src/a.ts","utf8"); if (!s.includes("return n + 2")) { console.error("Expected return n + 2"); process.exit(1) }'
    const gateBounce = await brain.runCriticArbiterReview({
      taskId: 'task-a',
      steps: [{ name: 'unit-check', command: process.execPath, args: ['--input-type=module', '-e', failingCheckScript] }],
      critic: async () => {
        criticCalls += 1
        return { decision: 'approve', summary: 'unreachable' }
      }
    })
    assert.equal(gateBounce.outcome, 'gate_failed')
    assert.equal(gateBounce.llmCallsMade, 0)
    assert.equal(criticCalls, 0)
    assert.equal(brain.getTask('task-a')?.status, 'gate_failed')
    assert.ok(brain.getTask('task-a')?.handoverSummary?.includes('Expected return n + 2'))

    // 5. Fix task-a in worktree, pass deterministic gate, then exercise Critic -> Arbiter bounce -> revision -> approval!
    await brain.claimTask('task-a', { worker: 'worker-gemini' })
    await writeFile(
      path.join(wtA.worktreePath, 'src', 'a.ts'),
      'export function calcA(n: number): number { return n + 2 }\n',
      'utf8'
    )

    const reviewLoopRes = await brain.runCriticArbiterReview({
      taskId: 'task-a',
      steps: [
        {
          name: 'unit-check',
          command: process.execPath,
          args: ['--input-type=module', '-e', failingCheckScript]
        }
      ],
      frozenContractFiles: ['src/contracts.ts'],
      targetPacketTokens: 2500,
      maxRounds: 2,
      critic: async (packet, round) => {
        criticCalls += 1
        assert.ok(packet.estimatedTokens <= 2500)
        assert.ok(packet.markdown.includes('## Compact Git Diff'))
        assert.ok(packet.markdown.includes('+export function calcA(n: number): number { return n + 2 }'))
        assert.equal(packet.gatePassed, true)
        if (round === 1) {
          return {
            decision: 'request_changes',
            reviewerId: 'critic-claude',
            summary: 'Add concise JSDoc comment to exported calcA',
            findings: [
              {
                severity: 'warning',
                title: 'Missing doc comment',
                detail: 'Document calcA parameter behavior',
                fileRef: 'src/a.ts'
              }
            ]
          }
        }
        return {
          decision: 'approve',
          reviewerId: 'critic-claude',
          summary: 'Clean minimal diff, gate passing'
        }
      },
      arbiter: async ({ round }) => {
        arbiterCalls += 1
        assert.equal(round, 1)
        return {
          ruling: 'bounce',
          arbiterId: 'arbiter-gemini',
          summary: 'Bounce for requested JSDoc addition',
          requiredFixes: ['Add doc comment to calcA']
        }
      },
      onRevisionRequested: async () => {
        await writeFile(
          path.join(wtA.worktreePath, 'src', 'a.ts'),
          '/** Adds two. */\nexport function calcA(n: number): number { return n + 2 }\n',
          'utf8'
        )
        return true
      }
    })

    assert.equal(reviewLoopRes.outcome, 'approved')
    assert.equal(reviewLoopRes.approved, true)
    assert.equal(reviewLoopRes.rounds, 2)
    assert.equal(criticCalls, 2)
    assert.equal(arbiterCalls, 1)
    assert.equal(reviewLoopRes.llmCallsMade, 3)
    assert.equal(brain.getTask('task-a')?.status, 'review')

    // 6. Edit task-b in its isolated worktree and pass deterministic gate.
    await writeFile(
      path.join(wtB.worktreePath, 'src', 'b.ts'),
      'export function calcB(n: number): number { return n * 10 }\n',
      'utf8'
    )
    const gateB = await brain.runDeterministicGate({
      taskId: 'task-b',
      steps: [{ name: 'pass', command: process.execPath, args: ['-e', 'process.exit(0)'] }]
    })
    assert.equal(gateB.passed, true)

    // 7. Merge both worktrees cleanly into main, verify SHA-256 freshness, DAG unblocking, and safe symlink cleanup.
    const mergeA = await brain.mergeWorktree('task-a')
    const mergeB = await brain.mergeWorktree('task-b')

    assert.deepEqual(mergeA.mergedFiles, ['src/a.ts'])
    assert.equal(mergeA.cleanedUp, true)
    assert.deepEqual(mergeB.mergedFiles, ['src/b.ts'])
    assert.equal(mergeB.cleanedUp, true)

    // Verify merged file contents on base workspace & git history does NOT contain provisioned .env/lockfile!
    const mergedAFile = await readFile(path.join(root, 'src', 'a.ts'), 'utf8')
    const mergedBFile = await readFile(path.join(root, 'src', 'b.ts'), 'utf8')
    assert.ok(mergedAFile.includes('return n + 2'))
    assert.ok(mergedBFile.includes('return n * 10'))
    const trackedAfterMerge = await git(root, ['ls-files'])
    assert.ok(!trackedAfterMerge.includes('.env'))
    assert.ok(!trackedAfterMerge.includes('package-lock.json'))

    // Base workspace node_modules was NEVER deleted when unlinking worktree symlinks!
    const depStillIntact = await readFile(
      path.join(root, 'node_modules', 'tiny-dep', 'index.js'),
      'utf8'
    )
    assert.ok(depStillIntact.includes('depVal = 7'))

    // Freshness index updated to 'fresh' with 'merge' editor and updated symbolSha256.
    const freshA = await brain.checkFileFreshness('src/a.ts')
    const freshB = await brain.checkFileFreshness('src/b.ts')
    assert.equal(freshA.status, 'fresh')
    assert.equal(freshA.lastEditor, 'merge')
    assert.ok(freshA.symbolSha256)
    assert.equal(freshB.status, 'fresh')
    assert.equal(freshB.lastEditor, 'merge')

    // Task DAG: task-a & task-b are 'done' and downstream task-integrate automatically became 'ready'!
    assert.equal(brain.getTask('task-a')?.status, 'done')
    assert.equal(brain.getTask('task-b')?.status, 'done')
    assert.equal(brain.getTask('task-integrate')?.status, 'ready')

    const summary = await brain.getSummary()
    assert.equal(summary.activeWorktreeCount, 0)
    assert.equal(summary.readyTaskCount, 1)
    assert.ok(summary.unresolvedBlackboardCount >= 1)

    // Verify expected lifecycle events fired.
    assert.ok(events.includes('wt-created:task-a'))
    assert.ok(events.includes('review:task-a:gate_failed:llm=0'))
    assert.ok(events.includes('review:task-a:approved:llm=3'))
    assert.ok(events.includes('merged:task-a'))
    assert.ok(events.includes('cleaned:task-a'))

    brain.close()

    // Reopen fresh instance and verify persisted swarm blackboard, worktree history, freshness, and DAG survived.
    const brain2 = new ElixirBrain({ workspaceRoot: root })
    await brain2.open()
    assert.equal(brain2.getTask('task-integrate')?.status, 'ready')
    assert.equal(brain2.getWorktreeRecord('task-a')?.mergeCommitSha, mergeA.mergeCommitSha)
    assert.ok(brain2.queryBlackboard({ taskId: 'task-a' }).length >= 3)
    brain2.close()
  })

  it('caps large diffs inside ~2K-4K review packet budget and exposes Part D tools via MCP & CLI', async () => {
    const root = await createTempGitProject('eb-swarm-mcp-')

    const brain = new ElixirBrain({ workspaceRoot: root })
    await brain.open()
    await brain.createTask({
      id: 'big-diff',
      title: 'Large change bounded for review',
      ownedFiles: ['src/a.ts']
    })
    await brain.createTask({
      id: 'other-disjoint',
      title: 'Disjoint second task',
      ownedFiles: ['src/b.ts']
    })
    brain.close()

    const input = new PassThrough()
    const output = new PassThrough()
    const stderr = new PassThrough()
    const mcpBrain = new ElixirBrain({ workspaceRoot: root })
    const server = new ElixirBrainMcpServer({ brain: mcpBrain, input, output, stderr })
    const serverRun = server.start()

    const sendReq = async (req: Record<string, unknown>): Promise<JsonRpcResponse> => {
      const done = new Promise<JsonRpcResponse>((resolve) => {
        let buf = ''
        const onData = (chunk: Buffer | string) => {
          buf += typeof chunk === 'string' ? chunk : chunk.toString('utf8')
          const idx = buf.indexOf('\n')
          if (idx !== -1) {
            output.off('data', onData)
            resolve(JSON.parse(buf.slice(0, idx)) as JsonRpcResponse)
          }
        }
        output.on('data', onData)
      })
      input.write(`${JSON.stringify(req)}\n`)
      return done
    }

    await sendReq({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
    const triageResp = await sendReq({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'brain_swarm_triage', arguments: {} }
    })
    const triageResult = (
      triageResp as { result: { structuredContent: { decision: { approved: boolean; selectedTaskIds: string[] } } } }
    ).result
    assert.equal(triageResult.structuredContent.decision.approved, true)

    const wtResp = await sendReq({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'brain_worktree_create', arguments: { taskId: 'big-diff', claimTask: true } }
    })
    const wtPath = (
      wtResp as { result: { structuredContent: { worktree: { worktreePath: string } } } }
    ).result.structuredContent.worktree.worktreePath

    // Write a large >20KB diff (>5000 tokens raw) to verify compact packet capping (~2K-4K tokens).
    const bigLines = Array.from({ length: 450 }, (_, idx) => `export const item_${idx} = ${idx}`).join('\n')
    await writeFile(path.join(wtPath, 'src', 'a.ts'), `${bigLines}\n`, 'utf8')

    const pktResp = await sendReq({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'brain_review_packet',
        arguments: {
          taskId: 'big-diff',
          verifyCmd: `"${process.execPath}" -e "process.exit(0)"`,
          targetTokens: 2800
        }
      }
    })
    const pktResult = (
      pktResp as {
        result: {
          structuredContent: {
            gateFailed: boolean
            packet: { estimatedTokens: number; truncated: boolean }
          }
        }
      }
    ).result
    assert.equal(pktResult.structuredContent.gateFailed, false)
    assert.ok(pktResult.structuredContent.packet.estimatedTokens <= 2800)
    assert.equal(pktResult.structuredContent.packet.truncated, true)

    const bbPost = await sendReq({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'brain_blackboard_post',
        arguments: {
          taskId: 'big-diff',
          author: 'critic',
          kind: 'finding',
          severity: 'info',
          title: 'Packet checked',
          body: 'Budget verified'
        }
      }
    })
    const entryId = (
      bbPost as { result: { structuredContent: { entry: { id: string } } } }
    ).result.structuredContent.entry.id

    await sendReq({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: {
        name: 'brain_blackboard_resolve',
        arguments: { entryId, resolvedBy: 'worker-a', resolutionNote: 'Addressed' }
      }
    })

    const mergeResp = await sendReq({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'brain_worktree_merge', arguments: { taskId: 'big-diff' } }
    })
    assert.equal(
      (mergeResp as { result: { structuredContent: { merge: { cleanedUp: boolean } } } }).result
        .structuredContent.merge.cleanedUp,
      true
    )

    input.end()
    await serverRun
    await server.stop()

    // Also verify CLI commands (`worktree list --json`, `blackboard --json`, `triage --json`).
    const runCapturedCli = async (args: string[]) => {
      const stdout = new PassThrough()
      const stderrCap = new PassThrough()
      let out = ''
      stdout.on('data', (c: Buffer | string) => {
        out += typeof c === 'string' ? c : c.toString('utf8')
      })
      const code = await runCli(args, {
        stdin: new PassThrough(),
        stdout,
        stderr: stderrCap,
        cwd: root,
        env: {}
      })
      return { code, out }
    }

    const wtCli = await runCapturedCli(['worktree', 'list', '--json', '-w', root])
    assert.equal(wtCli.code, 0)
    assert.equal((JSON.parse(wtCli.out) as { worktrees: unknown[] }).worktrees.length, 1)

    const bbCli = await runCapturedCli(['blackboard', '--json', '-w', root])
    assert.equal(bbCli.code, 0)
    assert.ok((JSON.parse(bbCli.out) as { count: number }).count >= 1)

    const triageCli = await runCapturedCli(['triage', '--json', '-w', root])
    assert.equal(triageCli.code, 0)
    assert.equal((JSON.parse(triageCli.out) as { approved: boolean }).approved, false)
  })

  it('catches provisioned .env tampering and aborts conflicting merges cleanly without leaving half-merged state', async () => {
    const root = await createTempGitProject('eb-swarm-conflict-')

    const brain = new ElixirBrain({ workspaceRoot: root })
    await brain.open()
    await brain.createTask({
      id: 'conflict-task',
      title: 'Edit src/a.ts concurrently with main',
      ownedFiles: ['src/a.ts']
    })

    const wt = await brain.createWorktree({
      taskId: 'conflict-task',
      claimTask: true,
      worker: 'worker-1'
    })

    // 1. Modifying provisioned .env when .env is NOT in ownedFiles[] triggers ownership violation!
    await writeFile(path.join(wt.worktreePath, '.env'), 'SECRET_KEY=tampered\n', 'utf8')
    const tamperReport = await brain.checkWorktreeOwnership('conflict-task')
    assert.equal(tamperReport.ownershipCompliant, false)
    assert.deepEqual(tamperReport.ownershipViolations, ['.env'])

    // Restore .env back to original content so it matches provisioned hash again.
    await writeFile(
      path.join(wt.worktreePath, '.env'),
      'SECRET_KEY=top-secret-do-not-commit\n',
      'utf8'
    )
    const cleanReport = await brain.checkWorktreeOwnership('conflict-task')
    assert.equal(cleanReport.ownershipCompliant, true)

    // 2. Make conflicting committed changes on both worktree branch and base branch.
    await writeFile(
      path.join(wt.worktreePath, 'src', 'a.ts'),
      'export function calcA(n: number): number { return n + 42 }\n',
      'utf8'
    )
    await git(wt.worktreePath, ['add', 'src/a.ts'])
    await git(wt.worktreePath, ['commit', '-m', 'worktree edit'])

    await writeFile(
      path.join(root, 'src', 'a.ts'),
      'export function calcA(n: number): number { return n + 999 }\n',
      'utf8'
    )
    await git(root, ['add', 'src/a.ts'])
    await git(root, ['commit', '-m', 'main conflicting edit'])

    await assert.rejects(
      () => brain.mergeWorktree('conflict-task'),
      (err: unknown) => err instanceof BrainError && err.code === 'CONFLICT'
    )

    // Verify git merge --abort left tracked workspace clean and cleared MERGE_HEAD.
    const trackedDiffAfterAbort = await git(root, ['diff', '--name-only', 'HEAD'])
    assert.equal(trackedDiffAfterAbort, '')
    await assert.rejects(() => git(root, ['rev-parse', '--verify', 'MERGE_HEAD']))

    // Squash merge conflict must also roll back cleanly via git reset --merge.
    await assert.rejects(
      () => brain.mergeWorktree('conflict-task', { strategy: 'squash' }),
      (err: unknown) => err instanceof BrainError && err.code === 'CONFLICT'
    )
    const trackedDiffAfterSquash = await git(root, ['diff', '--name-only', 'HEAD'])
    assert.equal(trackedDiffAfterSquash, '')
    const unmergedAfterSquash = await git(root, ['ls-files', '--unmerged'])
    assert.equal(unmergedAfterSquash, '')

    await brain.cleanupWorktree('conflict-task')
    assert.equal(brain.getWorktreeRecord('conflict-task')?.status, 'cleaned')
    brain.close()
  })

  it('quotes Windows .cmd shim args safely and blocks symlink escapes in gate cwdRel', async () => {
    const winInv = resolveGateInvocation(
      'npm',
      ['test', '--', 'my file.ts', 'a&b'],
      false,
      'win32'
    )
    assert.equal(winInv.cmd, 'cmd.exe')
    assert.equal(winInv.shell, false)
    assert.equal(winInv.windowsVerbatimArguments, true)
    assert.deepEqual(winInv.args, ['/d', '/s', '/c', '"npm.cmd test -- "my file.ts" "a&b""'])

    assert.throws(
      () => quoteWindowsCmdArg('bad\narg'),
      (err: unknown) => err instanceof BrainError && err.code === 'VALIDATION_ERROR'
    )
    assert.throws(
      () => quoteWindowsCmdArg('bad\0arg'),
      (err: unknown) => err instanceof BrainError && err.code === 'VALIDATION_ERROR'
    )

    const base = await mkdtemp(path.join(os.tmpdir(), 'eb-gate-jail-'))
    const outside = await mkdtemp(path.join(os.tmpdir(), 'eb-gate-out-'))
    tempDirs.push(base, outside)
    await symlink(outside, path.join(base, 'escape-link'))

    await assert.rejects(
      () =>
        runDeterministicGate({
          worktreePath: base,
          steps: [{ name: 'echo', command: 'node', args: ['-e', 'process.exit(0)'], cwdRel: 'escape-link' }]
        }),
      (err: unknown) => err instanceof BrainError && err.code === 'JAIL_VIOLATION'
    )
  })
})
