import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  LineRingBuffer,
  resolveShellProfile,
  TerminalSessionManager
} from '../src/core/terminal-sessions'
import { ToolRegistry } from '../src/core/tool-registry'

describe('LineRingBuffer', () => {
  it('keeps at most capacity lines in circular order and handles partial chunks', () => {
    const ring = new LineRingBuffer(10)
    for (let i = 1; i <= 15; i += 1) {
      ring.pushChunk(`L${i}\n`)
    }
    ring.pushChunk('partial-a')
    ring.pushChunk('-b')
    const tail = ring.getTail(5)
    assert.equal(tail.totalLines, 11)
    assert.deepEqual(tail.lines, ['L12', 'L13', 'L14', 'L15', 'partial-a-b'])

    ring.flush()
    const afterFlush = ring.getTail(10)
    assert.equal(afterFlush.totalLines, 10)
    assert.equal(afterFlush.lines[0], 'L7')
    assert.equal(afterFlush.lines[9], 'partial-a-b')
  })
})

describe('resolveShellProfile', () => {
  it('resolves default and explicit shell profiles across platforms', () => {
    const posixBash = resolveShellProfile('bash', 'linux', {})
    assert.equal(posixBash.label, 'bash')
    assert.equal(posixBash.kind, 'posix')

    const winPs = resolveShellProfile('pwsh', 'win32', {})
    assert.equal(winPs.executable, 'powershell.exe')
    assert.equal(winPs.kind, 'powershell')

    const winCmd = resolveShellProfile('cmd', 'win32', {})
    assert.equal(winCmd.kind, 'cmd')
  })
})

describe('TerminalSessionManager', () => {
  it('spawns, lists, reads tail lines, interrupts with SIGINT while keeping session open, and closes', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'elixir-term-sessions-'))
    const manager = new TerminalSessionManager({ maxBufferLines: 2000 })
    try {
      await mkdir(path.join(root, 'sub'), { recursive: true })

      const nodeCmd = `node -e "console.log('READY_LINE'); setInterval(() => console.log('TICK'), 40)"`
      const started = await manager.startSession(root, {
        command: nodeCmd,
        path: 'sub'
      })
      assert.match(started.session_id, /^term_/)
      assert.equal(started.cwd, 'sub')
      assert.equal(started.status, 'running')

      // Wait briefly for stdout lines
      let readObj: { output: string; status: string; returned_lines: number } | null = null
      for (let i = 0; i < 15; i += 1) {
        await new Promise((r) => setTimeout(r, 80))
        const rawRead = await manager.manageSession({
          action: 'read',
          session_id: started.session_id,
          tail_lines: 10
        })
        readObj = JSON.parse(rawRead) as { output: string; status: string; returned_lines: number }
        if (readObj.output.includes('READY_LINE')) break
      }
      assert.ok(readObj)
      assert.equal(readObj.output.includes('READY_LINE'), true)

      // List shows active session
      const listRaw = await manager.manageSession({ action: 'list' })
      const listObj = JSON.parse(listRaw) as { sessions: Array<{ session_id: string; profile: string }> }
      assert.equal(listObj.sessions.some((s) => s.session_id === started.session_id), true)

      // Stop interrupts process with SIGINT while keeping session open
      const stopRaw = await manager.manageSession({ action: 'stop', session_id: started.session_id })
      const stopObj = JSON.parse(stopRaw) as { stop_requested: boolean; kept_open: boolean }
      assert.equal(stopObj.stop_requested, true)
      assert.equal(stopObj.kept_open, true)

      await new Promise((r) => setTimeout(r, 150))
      const afterStopRead = JSON.parse(
        await manager.manageSession({ action: 'read', session_id: started.session_id, tail_lines: 20 })
      ) as { output: string; status: string }
      assert.equal(afterStopRead.output.includes('READY_LINE'), true)
      assert.equal(afterStopRead.output.includes('[SIGINT sent'), true)

      // Close removes session and frees resources
      const closeRaw = await manager.manageSession({ action: 'close', session_id: started.session_id })
      const closeObj = JSON.parse(closeRaw) as { closed: boolean }
      assert.equal(closeObj.closed, true)

      await assert.rejects(
        () => manager.manageSession({ action: 'read', session_id: started.session_id }),
        /not found/i
      )
    } finally {
      manager.disposeAll()
      await rm(root, { recursive: true, force: true })
    }
  })

  it('enforces Folder Jail and CommandGuard rules, and integrates with ToolRegistry', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'elixir-term-guard-'))
    const manager = new TerminalSessionManager()
    try {
      await assert.rejects(
        () => manager.startSession(root, { command: 'echo hi', path: '../escape' }),
        /escapes workspace jail/i
      )
      await assert.rejects(
        () => manager.startSession(root, { command: 'echo hi', path: 'sub\\dir' }),
        /backslashes are rejected/i
      )
      await assert.rejects(
        () => manager.startSession(root, { command: 'rm -rf /' }),
        /Blocked by CommandGuard/i
      )

      let approvalAsked = false
      await assert.rejects(
        () =>
          manager.startSession(
            root,
            { command: 'git commit -m "test"' },
            {
              onNeedsApproval: () => {
                approvalAsked = true
              }
            }
          ),
        /Approval required/i
      )
      assert.equal(approvalAsked, true)

      // ToolRegistry round-trip
      const registry = new ToolRegistry()
      const ctx = {
        rootDir: root,
        source: 'unit-test',
        runInTerminal: async (args: {
          command: string
          path?: string
          profile?: string
          auto_focus?: boolean
        }) => JSON.stringify(await manager.startSession(root, args)),
        terminalSession: async (args: {
          action: 'list' | 'read' | 'stop' | 'close'
          session_id?: string
          tail_lines?: number
          delay_seconds?: number
        }) => manager.manageSession(args)
      }

      const startRes = await registry.executeCall(
        {
          mcp_action: 'call',
          name: 'run_in_terminal',
          purpose: 'Print hello',
          arguments: { command: 'node -e "console.log(12345)"' }
        },
        ctx
      )
      assert.equal(startRes.status, 'success')
      const { session_id } = JSON.parse(startRes.output ?? '{}') as { session_id: string }
      assert.ok(session_id)

      await new Promise((r) => setTimeout(r, 250))
      const readRes = await registry.executeCall(
        {
          mcp_action: 'call',
          name: 'terminal_session',
          purpose: 'Read output',
          arguments: { action: 'read', session_id, tail_lines: 10 }
        },
        ctx
      )
      assert.equal(readRes.status, 'success')
      assert.match(readRes.output ?? '', /12345/)

      const closeRes = await registry.executeCall(
        {
          mcp_action: 'call',
          name: 'terminal_session',
          purpose: 'Close session',
          arguments: { action: 'close', session_id }
        },
        ctx
      )
      assert.equal(closeRes.status, 'success')
    } finally {
      manager.disposeAll()
      await rm(root, { recursive: true, force: true })
    }
  })
})
