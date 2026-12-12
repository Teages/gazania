/**
 * Content mapper integration (TypeScript 7.1 native driver).
 *
 * The tsconfig registers the community Vue toolchain "vize" as a content
 * mapper (`contentMappers: [{ package: "vize", extensions: [".vue"] }]`).
 * The native server loads the tsconfig as a configured project
 * (createSnapshot `openProjects`), spawns the mapper process, and the
 * program carries mapper-produced virtual content for `.vue` files at
 * their original paths. No local Vue SFC compiler or virtual-file proxy
 * participates: `.vue` fragments must type-check and resolve exactly like
 * `.ts` ones.
 *
 * The fixture is created under the repo root so the mapper package
 * (`vize`) resolves from the repo's node_modules.
 */
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { nodeFileSystem } from '../../src/cli/extract-node'
import { extract } from '../../src/extract'
import { loadCompiler } from '../../src/extract/compiler'

const sha256 = (body: string) => `sha256:${createHash('sha256').update(body).digest('hex')}`
const repoRoot = resolve(process.cwd())

describe('content mapper extraction (vize via tsconfig contentMappers)', { timeout: 120_000 }, () => {
  const dir = mkdtempSync(join(repoRoot, `.gazania-content-mapper-${randomUUID()}`))

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  mkdirSync(join(dir, 'src'), { recursive: true })
  writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify({
    compilerOptions: {
      target: 'esnext',
      module: 'esnext',
      moduleResolution: 'bundler',
      strict: true,
      paths: {
        gazania: [`${repoRoot}/src/index.ts`],
      },
    },
    include: ['src'],
    contentMappers: [
      {
        package: 'vize',
        extensions: ['.vue'],
      },
    ],
  }))
  // Partial defined inside a Vue SFC, consumed by a plain .ts query file.
  // A plain (non-setup) script block keeps the declaration at module scope,
  // which is what mapper-produced virtual content exposes to importers.
  writeFileSync(join(dir, 'src', 'user.vue'), `<script lang="ts">
import { gazania } from 'gazania'
export const userPartial = gazania.partial('UserFields')
  .on('User')
  .select($ => $.select(['id', 'name']))
</script>
<template><div /></template>
`)
  writeFileSync(join(dir, 'src', 'query.ts'), `import { gazania } from 'gazania'
import { userPartial } from './user.vue'
export const GetUser = gazania.query('GetUser')
  .select($ => $.select([
    ...userPartial({}),
    'status',
  ]))
`)

  it('extracts cross-file partials from mapper-provided .vue content', async () => {
    const compiler = await loadCompiler()
    expect(compiler).toBeDefined()
    // Passing the tsconfig path lets the native driver detect `contentMappers`
    // and load the project server-side; `include` is omitted to verify mapper
    // extensions are discovered automatically.
    const { manifest, skipped } = await extract({
      dir: join(dir, 'src'),
      hash: sha256,
      tsconfig: join(dir, 'tsconfig.json'),
      fs: nodeFileSystem,
    })

    expect(skipped).toEqual([])

    const query = manifest.operations.GetUser
    expect(query).toBeDefined()
    expect(query.body).toContain('query GetUser')
    expect(query.body).toContain('...UserFields')
    expect(query.body).toContain('status')
    expect(query.locs[0]!.file).toMatch(/query\.ts$/)
    // `export const GetUser = gazania.query('GetUser')` is on line 3 of query.ts
    expect(query.locs[0]!.start.line).toBe(3)

    const fragment = manifest.fragments.UserFields
    expect(fragment).toBeDefined()
    expect(fragment.body).toContain('fragment UserFields on User')
    // The fragment was authored in the SFC; the manifest must attribute it
    // to the .vue file, not a virtual proxy.
    expect(fragment.locs[0]!.file).toMatch(/user\.vue$/)
    // Line numbers are span-mapped from the mapper-produced virtual text
    // back to the original file — the chain starts on line 3 of the .vue.
    expect(fragment.locs[0]!.start.line).toBe(3)
  })
})
