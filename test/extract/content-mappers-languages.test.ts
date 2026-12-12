/**
 * Content mapper extraction across languages (TypeScript 7.1 native driver).
 *
 * Each case registers a real community content mapper in the tsconfig and
 * asserts a partial defined in that language's file type resolves into a
 * plain `.ts` query. Together they pin down the mapper plumbing for file
 * types gazania does not adapt itself: frontmatter-style code fences
 * (Astro) and markdown ESM exports (MDX), plus one combined project with
 * three mappers registered side by side.
 *
 * Fixtures are created under the repo root so mapper packages resolve from
 * the repo's node_modules.
 */
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { nodeFileSystem } from '../../src/cli/extract-node'
import { extract } from '../../src/extract'

const sha256 = (body: string) => `sha256:${createHash('sha256').update(body).digest('hex')}`
const repoRoot = resolve(process.cwd())

function makeFixtureDir(label: string): string {
  const dir = mkdtempSync(join(repoRoot, `.gazania-mapper-${label}-${randomUUID()}`))
  mkdirSync(join(dir, 'src'), { recursive: true })
  return dir
}

function writeTsconfig(dir: string, mappers: Array<{ package: string, extensions: string[] }>): void {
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
    contentMappers: mappers,
  }))
}

interface MapperCase {
  label: string
  /** Mapper package + extensions, verbatim tsconfig `contentMappers` entries. */
  mappers: Array<{ package: string, extensions: string[] }>
  /** File that defines the partial, relative to src/. */
  partialFile: string
  /** Content of the partial file (must define `export const partial = ...`). */
  partialCode: string
  /** Extra files to write alongside, keyed relative to src/. */
  extraFiles?: Record<string, string>
}

async function expectCrossFileExtraction(caseDef: MapperCase, fragmentName: string): Promise<void> {
  const dir = makeFixtureDir(caseDef.label)
  try {
    writeTsconfig(dir, caseDef.mappers)
    writeFileSync(join(dir, 'src', caseDef.partialFile), caseDef.partialCode)
    for (const [name, content] of Object.entries(caseDef.extraFiles ?? {})) {
      writeFileSync(join(dir, 'src', name), content)
    }
    writeFileSync(join(dir, 'src', 'query.ts'), `import { gazania } from 'gazania'
import { partial } from './${caseDef.partialFile}'
export const GetUser = gazania.query('GetUser')
  .select($ => $.select([
    ...partial({}),
    'status',
  ]))
`)

    // Omit `include` to verify tsconfig contentMapper extensions are discovered automatically.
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
    expect(query.body).toContain(`...${fragmentName}`)
    expect(query.body).toContain('status')
    expect(query.locs[0]!.file).toMatch(/query\.ts$/)
    // `export const GetUser = gazania.query('GetUser')` is on line 3 of query.ts
    expect(query.locs[0]!.start.line).toBe(3)

    const fragment = manifest.fragments[fragmentName]
    expect(fragment).toBeDefined()
    expect(fragment.body).toContain(`fragment ${fragmentName} on User`)
    expect(fragment.locs[0]!.file).toMatch(new RegExp(`${caseDef.partialFile.replace('.', '\\.')}$`))
    // Every fixture declares the chain on line 3 of the partial file; line
    // numbers must be span-mapped from the mapper's virtual text, proving
    // the mapper's own position mapping serves loc attribution for any
    // language without a gazania-side extractor.
    expect(fragment.locs[0]!.start.line).toBe(3)
  }
  finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe('astro content mapper (@astrojs/ts-content-mapper)', { timeout: 120_000 }, () => {
  it('resolves partials defined in .astro frontmatter', async () => {
    await expectCrossFileExtraction({
      label: 'astro',
      mappers: [
        {
          package: '@astrojs/ts-content-mapper',
          extensions: ['.astro'],
        },
      ],
      partialFile: 'partial.astro',
      partialCode: `---
import { gazania } from 'gazania'
export const partial = gazania.partial('AstroFields')
  .on('User')
  .select($ => $.select(['id', 'name']))
---
<div>{JSON.stringify(partial)}</div>
`,
    }, 'AstroFields')
  })
})

describe('mdx content mapper (mdx-content-mapper)', { timeout: 120_000 }, () => {
  it('resolves partials exported from .mdx documents', async () => {
    await expectCrossFileExtraction({
      label: 'mdx',
      mappers: [
        {
          package: 'mdx-content-mapper',
          extensions: ['.mdx'],
        },
      ],
      partialFile: 'partial.mdx',
      partialCode: `import { gazania } from 'gazania'

export const partial = gazania.partial('MdxFields')
  .on('User')
  .select($ => $.select(['id', 'name']))

# Docs

Content lives alongside the query definition.
`,
    }, 'MdxFields')
  })
})

describe('multiple content mappers in one project', { timeout: 180_000 }, () => {
  it('resolves one partial per mapper from a shared query', async () => {
    const dir = makeFixtureDir('multi')
    try {
      writeTsconfig(dir, [
        {
          package: 'vize',
          extensions: ['.vue'],
        },
        {
          package: '@astrojs/ts-content-mapper',
          extensions: ['.astro'],
        },
        {
          package: 'mdx-content-mapper',
          extensions: ['.mdx'],
        },
      ])
      writeFileSync(join(dir, 'src', 'from.vue'), `<script lang="ts">
import { gazania } from 'gazania'
export const partial = gazania.partial('VueFields')
  .on('User')
  .select($ => $.select(['id']))
</script>
<template><div /></template>
`)
      writeFileSync(join(dir, 'src', 'from.astro'), `---
import { gazania } from 'gazania'
export const partial = gazania.partial('AstroFields')
  .on('User')
  .select($ => $.select(['name']))
---
<div />
`)
      writeFileSync(join(dir, 'src', 'from.mdx'), `import { gazania } from 'gazania'

export const partial = gazania.partial('MdxFields')
  .on('User')
  .select($ => $.select(['email']))

# Docs
`)
      writeFileSync(join(dir, 'src', 'query.ts'), `import { gazania } from 'gazania'
import { partial as vuePartial } from './from.vue'
import { partial as astroPartial } from './from.astro'
import { partial as mdxPartial } from './from.mdx'
export const GetUser = gazania.query('GetUser')
  .select($ => $.select([
    ...vuePartial({}),
    ...astroPartial({}),
    ...mdxPartial({}),
  ]))
`)

      const { manifest, skipped } = await extract({
        dir: join(dir, 'src'),
        hash: sha256,
        tsconfig: join(dir, 'tsconfig.json'),
        fs: nodeFileSystem,
      })

      expect(skipped).toEqual([])

      const query = manifest.operations.GetUser
      expect(query).toBeDefined()
      expect(query.body).toContain('...VueFields')
      expect(query.body).toContain('...AstroFields')
      expect(query.body).toContain('...MdxFields')

      for (const [name, file] of [
        ['VueFields', 'from.vue'],
        ['AstroFields', 'from.astro'],
        ['MdxFields', 'from.mdx'],
      ] as const) {
        const fragment = manifest.fragments[name]
        expect(fragment, name).toBeDefined()
        expect(fragment.locs[0]!.file).toMatch(new RegExp(`${file}$`))
        // every partial declares its chain on line 3 of its file
        expect(fragment.locs[0]!.start.line, name).toBe(3)
      }
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
