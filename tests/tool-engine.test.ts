import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { CheckpointStore } from '../src/core/checkpoints'
import { buildInitPrompt } from '../src/core/init-prompt'
import { JsonFileMemoryStore } from '../src/core/memory-store'
import { StagingQueue } from '../src/core/staging-queue'
import {
  formatMcpResults,
  isProtocolTemplateCall,
  parseMcpToolCalls
} from '../src/core/tool-protocol'
import { ToolRegistry } from '../src/core/tool-registry'
import { applyExactEdits, applyUnifiedDiffPatch } from '../src/core/unified-diff'

describe('tool-protocol (mcp_action JSON)', () => {
  it('parses fenced and raw balanced JSON calls, deduplicates, and rejects arrays/extra keys', () => {
    const text = [
      'Let me read it.',
      '```json',
      '{"mcp_action":"call","name":"read_file","purpose":"Inspect file","arguments":{"path":"src/a.ts","show_line_numbers":true}}',
      '```',
      'Unfenced fallback with braces inside string:',
      '{"mcp_action":"call","name":"write_file","purpose":"Write sample","arguments":{"path":"src/b.ts","content":"const x = { a: 1 };"}}',
      'Template example:',
      '{"mcp_action":"call","name":"tool name","purpose":"brief reason for this action","arguments":{}}'
    ].join('\n')

    const parsed = parseMcpToolCalls(text)
    assert.equal(parsed.errors.length, 0)
    const live = parsed.calls.filter((c) => !isProtocolTemplateCall(c))
    assert.equal(live.length, 2)
    assert.equal(live[0]?.name, 'read_file')
    assert.equal(live[1]?.name, 'write_file')
    assert.equal((live[1]?.arguments as { content?: string }).content, 'const x = { a: 1 };')

    const formatted = formatMcpResults([
      { mcp_action: 'result', name: 'read_file', status: 'success', output: '1: hi' }
    ])
    assert.match(formatted, /```json/)
    assert.match(formatted, /"mcp_action": "result"/)

    const arrRes = parseMcpToolCalls('[{"mcp_action":"call","name":"a","purpose":"b","arguments":{}}]')
    assert.equal(arrRes.errors.length, 1)

    const extraRes = parseMcpToolCalls(
      '```json\n{"mcp_action":"call","name":"a","purpose":"b","arguments":{},"extra":1}\n```'
    )
    assert.equal(extraRes.errors.length, 1)
  })
})

describe('unified-diff & exact edits', () => {
  it('applies exact edits, replaceAll, and detects missing or ambiguous text', () => {
    const ok = applyExactEdits('const a = 1;\nconst b = 1;\n', [
      { oldText: 'const a = 1;', newText: 'const a = 2;' }
    ])
    assert.equal(ok.ok, true)
    assert.equal(ok.content, 'const a = 2;\nconst b = 1;\n')

    const ambig = applyExactEdits('foo\nfoo\n', [{ oldText: 'foo', newText: 'bar' }])
    assert.equal(ambig.ok, false)
    assert.match(ambig.error ?? '', /multiple/)

    const all = applyExactEdits('foo\nfoo\n', [{ oldText: 'foo', newText: 'bar', replaceAll: true }])
    assert.equal(all.ok, true)
    assert.equal(all.content, 'bar\nbar\n')
    assert.equal(all.appliedCount, 2)
  })

  it('applies unified diff @@ hunks cleanly', () => {
    const before = 'line1\nline2\nline3\nline4\n'
    const patch = [
      '@@ -1,3 +1,3 @@',
      ' line1',
      '-line2',
      '+lineTWO',
      ' line3'
    ].join('\n')
    const res = applyUnifiedDiffPatch(before, patch)
    assert.equal(res.ok, true)
    assert.equal(res.content, 'line1\nlineTWO\nline3\nline4\n')
  })
})

describe('ToolRegistry built-in tools & init-prompt', () => {
  it('executes read_file, search_files, search_code, edit_file (dryRun/stage/auto-apply), write_file, and execute_command', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'elixir-tool-engine-'))
    try {
      await mkdir(path.join(root, 'src'), { recursive: true })
      await writeFile(path.join(root, 'AGENTS.md'), '# Test Rules\nUse TypeScript.\n', 'utf8')
      await writeFile(path.join(root, '.env'), 'API_KEY=SECRET123\n', 'utf8')
      await writeFile(
        path.join(root, 'src', 'demo.ts'),
        'line1\nline2 NEEDLE ' + 'x'.repeat(200) + '\nline3\nline4\n',
        'utf8'
      )

      const registry = new ToolRegistry()
      const staging = new StagingQueue()
      const checkpoints = new CheckpointStore()
      const memory = new JsonFileMemoryStore()
      const stagedPaths: string[] = []

      const ctx = {
        rootDir: root,
        source: 'unit-test',
        editMode: 'stage' as const,
        staging,
        checkpoints,
        memory,
        onStagedPaths: (p: string[]) => stagedPaths.push(...p),
        resolveVirtualFile: async (vp: string) =>
          vp === '.elixir-forge/builtin-skills/demo/SKILL.md' ? '# Demo Skill' : null,
        executeCommand: async (inp: { command: string }) => `RAN:${inp.command}`
      }

      // read_file line range + line numbers
      const readRes = await registry.executeCall(
        {
          mcp_action: 'call',
          name: 'read_file',
          purpose: 'Read slice',
          arguments: { path: 'src/demo.ts', start_line: 3, end_line: 4, show_line_numbers: true }
        },
        ctx
      )
      assert.equal(readRes.status, 'success')
      assert.equal(readRes.output, '3: line3\n4: line4')

      // read_file virtual built-in skill
      const skillRes = await registry.executeCall(
        {
          mcp_action: 'call',
          name: 'read_file',
          purpose: 'Read skill',
          arguments: { path: '.elixir-forge/builtin-skills/demo/SKILL.md' }
        },
        ctx
      )
      assert.equal(skillRes.status, 'success')
      assert.equal(skillRes.output, '# Demo Skill')

      // read_file rejects sensitive & backslash escapes
      const envRes = await registry.executeCall(
        { mcp_action: 'call', name: 'read_file', purpose: 'Bad', arguments: { path: '.env' } },
        ctx
      )
      assert.equal(envRes.status, 'error')
      const slashRes = await registry.executeCall(
        { mcp_action: 'call', name: 'read_file', purpose: 'Bad', arguments: { path: 'src\\demo.ts' } },
        ctx
      )
      assert.equal(slashRes.status, 'error')

      // search_files glob
      const filesRes = await registry.executeCall(
        { mcp_action: 'call', name: 'search_files', purpose: 'Find ts', arguments: { query: '**/*.ts' } },
        ctx
      )
      assert.equal(filesRes.status, 'success')
      assert.equal(filesRes.output, 'src/demo.ts')

      // search_code regex + line cropping + skips .env
      const codeRes = await registry.executeCall(
        {
          mcp_action: 'call',
          name: 'search_code',
          purpose: 'Search needle',
          arguments: { query: 'NEEDLE|SECRET123', match: 'regex', max_line_chars: 80 }
        },
        ctx
      )
      assert.equal(codeRes.status, 'success')
      assert.match(codeRes.output ?? '', /^src\/demo\.ts:2:/)
      assert.equal((codeRes.output ?? '').includes('SECRET123'), false)

      // edit_file dryRun does not stage
      const dryRes = await registry.executeCall(
        {
          mcp_action: 'call',
          name: 'edit_file',
          purpose: 'Preview',
          arguments: {
            path: 'src/demo.ts',
            edits: [{ oldText: 'line3', newText: 'lineTHREE' }],
            dryRun: true
          }
        },
        ctx
      )
      assert.equal(dryRes.status, 'success')
      assert.match(dryRes.output ?? '', /\+lineTHREE/)
      assert.equal((await staging.list(root)).length, 0)

      // edit_file stage mode writes into StagingQueue
      const stageRes = await registry.executeCall(
        {
          mcp_action: 'call',
          name: 'edit_file',
          purpose: 'Stage edit',
          arguments: {
            path: 'src/demo.ts',
            edits: [{ oldText: 'line3', newText: 'lineTHREE' }]
          }
        },
        ctx
      )
      assert.equal(stageRes.status, 'success')
      assert.deepEqual(stagedPaths, ['src/demo.ts'])
      assert.match(await readFile(path.join(root, 'src', 'demo.ts'), 'utf8'), /line3/)

      // write_file auto-apply-checkpoint creates checkpoint and writes file
      const autoRes = await registry.executeCall(
        {
          mcp_action: 'call',
          name: 'write_file',
          purpose: 'Auto write',
          arguments: { path: 'src/new.ts', content: 'export const ok = true\n' }
        },
        { ...ctx, editMode: 'auto-apply-checkpoint' }
      )
      assert.equal(autoRes.status, 'success')
      assert.equal(await readFile(path.join(root, 'src', 'new.ts'), 'utf8'), 'export const ok = true\n')
      const cps = await checkpoints.list(root)
      assert.equal(cps.length, 1)

      // execute_command hook
      const cmdRes = await registry.executeCall(
        {
          mcp_action: 'call',
          name: 'execute_command',
          purpose: 'Test hook',
          arguments: { command: 'npm test' }
        },
        ctx
      )
      assert.equal(cmdRes.status, 'success')
      assert.equal(cmdRes.output, 'RAN:npm test')

      // buildInitPrompt includes AGENTS.md, structure, and Available Tools
      const initText = await buildInitPrompt({
        rootDir: root,
        tools: registry.listDescriptors({ attachFile: false, runInTerminal: false, terminalSession: false })
      })
      assert.match(initText, /# ElixirForge Tool Protocol/)
      assert.match(initText, /Use TypeScript\./)
      assert.match(initText, /"name": "edit_file"/)
      assert.equal(initText.includes('"name": "attach_file"'), false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
