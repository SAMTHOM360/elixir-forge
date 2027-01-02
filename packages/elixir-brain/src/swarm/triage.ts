import { resolveImportSpecifier, type RepoMapResult } from '../ast/repo-map.js'
import type { FileAstInfo } from '../ast/symbol-extractor.js'
import { normalizeRelPath } from '../security/folder-jail.js'
import { findOwnedFileConflicts, type PersistedTaskRecord } from '../tasks/task-dag.js'
import { assertNotAborted, BrainError } from '../types/contracts.js'

export type SwarmTriageReasonCode =
  | 'APPROVED'
  | 'TOO_FEW_INDEPENDENT_TASKS'
  | 'SEQUENTIAL_DEPENDENCY_CHAIN'
  | 'TASK_NOT_READY'
  | 'UNBOUNDED_FILE_OWNERSHIP'
  | 'OWNED_FILES_COLLISION'
  | 'CROSS_TASK_AST_COUPLING'
  | 'HIGH_COUPLING_SCORE'
  | 'LOW_DAG_PARALLELISM'
  | 'LOW_COMPLEXITY_OVERHEAD'
  | 'DIRTY_BASE_WORKSPACE'

export interface SwarmTriageReason {
  code: SwarmTriageReasonCode
  message: string
  taskIds?: string[]
  files?: string[]
}

export interface CrossTaskCouplingEdge {
  fromTaskId: string
  toTaskId: string
  fromFile: string
  toFile: string
  kind: 'import' | 'symbol_ref'
  detail: string
}

export interface SwarmTriageRejectedTask {
  taskId: string
  reasons: SwarmTriageReason[]
}

export interface SwarmTriageMetrics {
  totalTasksConsidered: number
  unfinishedTaskCount: number
  readyTaskCount: number
  selectedTaskCount: number
  sequentialChainDepth: number
  parallelismRatio: number
  crossTaskImportEdges: number
  crossTaskSymbolRefs: number
  sharedUnfrozenImports: number
  couplingScore: number
  estimatedComplexityScore: number
  totalOwnedFiles: number
  totalAstSymbols: number
}

export interface SwarmTriageDecision {
  approved: boolean
  mode: 'parallel' | 'sequential'
  strict: boolean
  candidateTaskIds: string[]
  selectedTaskIds: string[]
  rejectedTasks: SwarmTriageRejectedTask[]
  reasons: SwarmTriageReason[]
  crossTaskEdges: CrossTaskCouplingEdge[]
  metrics: SwarmTriageMetrics
  recommendedMaxWorkers: number
}

export interface SwarmTriageOptions {
  /** All tasks in the Task DAG (or the candidate task subset). */
  allTasks: PersistedTaskRecord[]
  /** Optional explicit task IDs to evaluate for parallel swarm execution. */
  taskIds?: string[]
  /** Optional pre-built RepoMap or FileAstInfo list for AST coupling analysis (0 AI calls). */
  repoMap?: RepoMapResult
  fileAsts?: FileAstInfo[]
  /** Optional dirty workspace-relative files on the base branch. */
  dirtyRelPaths?: string[]
  /** Minimum independent tasks required to justify worktree swarm overhead. Default: 2. */
  minParallelTasks?: number
  /** Upper bound on parallel workers recommended. Default: 4. */
  maxParallelWorkers?: number
  /** Maximum permitted direct cross-task AST edges between selected tasks. Default: 0. */
  maxCrossTaskEdges?: number
  /** Maximum permitted normalized coupling score [0..1]. Default: 0.35. */
  maxCouplingScore?: number
  /** Optional minimum ratio of ready tasks to unfinished tasks in the evaluated DAG. Default: 0. */
  minParallelismRatio?: number
  /** Optional minimum complexity score [0..1] to avoid overhead on trivial tasks. Default: 0. */
  minComplexityScore?: number
  /** Optional minimum total AST symbols across selected tasks' existing files. Default: 0. */
  minTotalAstSymbols?: number
  /** Optional minimum total owned files across selected tasks. Default: 2. */
  minTotalOwnedFiles?: number
  /**
   * When true, all candidate tasks must pass together or parallelization is rejected.
   * Defaults to true when `taskIds` is explicitly provided, and false when scanning the whole DAG.
   */
  strict?: boolean
  signal?: AbortSignal
}

