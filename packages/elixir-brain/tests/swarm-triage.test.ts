import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, it } from 'node:test'
import { promisify } from 'node:util'
import { ElixirBrain, evaluateSwarmTriage } from '../src/index.js'

const execFileAsync = promisify(execFile)
const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true })
  }
})

async function initGitRepo(root: string): Promise<void> {
  await execFileAsync('git', ['init'], { cwd: root })
  await execFileAsync('git', ['config', 'user.name', 'Test Bot'], { cwd: root })
  await execFileAsync('git', ['config', 'user.email', 'test@local'], { cwd: root })
  await execFileAsync('git', ['add', '-A'], { cwd: root })
  await execFileAsync('git', ['commit', '-m', 'init'], { cwd: root })
}

describe('SwarmTriage complexity & AST/DAG coupling guard (0 AI calls)', () => {
  it('rejects parallelization for single task, sequential deps, empty/overlapping ownedFiles, and dirty base', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'eb-triage-seq-'))
    tempDirs.push(root)
    await mkdir(path.join(root, 'src'), { recursive: true })
    await writeFile(path.join(root, 'src', 'a.ts'), 'export const a = 1\n', 'utf8')
    await writeFile(path.join(root, 'src', 'b.ts'), 'export const b = 2\n', 'utf8')
    await initGitRepo(root)

    const brain = new ElixirBrain({ workspaceRoot: root })
    await brain.open()

    // 1. Only 1 ready task -> rejected.
    await brain.createTask({
      id: 't1',
      title: 'Step 1',
      ownedFiles: ['src/a.ts']
    })
    const singleDecision = await brain.evaluateSwarmTriage()
    assert.equal(singleDecision.approved, false)
    assert.equal(singleDecision.mode, 'sequential')
    assert.ok(singleDecision.reasons.some((r) => r.code === 'TOO_FEW_INDEPENDENT_TASKS'))

    // 2. Second task depends on t1 (sequential chain) -> rejected.
    await brain.createTask({
      id: 't2',
      title: 'Step 2 depends on Step 1',
      deps: ['t1'],
      ownedFiles: ['src/b.ts']
    })
    const chainDecision = await brain.evaluateSwarmTriage({ taskIds: ['t1', 't2'] })
    assert.equal(chainDecision.approved, false)
    assert.equal(chainDecision.mode, 'sequential')
    assert.ok(chainDecision.reasons.some((r) => r.code === 'SEQUENTIAL_DEPENDENCY_CHAIN'))

    // 3. Unbounded ownedFiles[] and overlapping ownedFiles[] -> rejected.
    await brain.createTask({
      id: 't-unbounded',
      title: 'No owned files'
    })
    await brain.createTask({
      id: 't-overlap',
      title: 'Overlaps src/a.ts',
      ownedFiles: ['src']
    })
    const overlapDecision = await brain.evaluateSwarmTriage({
      taskIds: ['t1', 't-overlap']
    })
    assert.equal(overlapDecision.approved, false)
    assert.ok(overlapDecision.reasons.some((r) => r.code === 'OWNED_FILES_COLLISION'))

    const unboundedDecision = await brain.evaluateSwarmTriage({
      taskIds: ['t1', 't-unbounded']
    })
    assert.equal(unboundedDecision.approved, false)
    assert.ok(unboundedDecision.reasons.some((r) => r.code === 'UNBOUNDED_FILE_OWNERSHIP'))

    // 4. Dirty base workspace file overlapping ownedFiles -> rejected.
    await writeFile(path.join(root, 'src', 'a.ts'), 'export const a = 99\n', 'utf8')
    await brain.createTask({
      id: 't-clean',
      title: 'Clean disjoint',
      ownedFiles: ['src/b.ts']
    })
    const dirtyDecision = await brain.evaluateSwarmTriage({ taskIds: ['t1', 't-clean'] })
    assert.equal(dirtyDecision.approved, false)
    assert.ok(dirtyDecision.reasons.some((r) => r.code === 'DIRTY_BASE_WORKSPACE'))

    brain.close()
  })

  it('rejects parallelization when AST import/symbol graph reveals cross-task coupling, and approves uncoupled tasks', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'eb-triage-ast-'))
    tempDirs.push(root)
    await mkdir(path.join(root, 'src'), { recursive: true })
    await writeFile(
      path.join(root, 'src', 'contracts.ts'),
      'export interface SharedDto { id: string }\n',
      'utf8'
    )
    await writeFile(
      path.join(root, 'src', 'service-b.ts'),
      'export function computeScore(x: number): number { return x * 2 }\n',
      'utf8'
    )
    await writeFile(
      path.join(root, 'src', 'service-a.ts'),
      `import { computeScore } from './service-b.js'\nimport type { SharedDto } from './contracts.js'\nexport function runA(dto: SharedDto): number { return computeScore(dto.id.length) }\n`,
      'utf8'
    )
    await writeFile(
      path.join(root, 'src', 'service-c.ts'),
      `import type { SharedDto } from './contracts.js'\nexport function runC(dto: SharedDto): string { return dto.id }\n`,
      'utf8'
    )
    await initGitRepo(root)

    const brain = new ElixirBrain({ workspaceRoot: root })
    await brain.open()

    await brain.createTask({
      id: 'task-a',
      title: 'Edit service A',
      ownedFiles: ['src/service-a.ts'],
      contractRefs: ['src/contracts.ts']
    })
    await brain.createTask({
      id: 'task-b',
      title: 'Edit service B',
      ownedFiles: ['src/service-b.ts'],
      contractRefs: ['src/contracts.ts']
    })
    await brain.createTask({
      id: 'task-c',
      title: 'Edit service C',
      ownedFiles: ['src/service-c.ts'],
      contractRefs: ['src/contracts.ts']
    })

    // task-a imports task-b's owned file -> tight AST coupling rejects strict parallelization!
    const coupled = await brain.evaluateSwarmTriage({ taskIds: ['task-a', 'task-b'] })
    assert.equal(coupled.approved, false)
    assert.equal(coupled.mode, 'sequential')
    assert.ok(coupled.crossTaskEdges.length >= 1)
    assert.ok(coupled.reasons.some((r) => r.code === 'CROSS_TASK_AST_COUPLING'))

    // task-b and task-c only share frozen contractRefs ('src/contracts.ts') and have 0 cross-task edges -> approved!
    const uncoupled = await brain.evaluateSwarmTriage({ taskIds: ['task-b', 'task-c'] })
    assert.equal(uncoupled.approved, true)
    assert.equal(uncoupled.mode, 'parallel')
    assert.deepEqual(uncoupled.selectedTaskIds, ['task-b', 'task-c'])
    assert.equal(uncoupled.crossTaskEdges.length, 0)

    // Non-strict whole-DAG scan automatically selects maximal uncoupled subset (task-a + task-c, rejecting coupled task-b).
    const autoScan = await brain.evaluateSwarmTriage()
    assert.equal(autoScan.approved, true)
    assert.equal(autoScan.selectedTaskIds.length, 2)
    assert.ok(autoScan.selectedTaskIds.includes('task-c'))
    assert.ok(!(autoScan.selectedTaskIds.includes('task-a') && autoScan.selectedTaskIds.includes('task-b')))

    // Complexity & parallelism floors guard against low-value overhead when configured.
    const lowComplexity = evaluateSwarmTriage({
      allTasks: brain.listTasks(),
      taskIds: ['task-b', 'task-c'],
      minComplexityScore: 0.99
    })
    assert.equal(lowComplexity.approved, false)
    assert.ok(lowComplexity.reasons.some((r) => r.code === 'LOW_COMPLEXITY_OVERHEAD'))

    // Low parallelism ratio guard when configured against a mostly-sequential DAG.
    await brain.createTask({
      id: 't-seq-2',
      title: 'Sequential follow-up 2',
      deps: ['task-a'],
      ownedFiles: ['src/contracts.ts']
    })
    await brain.createTask({
      id: 't-seq-3',
      title: 'Sequential follow-up 3',
      deps: ['t-seq-2'],
      ownedFiles: ['src/contracts.ts']
    })
    const lowParallelism = evaluateSwarmTriage({
      allTasks: brain.listTasks(),
      minParallelismRatio: 0.9
    })
    assert.equal(lowParallelism.approved, false)
    assert.ok(lowParallelism.reasons.some((r) => r.code === 'LOW_DAG_PARALLELISM'))

    // Unfrozen shared imports raise couplingScore when contractRefs are absent.
    const tasksNoContract = brain.listTasks().map((t) => ({ ...t, contractRefs: [] }))
    const highSharedCoupling = evaluateSwarmTriage({
      allTasks: tasksNoContract,
      taskIds: ['task-a', 'task-c'],
      fileAsts: (await brain.buildRepoMap()).rankedFiles.map((r) => r.file),
      maxCouplingScore: 0.1
    })
    assert.equal(highSharedCoupling.approved, false)
    assert.ok(highSharedCoupling.reasons.some((r) => r.code === 'HIGH_COUPLING_SCORE'))

    brain.close()
  })
})
