import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { ElixirBrain, ElixirBrainMcpServer, type JsonRpcResponse } from '../src/index.js'

const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function collectJsonLines(stream: PassThrough): JsonRpcResponse[] {
  const chunk = stream.read() as Buffer | string | null
  const raw = typeof chunk === 'string' ? chunk : chunk ? chunk.toString('utf8') : ''
  return raw
    .split(/\r?\n/)
    .map((l: string) => l.trim())
    .filter(Boolean)
    .map((l: string) => JSON.parse(l) as JsonRpcResponse)
}

async function sendAndCollect(
  input: PassThrough,
  output: PassThrough,
  lines: string[]
): Promise<JsonRpcResponse[]> {
  const collected: JsonRpcResponse[] = []
  const expectedCount = lines.filter((line) => {
    try {
      const parsed = JSON.parse(line) as { id?: unknown }
      return parsed.id !== undefined
    } catch {
      return true
    }
  }).length

  let buffer = ''
  const done = new Promise<void>((resolve) => {
    const onData = (chunk: Buffer | string) => {
      buffer += typeof chunk === 'string' ? chunk : chunk.toString('utf8')
      let idx = buffer.indexOf('\n')
      while (idx !== -1) {
        const line = buffer.slice(0, idx).trim()
        buffer = buffer.slice(idx + 1)
        if (line) collected.push(JSON.parse(line) as JsonRpcResponse)
        idx = buffer.indexOf('\n')
      }
      if (collected.length >= expectedCount) {
        output.off('data', onData)
        resolve()
      }
    }
    output.on('data', onData)
  })

  for (const line of lines) {
    input.write(`${line}\n`)
  }
  await done
  return collected
}

