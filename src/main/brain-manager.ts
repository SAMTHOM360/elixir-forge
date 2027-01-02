import type { BrowserWindow } from 'electron'
import { realpath } from 'node:fs/promises'
import path from 'node:path'
import type {
  BrainEventMap,
  BrainSnapshotSummary,
  ElixirBrain
} from 'elixir-brain'
import {
  migrateLegacyMemoryToBrain,
  type BrainMigrationResult
} from '@core/brain-migration'
import { IPC_CHANNELS, type BrainEventEnvelopeDto } from '@shared/ipc'
import { createStandaloneElixirBrain } from './wasm-paths'

const FORWARDED_BRAIN_EVENTS: ReadonlyArray<keyof BrainEventMap> = [
  'initialized',
  'eventRecorded',
  'factRecorded',
  'factSuperseded',
  'factInvalidated',
  'fileFreshnessUpdated',
  'repoMapBuilt',
  'contextCompiled',
  'taskCreated',
  'taskUpdated',
  'swarmTriageEvaluated',
  'worktreeCreated',
  'worktreeMerged',
  'worktreeCleaned',
  'deterministicGateCompleted',
  'blackboardUpdated',
  'reviewCompleted',
  'corruptLineSkipped'
]

export interface OpenWorkspaceBrainResult {
  summary: BrainSnapshotSummary
  migration: BrainMigrationResult
}

export interface BrainManagerOptions {
  onEvent?: (envelope: BrainEventEnvelopeDto) => void
  createBrain?: (workspaceRoot: string) => ElixirBrain
}

/**
 * Manages a single active ElixirBrain instance for the currently open workspace.
 * Operations are serialized so rapid workspace switches never leave stale instances open.
 */
export class BrainManager {
  private readonly onEvent?: (envelope: BrainEventEnvelopeDto) => void
  private readonly createBrain: (workspaceRoot: string) => ElixirBrain
  private activeBrain: ElixirBrain | null = null
  private activeRoot: string | null = null
  private unsubscribers: Array<() => void> = []
  private lastMigration: BrainMigrationResult | null = null
  private opChain: Promise<unknown> = Promise.resolve()

  constructor(options: BrainManagerOptions = {}) {
    this.onEvent = options.onEvent
    this.createBrain = options.createBrain ?? ((wsRoot) => createStandaloneElixirBrain(wsRoot))
  }

  private serialize<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.opChain.then(fn, fn)
    this.opChain = next.catch(() => {})
    return next
  }

  private closeCurrentSync(): void {
    for (const unsub of this.unsubscribers) {
      unsub()
    }
    this.unsubscribers = []
    if (this.activeBrain) {
      this.activeBrain.close()
      this.activeBrain = null
    }
    this.activeRoot = null
    this.lastMigration = null
  }

  getActiveBrain(): ElixirBrain | null {
    return this.activeBrain
  }

  requireActiveBrain(): ElixirBrain {
    if (!this.activeBrain || !this.activeBrain.isOpen()) {
      throw new Error('ElixirBrain is not open for the current workspace.')
    }
    return this.activeBrain
  }

  getActiveWorkspaceRoot(): string | null {
    return this.activeRoot
  }

  getLastMigration(): BrainMigrationResult | null {
    return this.lastMigration
  }

  async openWorkspace(rootDir: string): Promise<OpenWorkspaceBrainResult> {
    return this.serialize(async () => {
      const resolvedRoot = await realpath(rootDir).catch(() => path.resolve(rootDir))
      if (this.activeBrain && this.activeRoot === resolvedRoot && this.activeBrain.isOpen()) {
        return {
          summary: await this.activeBrain.getSummary(),
          migration:
            this.lastMigration ?? {
              migrated: false,
              reason: 'already_migrated',
              markerPath: path.join(this.activeBrain.brainDir, '.migrated-from-forge-v1'),
              tasksCreated: 0,
              factsCreated: 0,
              filesIndexed: 0,
              eventsImported: 0,
              corruptLegacyLines: 0
            }
        }
      }

      this.closeCurrentSync()
      const brain = this.createBrain(resolvedRoot)
      const unsubs: Array<() => void> = []
      for (const eventName of FORWARDED_BRAIN_EVENTS) {
        const off = brain.on(eventName, (payload) => {
          this.onEvent?.({
            event: eventName,
            payload,
            workspaceRoot: resolvedRoot,
            ts: new Date().toISOString()
          })
        })
        unsubs.push(off)
      }

      try {
        await brain.open()
        const migration = await migrateLegacyMemoryToBrain(brain)
        const summary = await brain.getSummary()
        this.activeBrain = brain
        this.activeRoot = resolvedRoot
        this.unsubscribers = unsubs
        this.lastMigration = migration
        return { summary, migration }
      } catch (err) {
        for (const off of unsubs) off()
        brain.close()
        throw err
      }
    })
  }

  async closeWorkspace(): Promise<void> {
    return this.serialize(async () => {
      this.closeCurrentSync()
    })
  }
}

let sharedManager: BrainManager | null = null

export function initSharedBrainManager(getWindow: () => BrowserWindow | null): BrainManager {
  if (sharedManager) return sharedManager
  sharedManager = new BrainManager({
    onEvent: (envelope) => {
      const win = getWindow()
      if (win && !win.isDestroyed()) {
        win.webContents.send(IPC_CHANNELS.BRAIN_EVENT, envelope)
      }
    }
  })
  return sharedManager
}

export function getSharedBrainManager(): BrainManager | null {
  return sharedManager
}

export function getActiveBrain(): ElixirBrain | null {
  return sharedManager?.getActiveBrain() ?? null
}

export async function disposeSharedBrainManager(): Promise<void> {
  if (!sharedManager) return
  const mgr = sharedManager
  sharedManager = null
  await mgr.closeWorkspace()
}