function fileOwnedByTask(relPath: string, ownedFiles: string[]): boolean {
  for (const owned of ownedFiles) {
    if (relPath === owned || (owned !== '.' && relPath.startsWith(`${owned}/`))) {
      return true
    }
  }
  return false
}

function computeTaskAncestors(
  taskId: string,
  byId: Map<string, PersistedTaskRecord>,
  memo: Map<string, Set<string>>
): Set<string> {
  const cached = memo.get(taskId)
  if (cached) return cached
  const out = new Set<string>()
  const visiting = new Set<string>()
  const stack = [...(byId.get(taskId)?.deps ?? [])]
  while (stack.length > 0) {
    const depId = stack.pop()!
    if (visiting.has(depId)) continue
    visiting.add(depId)
    out.add(depId)
    const depTask = byId.get(depId)
    if (depTask) {
      for (const parentDep of depTask.deps) {
        stack.push(parentDep)
      }
    }
  }
  memo.set(taskId, out)
  return out
}

function computeDagMaxDepth(tasks: PersistedTaskRecord[]): number {
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const depthMemo = new Map<string, number>()

  const getDepth = (id: string, stack: Set<string>): number => {
    const memoized = depthMemo.get(id)
    if (memoized !== undefined) return memoized
    if (stack.has(id)) return 1
    stack.add(id)
    const task = byId.get(id)
    if (!task) {
      stack.delete(id)
      return 1
    }
    let maxParent = 0
    for (const depId of task.deps) {
      if (byId.has(depId)) {
        maxParent = Math.max(maxParent, getDepth(depId, stack))
      }
    }
    stack.delete(id)
    const depth = 1 + maxParent
    depthMemo.set(id, depth)
    return depth
  }

  let overall = 0
  for (const task of tasks) {
    overall = Math.max(overall, getDepth(task.id, new Set()))
  }
  return overall
}

