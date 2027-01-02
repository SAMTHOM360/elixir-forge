import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, it } from 'node:test'
import { ElixirBrain, WasmRepoMapBuilder } from '../src/index.js'

const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('WASM AST RepoMap & symbolSha256', () => {
  it('extracts symbols across TS, TSX, JS, Python, Go, and Rust with zero native addons', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'eb-ast-multi-'))
    tempDirs.push(root)

    await mkdir(path.join(root, 'src'), { recursive: true })
    await mkdir(path.join(root, 'node_modules', 'pkg'), { recursive: true })
    await writeFile(path.join(root, '.env'), 'SECRET_KEY=topsecret\n', 'utf8')
    await writeFile(path.join(root, 'node_modules', 'pkg', 'index.js'), 'export const ignoreMe = 1\n', 'utf8')

    await writeFile(
      path.join(root, 'src', 'core.ts'),
      'export interface UserDto { id: string }\nexport function loadUser(id: string): UserDto { return { id } }\n',
      'utf8'
    )
    await writeFile(
      path.join(root, 'src', 'view.tsx'),
      "import { loadUser, type UserDto } from './core.js'\nexport function UserCard(props: { u: UserDto }) { return <div>{loadUser(props.u.id).id}</div> }\n",
      'utf8'
    )
    await writeFile(
      path.join(root, 'src', 'helper.js'),
      "import { loadUser } from './core.js'\nexport const runHelper = () => loadUser('1')\n",
      'utf8'
    )
    await writeFile(
      path.join(root, 'src', 'service.py'),
      'class Worker:\n    def execute(self, x):\n        return x\ndef _internal():\n    pass\n',
      'utf8'
    )
    await writeFile(
      path.join(root, 'src', 'server.go'),
      'package main\ntype Engine struct { Name string }\nfunc StartServer(e Engine) error { return nil }\nfunc privateFn() {}\n',
      'utf8'
    )
    await writeFile(
      path.join(root, 'src', 'lib.rs'),
      'pub struct Brain {}\npub fn boot() -> Brain { Brain {} }\nimpl Brain { pub fn ping(&self) -> bool { true } }\n',
      'utf8'
    )

    const outside = await mkdtemp(path.join(os.tmpdir(), 'eb-ast-out-'))
    tempDirs.push(outside)
    await writeFile(path.join(outside, 'leak.ts'), 'export const leaked = true\n', 'utf8')
    await symlink(path.join(outside, 'leak.ts'), path.join(root, 'src', 'leak-link.ts'))

    const builder = new WasmRepoMapBuilder(root)
    const res = await builder.build({ targetTokens: 2000 })

    assert.equal(res.filesIndexed, 6)
    assert.ok(res.estimatedTokens <= res.targetTokens + 1)
    assert.equal(res.markdown.includes('ignoreMe'), false)
    assert.equal(res.markdown.includes('leaked'), false)
    assert.equal(res.markdown.includes('SECRET_KEY'), false)

    // Core module imported by both view.tsx and helper.js should outrank leaf files.
    assert.equal(res.rankedFiles[0]?.file.relPath, 'src/core.ts')
    assert.ok((res.rankedFiles[0]?.inWeight ?? 0) >= 4)

    const byPath = new Map(res.rankedFiles.map((r) => [r.file.relPath, r.file]))
    assert.ok(byPath.get('src/core.ts')?.symbols.some((s) => s.name === 'UserDto' && s.exported))
    assert.ok(byPath.get('src/view.tsx')?.symbols.some((s) => s.name === 'UserCard' && s.exported))
    assert.ok(byPath.get('src/helper.js')?.symbols.some((s) => s.name === 'runHelper' && s.exported))
    assert.ok(byPath.get('src/service.py')?.symbols.some((s) => s.name === 'Worker.execute' && s.exported))
    assert.ok(byPath.get('src/server.go')?.symbols.some((s) => s.name === 'StartServer' && s.exported))
    assert.ok(byPath.get('src/lib.rs')?.symbols.some((s) => s.name === 'Brain.ping' && s.exported))

    // Second build with unchanged files should hit cache for all 6 files.
    const second = await builder.build({ targetTokens: 2000 })
    assert.equal(second.cacheHits, 6)
  })

  it('keeps symbolSha256 stable across comment/whitespace edits and wires into FileFreshnessIndex', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'eb-ast-hash-'))
    tempDirs.push(root)
    await mkdir(path.join(root, 'src'), { recursive: true })
    const filePath = path.join(root, 'src', 'api.ts')
    await writeFile(filePath, 'export function sum(a: number, b: number): number { return a + b }\n', 'utf8')

    const brain = new ElixirBrain({ workspaceRoot: root })
    await brain.open()
    const read1 = await brain.markFileRead('src/api.ts', { includeSymbolHash: true })
    assert.ok(read1.symbolSha256)

    // Comment-only & whitespace-only edit changes contentSha256 but NOT symbolSha256.
    await writeFile(
      filePath,
      '// Added documentation comment\n\nexport function sum(a: number, b: number): number {\n  return a + b\n}\n',
      'utf8'
    )
    const freshAfterComment = await brain.checkFileFreshness('src/api.ts')
    assert.equal(freshAfterComment.status, 'stale')
    const symAfterComment = await brain.computeSymbolSha256('src/api.ts')
    assert.equal(symAfterComment, read1.symbolSha256)

    // Signature edit MUST change symbolSha256.
    await writeFile(
      filePath,
      'export function sum(a: number, b: number, c: number): number { return a + b + c }\n',
      'utf8'
    )
    const symAfterSigChange = await brain.computeSymbolSha256('src/api.ts')
    assert.notEqual(symAfterSigChange, read1.symbolSha256)

    // Verify tight token budget caps RepoMap cleanly.
    const tiny = await brain.buildRepoMap({ targetTokens: 64 })
    assert.ok(tiny.estimatedTokens <= 64)
    brain.close()
  })
})
