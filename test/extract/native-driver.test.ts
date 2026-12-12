import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import * as nativeAst from '@typescript/native/ast'
import * as nativeFs from '@typescript/native/fs'
import * as nativeSync from '@typescript/native/sync'
import { afterAll, describe, expect, it } from 'vitest'
import { nodeFileSystem } from '../../src/cli/extract-node'
import { extract } from '../../src/extract'
import { staticExtractCrossFile } from '../../src/extract/analyze/pipeline'
import { collectBuilderNamesForFile } from '../../src/extract/analyze/type-aware-ids'
import { createNativeDriver } from '../../src/extract/compiler/native'
import { ExtractionError } from '../../src/extract/manifest'
import { createTestingSystem } from '../utils/vfs'

const sha256 = (body: string) => `sha256:${createHash('sha256').update(body).digest('hex')}`

const projectRoot = resolve(process.cwd())

// The native driver runs the real TypeScript 7.1 client API against the
// compiler's bundled server process; give the whole suite a generous budget.
describe('native driver (TypeScript 7.1 sync API)', { timeout: 120_000 }, () => {
  const driver = createNativeDriver(nativeSync, nativeAst, nativeFs)
  afterAll(() => {
    driver.disposeServer()
  })

  function makeFixture() {
    const baseDir = '/vfs/native'
    const files: Record<string, string> = {
      [`${baseDir}/tsconfig.json`]: JSON.stringify({
        compilerOptions: {
          target: 'esnext',
          module: 'esnext',
          moduleResolution: 'bundler',
          strict: true,
          // TS 7: no baseUrl — paths targets are tsconfig-directory-relative
          // (absolute here since the gazania source lives in the repo, not
          // in the vfs fixture tree)
          paths: {
            gazania: [`${projectRoot}/src/index.ts`],
          },
        },
        files: ['src/fragments/user.ts', 'src/query.ts'],
      }),
      [`${baseDir}/src/fragments/user.ts`]:
        `import { gazania } from 'gazania'
export const userPartial = gazania.partial('UserFields')
  .on('User')
  .select($ => $.select(['id', 'name']))`,
      [`${baseDir}/src/query.ts`]:
        `import { gazania } from 'gazania'
import { userPartial } from './fragments/user'
const doc = gazania.query('GetUser')
  .select($ => $.select([{
    user: $ => $.select([
      ...userPartial({}),
    ]),
  }]))`,
    }
    return { baseDir, files }
  }

  it('parses a tsconfig through the compiler server', () => {
    const { baseDir, files } = makeFixture()
    const system = createTestingSystem(files)
    const parsed = driver.parseTSConfig(`${baseDir}/tsconfig.json`, system)
    expect(parsed.fileNames).toEqual([
      `${baseDir}/src/fragments/user.ts`,
      `${baseDir}/src/query.ts`,
    ])
  })

  it('resolves module specifiers through the vfs', () => {
    const { baseDir, files } = makeFixture()
    const system = createTestingSystem(files)
    const parsed = driver.parseTSConfig(`${baseDir}/tsconfig.json`, system)
    const resolver = driver.createModuleResolver(parsed, system)
    expect(resolver.resolve('./fragments/user', `${baseDir}/src/query.ts`))
      .toBe(`${baseDir}/src/fragments/user.ts`)
    expect(resolver.resolve('./missing', `${baseDir}/src/query.ts`))
      .toBeUndefined()
  })

  it('detects gazania builders through the native checker', () => {
    const { baseDir, files } = makeFixture()
    const system = createTestingSystem(files)
    const parsed = driver.parseTSConfig(`${baseDir}/tsconfig.json`, system)
    const program = driver.createTypeCheckerProgram(parsed, system)
    const result = collectBuilderNamesForFile(program, `${baseDir}/src/fragments/user.ts`)
    expect(result.builderNames).toContain('gazania')
  })

  it('extracts a cross-file partial end-to-end', () => {
    const { baseDir, files } = makeFixture()
    const system = createTestingSystem(files)
    const parsed = driver.parseTSConfig(`${baseDir}/tsconfig.json`, system)
    const { manifest } = staticExtractCrossFile(
      [`${baseDir}/src/fragments/user.ts`, `${baseDir}/src/query.ts`],
      { tsconfig: parsed, driver, hash: sha256, system },
    )
    expect(manifest.operations).toHaveProperty('GetUser')
    expect(manifest.operations.GetUser!.body).toContain('...UserFields')
    expect(manifest.operations.GetUser!.body).toContain('id')
    expect(manifest.operations.GetUser!.body).toContain('name')
  })
})

