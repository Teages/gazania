/**
 * `nodeFileSystem.readDirectory` must match `ts.System.readDirectory`
 * semantics: glob `includes`, glob `excludes` (pruning whole directories),
 * `depth` limits, and extension filtering. Drivers and `parseTSConfig` rely
 * on this contract for program scoping.
 */
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
// Dev-dependency TypeScript (6.x) provides the reference `ts.sys` implementation;
// gazania itself runs on the TypeScript 7.1 native driver.
import ts from 'typescript'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { nodeFileSystem } from '../../src/cli/extract-node'
import { loadCompiler } from '../../src/extract/compiler'

const driver = await loadCompiler()

afterAll(() => {
  driver.disposeServer()
})

const repoRoot = resolve(process.cwd())

function makeTree(): string {
  const root = mkdtempSync(join(repoRoot, `.gazania-read-dir-${randomUUID()}`))
  for (const rel of [
    'src/a.ts',
    'src/b.tsx',
    'src/nested/c.ts',
    'src/deep/d.ts',
    'src/node_modules/e.ts',
    'other/unrelated.ts',
    'node_modules/pkg/f.ts',
    '.git/config',
    '.hidden.ts',
    'README.md',
  ]) {
    const file = join(root, rel)
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, 'export const x = 1')
  }
  return root
}

describe('nodeFileSystem.readDirectory (ts.sys semantics)', () => {
  let root: string

  afterEach(() => {
    if (root) {
      rmSync(root, { recursive: true, force: true })
    }
  })

  /** Both implementations must agree as a set; order is not part of the contract. */
  function expectSameAsTsSys(extensions: readonly string[] | undefined, excludes?: readonly string[], includes?: readonly string[], depth?: number): void {
    const node = nodeFileSystem.readDirectory(root, extensions, excludes, includes, depth)
    const reference = ts.sys.readDirectory(root, extensions?.slice(), excludes?.slice(), includes?.slice(), depth)
    expect([...node].sort()).toEqual([...(reference ?? [])].sort())
  }

  it('matches ts.sys without includes (recursive extension scan)', () => {
    root = makeTree()
    expectSameAsTsSys(['.ts', '.tsx'], ['node_modules', '.git'])
  })

  it('matches ts.sys with glob includes (`src/**/*.ts`)', () => {
    root = makeTree()
    expectSameAsTsSys(['.ts'], undefined, ['src/**/*.ts'])
    expectSameAsTsSys(['.ts'], undefined, ['src/**/*.ts'], undefined)
  })

  it('matches ts.sys with a directory include (implicit glob)', () => {
    root = makeTree()
    expectSameAsTsSys(['.ts'], undefined, ['src'])
  })

  it('matches ts.sys with single-character wildcards', () => {
    root = makeTree()
    expectSameAsTsSys(['.ts'], undefined, ['src/?.ts'])
  })

  it('matches ts.sys with a depth limit', () => {
    root = makeTree()
    expectSameAsTsSys(['.ts'], ['node_modules', '.git'], undefined, 1)
  })

  it('matches ts.sys without extensions (all files)', () => {
    root = makeTree()
    expectSameAsTsSys(undefined, ['node_modules', '.git'])
  })

  it('keeps out-of-scope files out of a configured program (regression)', () => {
    // Driver-side tsconfig parsing over nodeFileSystem previously ignored
    // tsconfig `include` globs and surfaced unrelated files in fileNames.
    root = makeTree()
    writeFileSync(join(root, 'tsconfig.json'), JSON.stringify({
      compilerOptions: { target: 'esnext', module: 'esnext', moduleResolution: 'bundler' },
      include: ['src/**/*.ts'],
    }))
    const parsed = driver.parseTSConfig(join(root, 'tsconfig.json'), nodeFileSystem)
    expect(parsed.fileNames).toContain(join(root, 'src/a.ts'))
    expect(parsed.fileNames).not.toContain(join(root, 'other/unrelated.ts'))
    expect(parsed.fileNames).not.toContain(join(root, 'src/b.tsx'))
  })
})