function computeAstCouplingEdges(
  candidates: PersistedTaskRecord[],
  asts: FileAstInfo[]
): {
  edges: CrossTaskCouplingEdge[]
  sharedUnfrozenImports: number
  totalAstSymbols: number
} {
  if (asts.length === 0 || candidates.length === 0) {
    return { edges: [], sharedUnfrozenImports: 0, totalAstSymbols: 0 }
  }

  const fileSet = new Set(asts.map((f) => f.relPath))
  const astByPath = new Map(asts.map((f) => [f.relPath, f]))

  // Map each indexed AST file to the candidate task(s) that own it.
  const ownersByFile = new Map<string, string[]>()
  for (const f of asts) {
    const owners: string[] = []
    for (const task of candidates) {
      if (fileOwnedByTask(f.relPath, task.ownedFiles)) {
        owners.push(task.id)
      }
    }
    if (owners.length > 0) {
      ownersByFile.set(f.relPath, owners)
    }
  }

  // Unique exported symbols -> { file, taskIds }
  const exportedSymbolOwners = new Map<string, Array<{ relPath: string; taskIds: string[] }>>()
  let totalAstSymbols = 0
  for (const f of asts) {
    const owners = ownersByFile.get(f.relPath)
    if (!owners) continue
    totalAstSymbols += f.symbols.length
    for (const sym of f.symbols) {
      if (!sym.exported || sym.name.includes('.')) continue
      const list = exportedSymbolOwners.get(sym.name) ?? []
      list.push({ relPath: f.relPath, taskIds: owners })
      exportedSymbolOwners.set(sym.name, list)
    }
  }

  const edges: CrossTaskCouplingEdge[] = []
  const seenEdgeKeys = new Set<string>()
  const importedFilesPerTask = new Map<string, Set<string>>()

  for (const task of candidates) {
    importedFilesPerTask.set(task.id, new Set())
  }

  for (const f of asts) {
    const srcOwners = ownersByFile.get(f.relPath)
    if (!srcOwners || srcOwners.length === 0) continue

    for (const imp of f.imports) {
      const targetPath = resolveImportSpecifier(f.relPath, imp.specifier, fileSet)
      if (!targetPath || targetPath === f.relPath) continue

      for (const srcTaskId of srcOwners) {
        importedFilesPerTask.get(srcTaskId)!.add(targetPath)
      }

      const targetOwners = ownersByFile.get(targetPath)
      if (!targetOwners) continue
      for (const srcTaskId of srcOwners) {
        for (const dstTaskId of targetOwners) {
          if (srcTaskId === dstTaskId) continue
          const key = `import:${srcTaskId}:${dstTaskId}:${f.relPath}:${targetPath}`
          if (!seenEdgeKeys.has(key)) {
            seenEdgeKeys.add(key)
            edges.push({
              fromTaskId: srcTaskId,
              toTaskId: dstTaskId,
              fromFile: f.relPath,
              toFile: targetPath,
              kind: 'import',
              detail: `${f.relPath} imports ${targetPath}`
            })
          }
        }
      }
    }

    for (const ident of f.referencedIdentifiers) {
      const symbolOwners = exportedSymbolOwners.get(ident)
      if (!symbolOwners || symbolOwners.length > 3) continue
      for (const srcTaskId of srcOwners) {
        for (const target of symbolOwners) {
          if (target.relPath === f.relPath) continue
          for (const dstTaskId of target.taskIds) {
            if (srcTaskId === dstTaskId) continue
            const key = `symbol:${srcTaskId}:${dstTaskId}:${f.relPath}:${target.relPath}:${ident}`
            if (!seenEdgeKeys.has(key)) {
              seenEdgeKeys.add(key)
              edges.push({
                fromTaskId: srcTaskId,
                toTaskId: dstTaskId,
                fromFile: f.relPath,
                toFile: target.relPath,
                kind: 'symbol_ref',
                detail: `${f.relPath} references exported symbol ${ident} from ${target.relPath}`
              })
            }
          }
        }
      }
    }
  }

  // Count non-contract external files imported by multiple candidate tasks.
  const contractRefSets = new Map<string, Set<string>>()
  for (const task of candidates) {
    contractRefSets.set(task.id, new Set(task.contractRefs.map((c) => c.trim())))
  }

  const sharedTargets = new Map<string, Set<string>>()
  for (const [taskId, imports] of importedFilesPerTask.entries()) {
    const refs = contractRefSets.get(taskId)!
    for (const targetPath of imports) {
      if (ownersByFile.has(targetPath)) continue
      if (refs.has(targetPath)) continue
      const callers = sharedTargets.get(targetPath) ?? new Set()
      callers.add(taskId)
      sharedTargets.set(targetPath, callers)
    }
  }
  let sharedUnfrozenImports = 0
  for (const [targetPath, callers] of sharedTargets.entries()) {
    if (callers.size > 1 && astByPath.has(targetPath)) {
      sharedUnfrozenImports += 1
    }
  }

  return { edges, sharedUnfrozenImports, totalAstSymbols }
}

function clamp01(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0
  if (value >= 1) return 1
  return Number(value.toFixed(4))
}

/**
 * Deterministic complexity and coupling guard (0 AI calls).
 * Rejects parallelization when edits are sequential, coupled across ownedFiles or AST edges,
 * unbounded, dirty on base, or below configured complexity thresholds.
 */