/**
 * Count compiler-server closes. `API.prototype.close` is a getter whose
 * value is cached as an own instance property on first access, so the
 * interception replaces the getter and wraps its one-shot value.
 */
function interceptApiClose(): { count: () => number, restore: () => void } {
  const descriptor = Object.getOwnPropertyDescriptor(nativeSync.API.prototype, 'close')
  if (!descriptor || typeof descriptor.get !== 'function') {
    throw new Error('native sync API.close is not a prototype getter')
  }
  const original = descriptor.get
  const wrappers = new WeakMap<object, () => void>()
  let calls = 0
  Object.defineProperty(nativeSync.API.prototype, 'close', {
    configurable: true,
    get(this: object) {
      let wrapped = wrappers.get(this)
      if (!wrapped) {
        const close: () => void = original.call(this)
        wrapped = () => {
          calls++
          close()
        }
        wrappers.set(this, wrapped)
      }
      return wrapped
    },
  })
  return {
    count: () => calls,
    restore: () => {
      Object.defineProperty(nativeSync.API.prototype, 'close', descriptor)
    },
  }
}

/** Real-file fixture under the repo root so mapper packages and `gazania` resolve. */
function makeRealFixtureDir(queryBody: string): string {
  const dir = mkdtempSync(join(projectRoot, `.gazania-native-lifecycle-${randomUUID()}`))
  mkdirSync(join(dir, 'src'), { recursive: true })
  writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify({
    compilerOptions: {
      target: 'esnext',
      module: 'esnext',
      moduleResolution: 'bundler',
      strict: true,
      paths: { gazania: [join(projectRoot, 'src', 'index.ts')] },
    },
    include: ['src'],
  }))
  writeFileSync(
    join(dir, 'src', 'query.ts'),
    `import { gazania } from 'gazania'\nexport const GetUser = gazania.query('GetUser')\n  .select(${queryBody})`,
  )
  return dir
}

describe('extract() compiler-server lifecycle', { timeout: 120_000 }, () => {
  it('closes the compiler server after a successful extraction', async () => {
    const close = interceptApiClose()
    const dir = makeRealFixtureDir(`$ => $.select(['id'])`)
    try {
      const { manifest } = await extract({
        dir: join(dir, 'src'),
        include: '**/*.ts',
        hash: sha256,
        tsconfig: join(dir, 'tsconfig.json'),
        fs: nodeFileSystem,
      })
      expect(manifest.operations).toHaveProperty('GetUser')
      expect(close.count()).toBe(1)
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
      close.restore()
    }
  })

  it('closes the compiler server when extraction reports skipped extractions', async () => {
    const close = interceptApiClose()
    const dir = makeRealFixtureDir(`$ => $.select([...missing({})])`)
    try {
      await expect(extract({
        dir: join(dir, 'src'),
        include: '**/*.ts',
        hash: sha256,
        tsconfig: join(dir, 'tsconfig.json'),
        fs: nodeFileSystem,
      })).rejects.toThrow(ExtractionError)
      expect(close.count()).toBe(1)
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
      close.restore()
    }
  })

  it('releases base snapshots when updating into a program snapshot', () => {
    const driver = createNativeDriver(nativeSync, nativeAst, nativeFs)
    try {
      const baseDir = '/vfs/native-snapshot-leak'
      const system = createTestingSystem({
        [`${baseDir}/tsconfig.json`]: JSON.stringify({
          compilerOptions: {
            target: 'esnext',
            module: 'esnext',
            moduleResolution: 'bundler',
            strict: true,
            paths: { gazania: [`${projectRoot}/src/index.ts`] },
          },
          include: ['src'],
        }),
        [`${baseDir}/src/query.ts`]: `import { gazania } from 'gazania'\nexport const Q = gazania.query('Q').select($ => $.select(['id']))`,
      })

      for (let i = 0; i < 2; i++) {
        const parsed = driver.parseTSConfig(`${baseDir}/tsconfig.json`, system)
        const program = driver.createTypeCheckerProgram(parsed, system)
        program.dispose()
      }

      const api = (driver as unknown as { api?: { activeSnapshots?: Set<unknown> } }).api
      expect(api?.activeSnapshots?.size).toBe(0)
    }
    finally {
      driver.disposeServer()
    }
  })
})

