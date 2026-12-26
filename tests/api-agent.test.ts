import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { runApiAgentTurn, type ApiAgentStreamEvent } from '../src/core/api-agent'
import { ApiRouter, type ProviderConfig } from '../src/core/api-router'
import { CheckpointStore } from '../src/core/checkpoints'
import { JsonFileMemoryStore } from '../src/core/memory-store'
import { StagingQueue } from '../src/core/staging-queue'

function sseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) {
        const payload = JSON.stringify({ choices: [{ delta: { content: c } }] })
        controller.enqueue(encoder.encode(`data: ${payload}\n\n`))
      }
      controller.enqueue(encoder.encode('data: [DONE]\n\n'))
      controller.close()
    }
  })
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' }
  })
}

describe('runApiAgentTurn', () => {
  it('streams SSE deltas, reads file on step 1 via mcp_action, and stages edit_file into StagingQueue on step 2', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'elixir-forge-agent-'))
    try {
      await mkdir(path.join(root, 'src'), { recursive: true })
      await writeFile(path.join(root, 'src', 'app.ts'), 'export const val = 1\n', 'utf8')

      let callNum = 0
      const mockFetch: typeof fetch = async (_input, init) => {
        callNum += 1
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          messages: Array<{ role: string; content: string }>
        }
        if (callNum === 1) {
          return sseResponse([
            'Let me inspect src/app.ts first.\n\n```json\n',
            JSON.stringify({
              mcp_action: 'call',
              name: 'read_file',
              purpose: 'Inspect src/app.ts before editing',
              arguments: { path: 'src/app.ts' }
            }),
            '\n```'
          ])
        }
        const lastUser = body.messages[body.messages.length - 1]?.content ?? ''
        assert.match(lastUser, /"mcp_action": "result"/)
        assert.match(lastUser, /export const val = 1/)
        return sseResponse([
          '```json\n' +
            JSON.stringify({
              mcp_action: 'call',
              name: 'edit_file',
              purpose: 'Bump val from 1 to 2',
              arguments: {
                path: 'src/app.ts',
                edits: [{ oldText: 'export const val = 1', newText: 'export const val = 2' }]
              }
            }) +
            '\n```'
        ])
      }

      const router = new ApiRouter(mockFetch)
      const staging = new StagingQueue()
      const memory = new JsonFileMemoryStore()
      await memory.updateMeta(root, { goal: 'Bump val to 2' })

      const providers: ProviderConfig[] = [
        {
          id: 'or',
          name: 'OpenRouter',
          preset: 'openrouter',
          baseUrl: 'https://openrouter.test/api/v1',
          model: 'openrouter/free',
          apiKey: 'sk-test-123456',
          enabled: true,
          priority: 1,
          requiresKey: true
        }
      ]

      const events: ApiAgentStreamEvent[] = []
      const res = await runApiAgentTurn({
        router,
        providers,
        rootDir: root,
        history: [],
        userPrompt: 'Update val to 2',
        includeMemory: true,
        staging,
        memory,
        onEvent: (e) => events.push(e)
      })

      assert.equal(res.ok, true)
      assert.equal(res.steps, 2)
      assert.equal(res.readCount, 1)
      assert.deepEqual(res.stagedPaths, ['src/app.ts'])
      assert.equal(events.some((e) => e.type === 'delta'), true)
      assert.equal(events.some((e) => e.type === 'staged'), true)

      const staged = await staging.list(root)
      assert.equal(staged.length, 1)
      assert.equal(staged[0]?.proposedContent, 'export const val = 2\n')

      const eventsList = await memory.listEvents(root)
      assert.equal(eventsList.some((ev) => ev.kind === 'read'), true)
      assert.equal(eventsList.some((ev) => ev.kind === 'stage'), true)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('supports auto-apply-checkpoint mode with CheckpointStore rollback safety', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'elixir-forge-agent-auto-'))
    try {
      await mkdir(path.join(root, 'src'), { recursive: true })
      await writeFile(path.join(root, 'src', 'app.ts'), 'export const val = 10\n', 'utf8')

      const mockFetch: typeof fetch = async () => {
        return sseResponse([
          '```json\n' +
            JSON.stringify({
              mcp_action: 'call',
              name: 'edit_file',
              purpose: 'Set val to 20',
              arguments: {
                path: 'src/app.ts',
                edits: [{ oldText: 'export const val = 10', newText: 'export const val = 20' }]
              }
            }) +
            '\n```'
        ])
      }

      const router = new ApiRouter(mockFetch)
      const staging = new StagingQueue()
      const checkpoints = new CheckpointStore()
      const memory = new JsonFileMemoryStore()
      const providers: ProviderConfig[] = [
        {
          id: 'or',
          name: 'OpenRouter',
          preset: 'openrouter',
          baseUrl: 'https://openrouter.test/api/v1',
          model: 'openrouter/free',
          apiKey: 'sk-test-123456',
          enabled: true,
          priority: 1,
          requiresKey: true
        }
      ]

      const res = await runApiAgentTurn({
        router,
        providers,
        rootDir: root,
        history: [],
        userPrompt: 'Set val to 20',
        editMode: 'auto-apply-checkpoint',
        staging,
        checkpoints,
        memory
      })

      assert.equal(res.ok, true)
      assert.deepEqual(res.stagedPaths, [])
      assert.deepEqual(res.appliedPaths, ['src/app.ts'])
      assert.equal(await readFile(path.join(root, 'src', 'app.ts'), 'utf8'), 'export const val = 20\n')
      const cpList = await checkpoints.list(root)
      assert.equal(cpList.length, 1)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
