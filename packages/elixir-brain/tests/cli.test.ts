import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { ElixirBrain, runCli } from '../src/index.js'

const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function makeCapturedIo(cwd: string) {
  const stdin = new PassThrough()
  const stdout = new PassThrough()
  const stderr = new PassThrough()
  let out = ''
  let err = ''
  stdout.on('data', (d: Buffer | string) => {
    out += typeof d === 'string' ? d : d.toString('utf8')
  })
  stderr.on('data', (d: Buffer | string) => {
    err += typeof d === 'string' ? d : d.toString('utf8')
  })
  return {
    io: { stdin, stdout, stderr, cwd, env: {} as NodeJS.ProcessEnv },
    getOut: () => out,
    getErr: () => err
  }
}

describe('elixir-brain CLI', () => {
  it('executes init, status, freshness, repomap, and help/error paths cleanly', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'eb-cli-'))
    tempDirs.push(root)
    await mkdir(path.join(root, 'src'), { recursive: true })
    await writeFile(
      path.join(root, 'src', 'index.ts'),
      'export function greet(name: string): string { return `hi ${name}` }\n',
      'utf8'
    )

    // init --json
    const initCap = makeCapturedIo(root)
    const initCode = await runCli(['init', '--json'], initCap.io)
    assert.equal(initCode, 0)
    assert.equal(initCap.getErr(), '')
    const initJson = JSON.parse(initCap.getOut()) as { initialized: boolean; summary: { workspaceRoot: string } }
    assert.equal(initJson.initialized, true)
    assert.equal(initJson.summary.workspaceRoot, path.resolve(root))

    // Track file and make stale on disk, then verify freshness --stale-only --json
    const brain = new ElixirBrain({ workspaceRoot: root })
    await brain.open()
    await brain.markFileRead('src/index.ts')
    brain.close()
    await writeFile(
      path.join(root, 'src', 'index.ts'),
      'export function greet(name: string): string { return `hello ${name}` }\n',
      'utf8'
    )

    const freshCap = makeCapturedIo(root)
    const freshCode = await runCli(['freshness', '--stale-only', '--json', '--workspace', root], freshCap.io)
    assert.equal(freshCode, 0)
    const freshJson = JSON.parse(freshCap.getOut()) as { count: number; results: Array<{ relPath: string; status: string }> }
    assert.equal(freshJson.count, 1)
    assert.equal(freshJson.results[0]?.relPath, 'src/index.ts')
    assert.equal(freshJson.results[0]?.status, 'stale')

    // status --json
    const statusCap = makeCapturedIo(root)
    const statusCode = await runCli(['status', '--json', '-w', root], statusCap.io)
    assert.equal(statusCode, 0)
    const statusJson = JSON.parse(statusCap.getOut()) as { staleFileCount: number; trackedFileCount: number }
    assert.equal(statusJson.trackedFileCount, 1)
    assert.equal(statusJson.staleFileCount, 1)

    // repomap
    const mapCap = makeCapturedIo(root)
    const mapCode = await runCli(['repomap', '--tokens', '500', '-w', root], mapCap.io)
    assert.equal(mapCode, 0)
    assert.ok(mapCap.getOut().includes('greet'))

    // unknown command -> exit code 1 + stderr message
    const badCap = makeCapturedIo(root)
    const badCode = await runCli(['does-not-exist'], badCap.io)
    assert.equal(badCode, 1)
    assert.ok(badCap.getErr().includes('Unknown command'))
  })

  it('runs elixir-brain mcp subcommand via spawned CLI process with clean stdio framing', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'eb-cli-live-'))
    tempDirs.push(root)

    const cliEntry = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '../src/cli/index.js'
    )

    const child = spawn(process.execPath, [cliEntry, 'mcp', '--workspace', root], {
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

    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })}\n`)
    child.stdin.end()

    const exitCode = await new Promise<number | null>((resolve, reject) => {
      child.on('error', reject)
      child.on('close', (code) => resolve(code))
    })

    assert.equal(exitCode, 0)
    assert.equal(stderrText, '')
    const parsed = JSON.parse(stdoutText.trim()) as { jsonrpc: string; id: number; result: Record<string, unknown> }
    assert.equal(parsed.jsonrpc, '2.0')
    assert.equal(parsed.id, 1)
    assert.deepEqual(parsed.result, {})
  })
})