export function evaluateSwarmTriage(options: SwarmTriageOptions): SwarmTriageDecision {
  assertNotAborted(options.signal)

  const minParallelTasks = Math.max(2, Math.floor(options.minParallelTasks ?? 2))
  const maxParallelWorkers = Math.max(1, Math.floor(options.maxParallelWorkers ?? 4))
  const maxCrossTaskEdges = Math.max(0, Math.floor(options.maxCrossTaskEdges ?? 0))
  const maxCouplingScore = options.maxCouplingScore ?? 0.35
  const minParallelismRatio = options.minParallelismRatio ?? 0
  const minComplexityScore = options.minComplexityScore ?? 0
  const minTotalAstSymbols = Math.max(0, Math.floor(options.minTotalAstSymbols ?? 0))
  const minTotalOwnedFiles = Math.max(1, Math.floor(options.minTotalOwnedFiles ?? minParallelTasks))
  const strict = options.strict ?? options.taskIds !== undefined

  const allTasks = options.allTasks
  const byId = new Map(allTasks.map((t) => [t.id, t]))
  const unfinishedTasks = allTasks.filter((t) => t.status !== 'done')

  let candidates: PersistedTaskRecord[]
  if (options.taskIds !== undefined) {
    const uniqueIds = Array.from(new Set(options.taskIds.map((id) => id.trim()).filter(Boolean)))
    candidates = uniqueIds.map((id) => {
      const found = byId.get(id)
      if (!found) {
        throw new BrainError('NOT_FOUND', `Task not found for swarm triage: "${id}"`)
      }
      return found
    })
  } else {
    candidates = unfinishedTasks.filter((t) => t.status === 'ready' || t.status === 'gate_failed')
  }

  const normalizedDirty = Array.from(
    new Set((options.dirtyRelPaths ?? []).map((p) => normalizeRelPath(p)))
  )

  const asts: FileAstInfo[] =
    options.fileAsts ?? options.repoMap?.rankedFiles.map((rf) => rf.file) ?? []

  const rejectedByTask = new Map<string, SwarmTriageReason[]>()
  const addRejection = (taskId: string, reason: SwarmTriageReason) => {
    const list = rejectedByTask.get(taskId) ?? []
    list.push(reason)
    rejectedByTask.set(taskId, list)
  }

  const ancestorMemo = new Map<string, Set<string>>()
  const eligible: PersistedTaskRecord[] = []

  for (const task of candidates) {
    assertNotAborted(options.signal)
    const depsDone = task.deps.every((depId) => byId.get(depId)?.status === 'done')
    let taskValid = true

    if ((task.status !== 'ready' && task.status !== 'gate_failed') || !depsDone) {
      taskValid = false
      const pendingDeps = task.deps.filter((depId) => byId.get(depId)?.status !== 'done')
      addRejection(task.id, {
        code: pendingDeps.length > 0 ? 'SEQUENTIAL_DEPENDENCY_CHAIN' : 'TASK_NOT_READY',
        message:
          pendingDeps.length > 0
            ? `Task "${task.id}" depends on incomplete tasks: [${pendingDeps.join(', ')}].`
            : `Task "${task.id}" has status "${task.status}" and is not ready for claim.`,
        taskIds: [task.id, ...pendingDeps]
      })
    }

    if (task.ownedFiles.length === 0) {
      taskValid = false
      addRejection(task.id, {
        code: 'UNBOUNDED_FILE_OWNERSHIP',
        message: `Task "${task.id}" declares no ownedFiles[]; parallel worktrees require explicit file isolation.`,
        taskIds: [task.id]
      })
    }

    if (normalizedDirty.length > 0 && task.ownedFiles.length > 0) {
      const dirtyOverlap = findOwnedFileConflicts(task.ownedFiles, normalizedDirty)
      if (dirtyOverlap.length > 0) {
        taskValid = false
        addRejection(task.id, {
          code: 'DIRTY_BASE_WORKSPACE',
          message: `Base workspace has uncommitted changes overlapping "${task.id}" ownedFiles: [${dirtyOverlap.join(', ')}].`,
          taskIds: [task.id],
          files: dirtyOverlap
        })
      }
    }

    if (taskValid) {
      eligible.push(task)
    }
  }

  // Pairwise dependency, ownedFiles collision, and AST coupling analysis across eligible tasks.
  const couplingAnalysis = computeAstCouplingEdges(eligible, asts)
  const crossEdgePairCounts = new Map<string, number>()
  for (const edge of couplingAnalysis.edges) {
    const pairKey = [edge.fromTaskId, edge.toTaskId].sort().join('::')
    crossEdgePairCounts.set(pairKey, (crossEdgePairCounts.get(pairKey) ?? 0) + 1)
  }

  const pairConflicts = new Map<string, SwarmTriageReason[]>()
  for (let i = 0; i < eligible.length; i += 1) {
    for (let j = i + 1; j < eligible.length; j += 1) {
      const a = eligible[i]!
      const b = eligible[j]!
      const pairKey = [a.id, b.id].sort().join('::')
      const reasons: SwarmTriageReason[] = []

      const ancA = computeTaskAncestors(a.id, byId, ancestorMemo)
      const ancB = computeTaskAncestors(b.id, byId, ancestorMemo)
      if (ancA.has(b.id) || ancB.has(a.id)) {
        reasons.push({
          code: 'SEQUENTIAL_DEPENDENCY_CHAIN',
          message: `Tasks "${a.id}" and "${b.id}" are sequentially ordered in the Task DAG.`,
          taskIds: [a.id, b.id]
        })
      }

      const fileConflicts = findOwnedFileConflicts(a.ownedFiles, b.ownedFiles)
      if (fileConflicts.length > 0) {
        reasons.push({
          code: 'OWNED_FILES_COLLISION',
          message: `Tasks "${a.id}" and "${b.id}" have overlapping ownedFiles: [${fileConflicts.join(', ')}].`,
          taskIds: [a.id, b.id],
          files: fileConflicts
        })
      }

      const pairEdgeCount = crossEdgePairCounts.get(pairKey) ?? 0
      if (pairEdgeCount > maxCrossTaskEdges) {
        const pairEdges = couplingAnalysis.edges.filter(
          (e) =>
            (e.fromTaskId === a.id && e.toTaskId === b.id) ||
            (e.fromTaskId === b.id && e.toTaskId === a.id)
        )
        reasons.push({
          code: 'CROSS_TASK_AST_COUPLING',
          message: `Tasks "${a.id}" and "${b.id}" share ${pairEdgeCount} cross-task AST import/symbol edge(s): ${pairEdges.map((e) => e.detail).join('; ')}.`,
          taskIds: [a.id, b.id],
          files: Array.from(new Set(pairEdges.flatMap((e) => [e.fromFile, e.toFile])))
        })
      }

      if (reasons.length > 0) {
        pairConflicts.set(pairKey, reasons)
      }
    }
  }

  // Select maximal conflict-free, uncoupled subset up to maxParallelWorkers.
  const selected: PersistedTaskRecord[] = []
  if (strict) {
    if (rejectedByTask.size === 0 && pairConflicts.size === 0) {
      for (const t of eligible.slice(0, maxParallelWorkers)) {
        selected.push(t)
      }
    }
  } else {
    for (const candidate of eligible) {
      if (selected.length >= maxParallelWorkers) break
      let conflictWithSelected: SwarmTriageReason[] | undefined
      for (const chosen of selected) {
        const pairKey = [candidate.id, chosen.id].sort().join('::')
        const cReasons = pairConflicts.get(pairKey)
        if (cReasons && cReasons.length > 0) {
          conflictWithSelected = cReasons
          break
        }
      }
      if (conflictWithSelected) {
        for (const r of conflictWithSelected) {
          addRejection(candidate.id, r)
        }
      } else {
        selected.push(candidate)
      }
    }
  }

  // If strict failed on pairConflicts, attach pair reasons to involved tasks.
  if (strict && pairConflicts.size > 0) {
    for (const [pairKey, reasons] of pairConflicts.entries()) {
      const [idA, idB] = pairKey.split('::')
      for (const r of reasons) {
        if (idA) addRejection(idA, r)
        if (idB) addRejection(idB, r)
      }
    }
  }

  const sequentialChainDepth = computeDagMaxDepth(unfinishedTasks)
  const readyTaskCount = unfinishedTasks.filter(
    (t) => t.status === 'ready' || t.status === 'gate_failed'
  ).length
  const parallelismRatio =
    options.taskIds !== undefined
      ? candidates.length > 0
        ? selected.length / candidates.length
        : 0
      : unfinishedTasks.length > 0
        ? readyTaskCount / unfinishedTasks.length
        : 0

  const importEdges = couplingAnalysis.edges.filter((e) => e.kind === 'import').length
  const symbolRefs = couplingAnalysis.edges.filter((e) => e.kind === 'symbol_ref').length

  const evaluatedScope =
    selected.length >= minParallelTasks ? selected : eligible
  const scopeCoupling =
    selected.length >= minParallelTasks
      ? computeAstCouplingEdges(selected, asts)
      : couplingAnalysis

  // Compute deterministic coupling score [0..1] for the selected (or rejected candidate) batch.
  const denomPairs = Math.max(
    1,
    (evaluatedScope.length * Math.max(1, evaluatedScope.length - 1)) / 2
  )
  const scopePairConflictCount = selected.length >= minParallelTasks ? 0 : pairConflicts.size
  const rawCoupling =
    (scopePairConflictCount * 0.7 +
      scopeCoupling.edges.length * 0.4 +
      scopeCoupling.sharedUnfrozenImports * 0.15) /
    denomPairs
  const couplingScore = clamp01(rawCoupling)

  const totalOwnedFiles = new Set(
    (selected.length > 0 ? selected : candidates).flatMap((t) => t.ownedFiles)
  ).size
  const totalAstSymbols = scopeCoupling.totalAstSymbols

  const rawComplexity =
    (totalOwnedFiles / 6) * 0.5 +
    (Math.min(20, totalAstSymbols) / 20) * 0.3 +
    (Math.min(4, selected.length || candidates.length) / 4) * 0.2
  const estimatedComplexityScore = clamp01(rawComplexity)

  const globalRejectReasons: SwarmTriageReason[] = []

  if (strict && pairConflicts.size > 0) {
    for (const reasons of pairConflicts.values()) {
      globalRejectReasons.push(...reasons)
    }
  }
  if (strict && rejectedByTask.size > 0) {
    for (const reasons of rejectedByTask.values()) {
      for (const r of reasons) {
        if (!globalRejectReasons.some((g) => g.code === r.code && g.message === r.message)) {
          globalRejectReasons.push(r)
        }
      }
    }
  }

  if (selected.length < minParallelTasks) {
    globalRejectReasons.push({
      code: 'TOO_FEW_INDEPENDENT_TASKS',
      message: `Only ${selected.length} independent uncoupled task(s) available; at least ${minParallelTasks} required to justify parallel worktrees.`,
      taskIds: selected.map((t) => t.id)
    })
  }

  if (couplingScore > maxCouplingScore) {
    globalRejectReasons.push({
      code: 'HIGH_COUPLING_SCORE',
      message: `Coupling score ${couplingScore} exceeds maxCouplingScore=${maxCouplingScore}.`
    })
  }

  if (parallelismRatio < minParallelismRatio) {
    globalRejectReasons.push({
      code: 'LOW_DAG_PARALLELISM',
      message: `DAG parallelism ratio ${parallelismRatio.toFixed(3)} is below minParallelismRatio=${minParallelismRatio}.`
    })
  }

  if (totalOwnedFiles < minTotalOwnedFiles) {
    globalRejectReasons.push({
      code: 'LOW_COMPLEXITY_OVERHEAD',
      message: `Total distinct ownedFiles (${totalOwnedFiles}) is below minTotalOwnedFiles=${minTotalOwnedFiles}.`
    })
  }

  if (estimatedComplexityScore < minComplexityScore) {
    globalRejectReasons.push({
      code: 'LOW_COMPLEXITY_OVERHEAD',
      message: `Estimated complexity score ${estimatedComplexityScore} is below minComplexityScore=${minComplexityScore}.`
    })
  }

  if (totalAstSymbols < minTotalAstSymbols) {
    globalRejectReasons.push({
      code: 'LOW_COMPLEXITY_OVERHEAD',
      message: `Total AST symbols (${totalAstSymbols}) is below minTotalAstSymbols=${minTotalAstSymbols}.`
    })
  }

  const approved = globalRejectReasons.length === 0 && selected.length >= minParallelTasks

  const rejectedTasks: SwarmTriageRejectedTask[] = Array.from(rejectedByTask.entries()).map(
    ([taskId, reasons]) => ({ taskId, reasons })
  )

  return {
    approved,
    mode: approved ? 'parallel' : 'sequential',
    strict,
    candidateTaskIds: candidates.map((c) => c.id),
    selectedTaskIds: approved ? selected.map((s) => s.id) : [],
    rejectedTasks,
    reasons: approved
      ? [
          {
            code: 'APPROVED',
            message: `Approved ${selected.length} independent, uncoupled task(s) for isolated worktree execution.`,
            taskIds: selected.map((s) => s.id)
          }
        ]
      : globalRejectReasons,
    crossTaskEdges: couplingAnalysis.edges,
    metrics: {
      totalTasksConsidered: candidates.length,
      unfinishedTaskCount: unfinishedTasks.length,
      readyTaskCount,
      selectedTaskCount: approved ? selected.length : 0,
      sequentialChainDepth,
      parallelismRatio: Number(parallelismRatio.toFixed(4)),
      crossTaskImportEdges: importEdges,
      crossTaskSymbolRefs: symbolRefs,
      sharedUnfrozenImports: scopeCoupling.sharedUnfrozenImports,
      couplingScore,
      estimatedComplexityScore,
      totalOwnedFiles,
      totalAstSymbols
    },
    recommendedMaxWorkers: approved ? Math.min(maxParallelWorkers, selected.length) : 1
  }
}