describe('ElixirBrainMcpServer stdio JSON-RPC 2.0', () => {
  it('handles MCP handshake, all core tools, error isolation, and cancellation', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'eb-mcp-'))
    tempDirs.push(root)
    await mkdir(path.join(root, 'src'), { recursive: true })
    await writeFile(
      path.join(root, 'src', 'app.ts'),
      'export function runApp(): number { return 42 }\n',
      'utf8'
    )

    const input = new PassThrough()
    const output = new PassThrough()
    const stderr = new PassThrough()
    const brain = new ElixirBrain({ workspaceRoot: root })
    const server = new ElixirBrainMcpServer({ brain, input, output, stderr })

    const runPromise = server.start()

    const initResponses = await sendAndCollect(input, output, [
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-03-26', clientInfo: { name: 'test-client', version: '1.0' } }
      }),
      JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' }),
      JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list' })
    ])

    assert.equal(initResponses.length, 3)
    assert.equal('result' in initResponses[0]!, true)
    const listResult = (initResponses[2] as { result: { tools: Array<{ name: string }> } }).result
    const toolNames = new Set(listResult.tools.map((t) => t.name))
    for (const required of [
      'brain_status',
      'brain_record_fact',
      'brain_supersede_fact',
      'brain_check_freshness',
      'brain_mark_file',
      'brain_repomap',
      'brain_task_create',
      'brain_task_list',
      'brain_task_claim',
      'brain_task_submit_review',
      'brain_task_complete',
      'brain_compile_context'
    ]) {
      assert.ok(toolNames.has(required), `Missing MCP tool: ${required}`)
    }

    // Exercise fact recording, superseding, freshness tracking, repomap, task DAG, and context compile.
    const stepResponses = await sendAndCollect(input, output, [
      JSON.stringify({
        jsonrpc: '2.0',
        id: 10,
        method: 'tools/call',
        params: {
          name: 'brain_record_fact',
          arguments: {
            kind: 'decision',
            text: 'Use JSONL storage',
            reason: 'Zero native addons',
            confidence: 'verified',
            sourceModel: 'claude-sonnet-4.5',
            tags: ['storage']
          }
        }
      }),
      JSON.stringify({
        jsonrpc: '2.0',
        id: 11,
        method: 'tools/call',
        params: {
          name: 'brain_mark_file',
          arguments: { action: 'read', relPath: 'src/app.ts', includeSymbolHash: true }
        }
      }),
      JSON.stringify({
        jsonrpc: '2.0',
        id: 12,
        method: 'tools/call',
        params: {
          name: 'brain_task_create',
          arguments: {
            id: 'task-a',
            title: 'Verify app',
            ownedFiles: ['src/app.ts']
          }
        }
      }),
      JSON.stringify({
        jsonrpc: '2.0',
        id: 13,
        method: 'tools/call',
        params: { name: 'brain_repomap', arguments: { targetTokens: 800 } }
      })
    ])

    assert.equal(stepResponses.length, 4)
    const factRes = (stepResponses[0] as { result: { structuredContent: { fact: { id: string } }; isError: boolean } }).result
    assert.equal(factRes.isError, false)
    const factId = factRes.structuredContent.fact.id

    // Modify src/app.ts externally to verify stale alert surfaces over MCP.
    await writeFile(
      path.join(root, 'src', 'app.ts'),
      'export function runApp(): number { return 99 }\n',
      'utf8'
    )

    const round2 = await sendAndCollect(input, output, [
      JSON.stringify({
        jsonrpc: '2.0',
        id: 20,
        method: 'tools/call',
        params: {
          name: 'brain_supersede_fact',
          arguments: {
            targetId: factId,
            kind: 'decision',
            text: 'Use atomic JSONL with mutex',
            reason: 'Concurrency safety',
            confidence: 'verified',
            sourceModel: 'gemini-3.0-pro'
          }
        }
      }),
      JSON.stringify({
        jsonrpc: '2.0',
        id: 21,
        method: 'tools/call',
        params: { name: 'brain_check_freshness', arguments: { staleOnly: true } }
      }),
      JSON.stringify({
        jsonrpc: '2.0',
        id: 22,
        method: 'tools/call',
        params: {
          name: 'brain_compile_context',
          arguments: {
            targetEngine: { vendor: 'anthropic', model: 'claude-sonnet-4.5' },
            vendorFormat: 'claude'
          }
        }
      }),
      JSON.stringify({
        jsonrpc: '2.0',
        id: 23,
        method: 'tools/call',
        params: { name: 'brain_check_freshness', arguments: { relPath: '../escape.txt' } }
      }),
      '{invalid json',
      JSON.stringify({ jsonrpc: '2.0', id: 24, method: 'nonexistent/method' }),
      JSON.stringify({ jsonrpc: '2.0', id: 25, method: 'tools/call', params: { name: 'unknown_tool' } })
    ])

    assert.equal(round2.length, 7)
    const freshRes = (round2[1] as { result: { structuredContent: { staleCount: number } } }).result
    assert.equal(freshRes.structuredContent.staleCount, 1)

    const compileRes = (
      round2[2] as {
        result: {
          structuredContent: {
            compiled: { prefix: { text: string }; tail: { text: string } }
            formatted: { vendor: string; cacheControlApplied: boolean }
          }
        }
      }
    ).result
    assert.ok(compileRes.structuredContent.compiled.prefix.text.includes('runApp'))
    assert.ok(compileRes.structuredContent.compiled.tail.text.includes('[STALE ON DISK] src/app.ts'))
    assert.equal(compileRes.structuredContent.formatted.vendor, 'claude')
    assert.equal(compileRes.structuredContent.formatted.cacheControlApplied, true)

    // FolderJail violation returns clean MCP tool error without crashing.
    const jailRes = (round2[3] as { result: { isError: boolean; structuredContent: { error: { code: string } } } }).result
    assert.equal(jailRes.isError, true)
    assert.equal(jailRes.structuredContent.error.code, 'JAIL_VIOLATION')

    // Parse error (-32700), Method not found (-32601), Unknown tool (-32602).
    assert.equal((round2[4] as { error: { code: number } }).error.code, -32700)
    assert.equal((round2[5] as { error: { code: number } }).error.code, -32601)
    assert.equal((round2[6] as { error: { code: number } }).error.code, -32602)

    // Task lifecycle + notifications/cancelled aborts queued request cleanly (-32800).
    const round3 = await sendAndCollect(input, output, [
      JSON.stringify({
        jsonrpc: '2.0',
        id: 30,
        method: 'tools/call',
        params: { name: 'brain_task_claim', arguments: { taskId: 'task-a', worker: 'claude-a' } }
      }),
      JSON.stringify({
        jsonrpc: '2.0',
        id: 31,
        method: 'tools/call',
        params: { name: 'brain_task_complete', arguments: { taskId: 'task-a', handoverSummary: 'Done' } }
      }),
      JSON.stringify({
        jsonrpc: '2.0',
        id: 32,
        method: 'tools/call',
        params: { name: 'brain_repomap', arguments: { targetTokens: 500 } }
      }),
      JSON.stringify({
        jsonrpc: '2.0',
        method: 'notifications/cancelled',
        params: { requestId: 32, reason: 'client cancelled repomap' }
      })
    ])

    assert.equal(round3.length, 3)
    assert.equal((round3[0] as { result: { structuredContent: { task: { status: string } } } }).result.structuredContent.task.status, 'in_progress')
    assert.equal((round3[1] as { result: { structuredContent: { task: { status: string } } } }).result.structuredContent.task.status, 'done')
    assert.equal((round3[2] as { error: { code: number } }).error.code, -32800)

    input.end()
    await runPromise
    await server.stop()
    assert.deepEqual(collectJsonLines(output), [])
  })

  it('completes live spawned child process stdio JSON-RPC 2.0 roundtrip with zero stdout pollution', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'eb-mcp-live-'))
    tempDirs.push(root)
    await mkdir(path.join(root, 'src'), { recursive: true })
    await writeFile(path.join(root, 'src', 'mod.ts'), 'export const hello = (): string => "hi"\n', 'utf8')

    // Resolves to compiled .cache/tests/src/mcp/server.js when running under npm test.
    const serverEntry = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '../src/mcp/server.js'
    )

    const child = spawn(process.execPath, [serverEntry, '--workspace', root], {
      stdio: ['pipe', 'pipe', 'pipe']
    })

    let stdoutText = ''
    let stderrText = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      stdoutText += chunk
    })
    child.stderr.on('data', (chunk: string) => {
      stderrText += chunk
    })

    const requests = [
      JSON.stringify({ jsonrpc: '2.0', id: 'init', method: 'initialize', params: {} }),
      JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      JSON.stringify({
        jsonrpc: '2.0',
        id: 't1',
        method: 'tools/call',
        params: {
          name: 'brain_task_create',
          arguments: { id: 'live-1', title: 'Live MCP test', ownedFiles: ['src/mod.ts'] }
        }
      }),
      JSON.stringify({
        jsonrpc: '2.0',
        id: 'stat',
        method: 'tools/call',
        params: { name: 'brain_status', arguments: {} }
      })
    ]
    child.stdin.write(`${requests.join('\n')}\n`)
    child.stdin.end()

    const exitCode = await new Promise<number | null>((resolve, reject) => {
      child.on('error', reject)
      child.on('close', (code) => resolve(code))
    })

    assert.equal(exitCode, 0)
    assert.equal(stderrText, '')

    // Every single line written to stdout MUST be a valid JSON-RPC 2.0 frame.
    const lines = stdoutText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
    assert.equal(lines.length, 3)
    const parsed = lines.map((l) => JSON.parse(l) as JsonRpcResponse)
    assert.equal(parsed[0]?.id, 'init')
    assert.equal(parsed[1]?.id, 't1')
    assert.equal(parsed[2]?.id, 'stat')
    const statusRes = (parsed[2] as { result: { structuredContent: { taskCount: number; readyTaskCount: number } } }).result
    assert.equal(statusRes.structuredContent.taskCount, 1)
    assert.equal(statusRes.structuredContent.readyTaskCount, 1)
  })
})
