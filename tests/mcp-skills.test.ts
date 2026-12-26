import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { buildInitPrompt } from '../src/core/init-prompt'
import {
  HttpMcpConnection,
  McpClientManager,
  McpValidationError,
  StdioMcpConnection,
  validateMcpServerConfig
} from '../src/core/mcp-client'
import {
  loadSkills,
  parseSkillFrontmatter,
  resolveBuiltinSkillFile
} from '../src/core/skills-loader'
import { ToolRegistry } from '../src/core/tool-registry'

describe('skills-loader', () => {
  it('parses YAML frontmatter cleanly and resolves built-in skills safely', () => {
    const meta = parseSkillFrontmatter(
      '---\r\nname: "my-skill"\r\ndescription: \'Helpful guide\'\r\n---\r\n# Body\r\n'
    )
    assert.deepEqual(meta, { name: 'my-skill', description: 'Helpful guide' })
    assert.deepEqual(parseSkillFrontmatter('# No frontmatter'), {})

    const builtin = resolveBuiltinSkillFile('.elixir-forge/builtin-skills/elixir-handoff/SKILL.md')
    assert.ok(builtin && builtin.includes('Handoff Workflow'))
    assert.equal(resolveBuiltinSkillFile('.elixir-forge/builtin-skills/../secret/SKILL.md'), null)
    assert.equal(resolveBuiltinSkillFile('.elixir-forge\\builtin-skills\\elixir-handoff\\SKILL.md'), null)
  })

  it('scans .agents/skills and .codex/skills, overrides matching built-in name, and wires into init-prompt + read_file', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'elixir-skills-test-'))
    try {
      await mkdir(path.join(root, '.agents', 'skills', 'release-check'), { recursive: true })
      await mkdir(path.join(root, '.codex', 'skills', 'elixir-handoff'), { recursive: true })
      await writeFile(
        path.join(root, '.agents', 'skills', 'release-check', 'SKILL.md'),
        '---\nname: release-check\ndescription: Verify release checklist\n---\n# Release\n',
        'utf8'
      )
      await writeFile(
        path.join(root, '.codex', 'skills', 'elixir-handoff', 'SKILL.md'),
        '---\nname: elixir-handoff\ndescription: Custom workspace handoff override\n---\n# Override\n',
        'utf8'
      )

      const skills = await loadSkills(root)
      const relSkill = skills.find((s) => s.name === 'release-check')
      assert.ok(relSkill)
      assert.equal(relSkill.source, 'workspace')
      assert.equal(relSkill.skillFilePath, '.agents/skills/release-check/SKILL.md')

      const handoff = skills.find((s) => s.name === 'elixir-handoff')
      assert.ok(handoff)
      assert.equal(handoff.source, 'workspace')
      assert.equal(handoff.description, 'Custom workspace handoff override')

      const diffSafety = skills.find((s) => s.name === 'elixir-diff-safety')
      assert.ok(diffSafety)
      assert.equal(diffSafety.source, 'builtin')

      const initText = await buildInitPrompt({ rootDir: root, tools: [], skills })
      assert.match(initText, /# Available Skills/)
      assert.match(initText, /release-check/)

      const registry = new ToolRegistry()
      const readRes = await registry.executeCall(
        {
          mcp_action: 'call',
          name: 'read_file',
          purpose: 'Read built-in skill',
          arguments: { path: diffSafety.skillFilePath }
        },
        {
          rootDir: root,
          source: 'unit-test',
          resolveVirtualFile: async (vp) => resolveBuiltinSkillFile(vp)
        }
      )
      assert.equal(readRes.status, 'success')
      assert.match(readRes.output ?? '', /Diff Safety Workflow/)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('mcp-client validation & transports', () => {
  it('validates MCP server configs and blocks reserved legacy server IDs', () => {
    const stdio = validateMcpServerConfig({
      id: 'demo-stdio',
      name: 'Demo',
      transport: 'stdio',
      enabled: true,
      command: 'node',
      args: ['server.js']
    })
    assert.equal(stdio.requireApproval, true)
    assert.equal(stdio.id, 'demo-stdio')

    assert.throws(
      () => validateMcpServerConfig({ id: 'filesystem', transport: 'stdio', command: 'node' }),
      McpValidationError
    )
    assert.throws(
      () => validateMcpServerConfig({ id: 'command', transport: 'stdio', command: 'node' }),
      McpValidationError
    )
    assert.throws(
      () => validateMcpServerConfig({ id: 'bad-url', transport: 'http', url: 'ftp://example.com' }),
      McpValidationError
    )
  })

  it('talks JSON-RPC 2.0 over stdio and registers namespaced tools into ToolRegistry', async () => {
    const mockServerCode = `
      let buf = '';
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', (chunk) => {
        buf += chunk;
        const lines = buf.split(/\\r?\\n/);
        buf = lines.pop() || '';
        for (const line of lines) {
          if (!line.trim()) continue;
          const msg = JSON.parse(line);
          if (msg.method === 'initialize') {
            process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2024-11-05', capabilities: {} } }) + '\\n');
          } else if (msg.method === 'tools/list') {
            process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { tools: [
              { name: 'ping', description: 'Read-only ping', inputSchema: { type: 'object', properties: { msg: { type: 'string' } } }, annotations: { readOnlyHint: true } },
              { name: 'mutate', description: 'Mutating op', inputSchema: { type: 'object', properties: {} } }
            ] } }) + '\\n');
          } else if (msg.method === 'tools/call') {
            process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: 'PONG:' + (msg.params.arguments.msg || '') }] } }) + '\\n');
          }
        }
      });
    `

    const cfg = validateMcpServerConfig({
      id: 'mock-stdio',
      name: 'Mock Stdio',
      transport: 'stdio',
      enabled: true,
      command: process.execPath,
      args: ['-e', mockServerCode],
      requireApproval: true
    })

    const conn = new StdioMcpConnection(cfg)
    await conn.initialize()
    const tools = await conn.listTools()
    assert.equal(tools.length, 2)
    assert.equal(await conn.callTool('ping', { msg: 'hi' }), 'PONG:hi')
    await conn.close()

    const manager = new McpClientManager()
    const registry = new ToolRegistry()
    try {
      const statuses = await manager.syncServers([cfg], registry)
      assert.equal(statuses[0]?.status, 'connected')
      assert.equal(statuses[0]?.toolCount, 2)
      assert.equal(manager.isToolApprovalRequired('mock-stdio:ping'), false)
      assert.equal(manager.isToolApprovalRequired('mock-stdio:mutate'), true)

      const callRes = await registry.executeCall(
        {
          mcp_action: 'call',
          name: 'mock-stdio:ping',
          purpose: 'Test stdio tool',
          arguments: { msg: 'world' }
        },
        { rootDir: null, source: 'unit-test' }
      )
      assert.equal(callRes.status, 'success')
      assert.equal(callRes.output, 'PONG:world')

      // Disable removes tool from registry
      await manager.syncServers([{ ...cfg, enabled: false }], registry)
      const afterDisable = await registry.executeCall(
        { mcp_action: 'call', name: 'mock-stdio:ping', purpose: 'Gone', arguments: {} },
        { rootDir: null, source: 'unit-test' }
      )
      assert.equal(afterDisable.status, 'error')
    } finally {
      await manager.disposeAll()
    }
  })

  it('talks JSON-RPC 2.0 over HTTP and SSE responses', async () => {
    let sseMode = false
    let lastAuth = ''
    const server = http.createServer((req, res) => {
      lastAuth = String(req.headers['authorization'] ?? '')
      let body = ''
      req.on('data', (c) => (body += String(c)))
      req.on('end', () => {
        const msg = JSON.parse(body || '{}') as { id?: number; method?: string; params?: { arguments?: { q?: string } } }
        if (msg.method === 'notifications/initialized') {
          res.writeHead(204)
          res.end()
          return
        }
        const payload =
          msg.method === 'initialize'
            ? { jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2024-11-05' } }
            : msg.method === 'tools/list'
              ? { jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 'echo', inputSchema: { type: 'object' } }] } }
              : { jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: `ECHO:${msg.params?.arguments?.q ?? ''}` }] } }
        if (sseMode) {
          res.writeHead(200, { 'Content-Type': 'text/event-stream', 'mcp-session-id': 'sid-1' })
          res.end(`event: message\ndata: ${JSON.stringify(payload)}\n\n`)
        } else {
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify(payload))
        }
      })
    })

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const addr = server.address()
      assert.ok(addr && typeof addr === 'object')
      const url = `http://127.0.0.1:${addr.port}/mcp`

      const httpConn = new HttpMcpConnection(
        validateMcpServerConfig({
          id: 'mock-http',
          name: 'Mock HTTP',
          transport: 'http',
          enabled: true,
          url,
          headers: { Authorization: 'Bearer secret-token' }
        })
      )
      await httpConn.initialize()
      assert.equal(lastAuth, 'Bearer secret-token')
      assert.equal((await httpConn.listTools()).length, 1)
      assert.equal(await httpConn.callTool('echo', { q: 'json' }), 'ECHO:json')

      sseMode = true
      assert.equal(await httpConn.callTool('echo', { q: 'sse' }), 'ECHO:sse')
      await httpConn.close()
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
})