describe('minimal ExtractFS and extended tsconfig support', { timeout: 120_000 }, () => {
  it('extracts cross-file partials using a minimal in-memory ExtractFS (no directoryExists/getDirectories)', async () => {
    const baseDir = '/vfs/minimal-fs'
    const files = new Map<string, string>([
      [`${baseDir}/tsconfig.json`, JSON.stringify({
        compilerOptions: {
          target: 'esnext',
          module: 'esnext',
          moduleResolution: 'bundler',
          strict: true,
          paths: { gazania: [`${projectRoot}/src/index.ts`] },
        },
        include: ['src'],
      })],
      [`${baseDir}/src/fragments/user.ts`, `import { gazania } from 'gazania'
export const userPartial = gazania.partial('UserFields')
  .on('User')
  .select($ => $.select(['id', 'name']))`],
      [`${baseDir}/src/query.ts`, `import { gazania } from 'gazania'
import { userPartial } from './fragments/user'
export const GetUser = gazania.query('GetUser')
  .select($ => $.select([{
    user: $ => $.select([...userPartial({})]),
  }]))`],
    ])

    const minimalFS = {
      readFile: (path: string) => files.get(path) ?? nodeFileSystem.readFile(path),
      fileExists: (path: string) => files.has(path) || (nodeFileSystem.fileExists?.(path) ?? false),
      readDirectory: (dir: string, extensions?: readonly string[]) => {
        const prefix = dir.endsWith('/') ? dir : `${dir}/`
        return [...files.keys()].filter(k =>
          k.startsWith(prefix) && (!extensions || extensions.some(ext => k.endsWith(ext))),
        )
      },
    }

    const { manifest, skipped } = await extract({
      dir: `${baseDir}/src`,
      hash: sha256,
      tsconfig: `${baseDir}/tsconfig.json`,
      fs: minimalFS,
    })

    expect(skipped).toEqual([])
    expect(manifest.operations).toHaveProperty('GetUser')
    expect(manifest.operations.GetUser!.body).toContain('...UserFields')
  })

  it('extracts CLI fixture (including .vue via vize) with a minimal ExtractFS wrapper', async () => {
    const fixtureDir = join(projectRoot, 'test', 'cli', 'extract', 'fixture')
    const minimalNodeFS = {
      readFile: (path: string) => nodeFileSystem.readFile(path),
      fileExists: (path: string) => nodeFileSystem.fileExists?.(path) ?? false,
      readDirectory: (
        path: string,
        extensions?: readonly string[],
        excludes?: readonly string[],
        includes?: readonly string[],
        depth?: number,
      ) => nodeFileSystem.readDirectory(path, extensions, excludes, includes, depth),
    }

    const { manifest, skipped } = await extract({
      dir: join(fixtureDir, 'src'),
      hash: sha256,
      tsconfig: join(fixtureDir, 'tsconfig.json'),
      fs: minimalNodeFS,
    })

    expect(skipped).toEqual([])
    expect(manifest.operations).toHaveProperty('GetUsersWithFragment')
    expect(manifest.operations).toHaveProperty('GetUsers_Vue')
    expect(manifest.operations).toHaveProperty('GetUsersWithFragment_Vue')
  })

  it('discovers contentMappers inherited via tsconfig extends', async () => {
    const dir = mkdtempSync(join(projectRoot, `.gazania-extends-mapper-${randomUUID()}`))
    try {
      mkdirSync(join(dir, 'src'), { recursive: true })
      writeFileSync(join(dir, 'tsconfig.base.json'), JSON.stringify({
        compilerOptions: {
          target: 'esnext',
          module: 'esnext',
          moduleResolution: 'bundler',
          strict: true,
        },
        contentMappers: [{ package: 'vize', extensions: ['.vue'] }],
      }))
      writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify({
        extends: './tsconfig.base.json',
        compilerOptions: {
          paths: { gazania: [join(projectRoot, 'src', 'index.ts')] },
        },
        include: ['src'],
      }))
      writeFileSync(join(dir, 'src', 'user.vue'), `<script lang="ts">
import { gazania } from 'gazania'
export const userPartial = gazania.partial('ExtendedVueFields')
  .on('User')
  .select($ => $.select(['id', 'name']))
</script>
<template><div /></template>
`)
      writeFileSync(join(dir, 'src', 'query.ts'), `import { gazania } from 'gazania'
import { userPartial } from './user.vue'
export const GetUser = gazania.query('GetUser')
  .select($ => $.select([...userPartial({})]))
`)

      const { manifest, skipped } = await extract({
        dir: join(dir, 'src'),
        hash: sha256,
        tsconfig: join(dir, 'tsconfig.json'),
        fs: nodeFileSystem,
      })

      expect(skipped).toEqual([])
      expect(manifest.operations.GetUser?.body).toContain('...ExtendedVueFields')
      expect(manifest.fragments.ExtendedVueFields?.locs[0]?.file).toMatch(/user\.vue$/)
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
