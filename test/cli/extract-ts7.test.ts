/**
 * CLI extraction under TypeScript 7.1+.
 *
 * Covers both:
 * 1. In-process `runExtract()` in the compatibility install shape (`typescript`
 *    mocked to the native package, no `ts.sys`).
 * 2. A fully isolated child process in `tmpdir()` whose `node_modules` contains
 *    ONLY `typescript` 7.1 (no TS 6, no `@typescript/native`), `gazania` (copied
 *    from `dist/`), `graphql`, `oxc-parser`, and `vize` — proving the published
 *    CLI + extract + `.graphqls` content mapper + `.vue` content mapper all run
 *    end to end on pure TypeScript 7.1.
 */
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runExtract } from '../../src/cli/extract'
import { computeSchemaSourceHash } from '../../src/lib/schema-hash'

vi.mock('typescript', async () => await import('@typescript/native'))

const repoRoot = resolve(process.cwd())
const built = existsSync(join(repoRoot, 'dist', 'cli', 'index.mjs'))

describe('runExtract under TypeScript 7 (native compiler)', { timeout: 120_000 }, () => {
  let dir: string

  afterEach(() => {
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('extracts operations by passing the tsconfig path to extract()', async () => {
    dir = mkdtempSync(join(repoRoot, `.gazania-ts7-cli-${randomUUID()}`))
    mkdirSync(join(dir, 'src'), { recursive: true })
    writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify({
      compilerOptions: {
        target: 'esnext',
        module: 'esnext',
        moduleResolution: 'bundler',
        strict: true,
        // TS 7: no baseUrl — paths targets resolve against the tsconfig dir
        paths: {
          gazania: [
            join(repoRoot, 'src', 'index.ts'),
          ],
        },
      },
      include: ['src'],
    }))
    writeFileSync(
      join(dir, 'src', 'query.js'),
      `import { gazania } from 'gazania'\nconst doc = gazania.query('Ts7Query').select($ => $.select(['id']))`,
    )

    await runExtract({
      dir: 'src',
      output: 'manifest.json',
      include: '**/*.{ts,tsx,js,jsx}',
      algorithm: 'sha256',
      silent: true,
      cwd: dir,
      tsconfig: 'tsconfig.json',
    })

    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf-8'))
    expect(manifest.operations).toHaveProperty('Ts7Query')
  })

  it.skipIf(!built)('runs built CLI end-to-end in an isolated pure TypeScript 7.1 project (no TS 6)', async () => {
    dir = mkdtempSync(join(tmpdir(), `gazania-pure-ts7-${randomUUID()}-`))
    const nodeModules = join(dir, 'node_modules')
    const gazaniaPkgDir = join(nodeModules, 'gazania')
    mkdirSync(join(dir, 'src'), { recursive: true })
    mkdirSync(gazaniaPkgDir, { recursive: true })

    // Copy built package so Node ESM resolves `typescript/sync`, `oxc-parser`,
    // and `graphql` strictly from the isolated project's node_modules.
    cpSync(join(repoRoot, 'dist'), join(gazaniaPkgDir, 'dist'), { recursive: true })
    copyFileSync(join(repoRoot, 'package.json'), join(gazaniaPkgDir, 'package.json'))

    const linkType = process.platform === 'win32'
      ? 'junction'
      : 'dir'
    // `typescript` points ONLY to 7.1 native (no TS 6, no `@typescript/native`).
    symlinkSync(realpathSync(join(repoRoot, 'node_modules', '@typescript', 'native')), join(nodeModules, 'typescript'), linkType)
    symlinkSync(realpathSync(join(repoRoot, 'node_modules', 'graphql')), join(nodeModules, 'graphql'), linkType)
    symlinkSync(realpathSync(join(repoRoot, 'node_modules', 'oxc-parser')), join(nodeModules, 'oxc-parser'), linkType)
    symlinkSync(realpathSync(join(repoRoot, 'node_modules', 'vize')), join(nodeModules, 'vize'), linkType)

    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'pure-ts7-fixture', type: 'module' }))
    writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify({
      compilerOptions: {
        target: 'esnext',
        module: 'esnext',
        moduleResolution: 'bundler',
        strict: true,
        noEmit: true,
      },
      include: ['src'],
      contentMappers: [
        {
          package: 'gazania',
          extensions: ['.graphqls'],
        },
        {
          package: 'vize',
          extensions: ['.vue'],
        },
      ],
    }))
    const sdl = `
type Query {
  user(id: ID!): User
}

type User {
  id: ID!
  name: String!
}
`
    writeFileSync(join(dir, 'src', 'schema.graphqls'), sdl)
    writeFileSync(join(dir, 'src', 'client.ts'), `import type { Schema } from './schema.graphqls'
import { createGazania } from 'gazania'

export const gazania = createGazania({} as Schema)
`)
    writeFileSync(join(dir, 'src', 'user.vue'), `<script lang="ts">
import { gazania } from './client'
export const userPartial = gazania.partial('PureTs7UserFields')
  .on('User')
  .select($ => $.select(['id', 'name']))
</script>
<template><div /></template>
`)
    writeFileSync(join(dir, 'src', 'query.ts'), `import { gazania } from './client'
import { userPartial } from './user.vue'

export const GetUser = gazania.query('GetPureTs7User')
  .vars({ id: 'ID!' })
  .select(($, vars) => $.select([{
    user: $ => $.args({ id: vars.id }).select([...userPartial({})]),
  }]))
`)

    execFileSync(
      process.execPath,
      [
        join(gazaniaPkgDir, 'dist', 'cli', 'index.mjs'),
        'extract',
        '--dir',
        'src',
        '--output',
        'manifest.json',
        '--tsconfig',
        'tsconfig.json',
        '--schema',
        'src/schema.graphqls',
        '--silent',
      ],
      { cwd: dir, stdio: 'pipe' },
    )

    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf-8'))
    const expectedSchemaHash = await computeSchemaSourceHash(sdl)
    expect(manifest.operations).toHaveProperty('GetPureTs7User')
    expect(manifest.operations.GetPureTs7User.body).toContain('...PureTs7UserFields')
    expect(manifest.operations.GetPureTs7User.body).toContain('fragment PureTs7UserFields on User')
    expect(manifest.operations.GetPureTs7User.schemaHash).toBe(expectedSchemaHash)
    expect(manifest.fragments).toHaveProperty('PureTs7UserFields')
    expect(manifest.fragments.PureTs7UserFields.schemaHash).toBe(expectedSchemaHash)
    expect(manifest.fragments.PureTs7UserFields.locs[0].file).toBe('src/user.vue')
    expect(manifest.fragments.PureTs7UserFields.locs[0].start.line).toBe(3)
  })
})
