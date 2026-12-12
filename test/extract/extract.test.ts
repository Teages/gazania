import type { ExtractOptions } from '../../src/extract'
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { extract } from '../../src/extract'
import { ExtractionError } from '../../src/extract/manifest'
import { createTestingSystem } from '../utils/vfs'

const projectRoot = resolve(process.cwd())

const sha256 = (body: string) => `sha256:${createHash('sha256').update(body).digest('hex')}`

function makeTSConfig(extra?: Record<string, any>) {
  return JSON.stringify({
    compilerOptions: {
      target: 'esnext',
      module: 'esnext',
      moduleResolution: 'bundler',
      strict: true,
      // TS 7 has no baseUrl: `paths` targets resolve against the tsconfig
      // directory, so point straight at the repo's gazania entry.
      paths: {
        gazania: [
          join(projectRoot, 'src', 'index.ts'),
        ],
      },
    },
    include: ['src'],
    ...extra,
  })
}

/** Run `extract()` over a VFS fixture whose tsconfig lives at `baseDir`. */
function extractFrom(
  files: Record<string, string>,
  baseDir: string,
  opts: Partial<ExtractOptions> = {},
): ReturnType<typeof extract> {
  return extract({
    dir: `${baseDir}/src`,
    hash: sha256,
    tsconfig: `${baseDir}/tsconfig.json`,
    fs: createTestingSystem(files),
    ...opts,
  })
}

describe('extract', () => {
  const baseDir = '/vfs/extract'

  it('returns an empty manifest when no gazania files found', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/index.ts`]: 'const x = 1',
    }
    const { manifest } = await extractFrom(files, baseDir)
    expect(manifest.operations).toEqual({})
    expect(manifest.fragments).toEqual({})
  })

  it('extracts a simple query from a JS file', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/query.ts`]: `import { gazania } from 'gazania'
const doc = gazania.query('TestQuery').select($ => $.select(['id', 'name']))`,
    }
    const { manifest } = await extractFrom(files, baseDir)
    expect(manifest.operations).toHaveProperty('TestQuery')
    expect(manifest.operations.TestQuery.body).toContain('query TestQuery')
    expect(manifest.operations.TestQuery.hash).toMatch(/^sha256:/)
  })

  it('extracts a mutation', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/mutation.ts`]: `import { gazania } from 'gazania'
const doc = gazania.mutation('CreateUser')
  .vars({ input: 'CreateUserInput!' })
  .select(($, vars) => $.select([{ createUser: $ => $.args({ input: vars.input }).select(['id']) }]))`,
    }
    const { manifest } = await extractFrom(files, baseDir)
    expect(manifest.operations).toHaveProperty('CreateUser')
    expect(manifest.operations.CreateUser.body).toContain('mutation CreateUser')
  })

  it('extracts a fragment', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/fragment.ts`]: `import { gazania } from 'gazania'
const doc = gazania.fragment('UserFields').on('User').select($ => $.select(['id', 'name']))`,
    }
    const { manifest } = await extractFrom(files, baseDir)
    expect(manifest.fragments).toHaveProperty('UserFields')
    expect(manifest.fragments.UserFields.body).toContain('fragment UserFields on User')
  })

  it('extracts multiple queries from multiple files', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/a.ts`]: `import { gazania } from 'gazania'\nconst doc = gazania.query('QueryA').select($ => $.select(['fieldA']))`,
      [`${baseDir}/src/b.ts`]: `import { gazania } from 'gazania'\nconst doc = gazania.query('QueryB').select($ => $.select(['fieldB']))`,
    }
    const { manifest } = await extractFrom(files, baseDir)
    expect(manifest.operations).toHaveProperty('QueryA')
    expect(manifest.operations).toHaveProperty('QueryB')
  })

  it('handles files that cannot be parsed', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/broken.ts`]: 'this is not valid javascript {{{',
    }
    const { manifest } = await extractFrom(files, baseDir)
    expect(manifest.operations).toEqual({})
  })

  it('supports different hash algorithms', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/query.ts`]: `import { gazania } from 'gazania'\nconst doc = gazania.query('TestQuery').select($ => $.select(['id']))`,
    }
    const { manifest } = await extractFrom(files, baseDir, {
      hash: (body: string) => `md5:${createHash('md5').update(body).digest('hex')}`,
    })
    expect(manifest.operations.TestQuery.hash).toMatch(/^md5:/)
  })

  it('propagates errors from the hash function', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/query.ts`]: `import { gazania } from 'gazania'\nconst doc = gazania.query('TestQuery').select($ => $.select(['id']))`,
    }
    const brokenHash = () => {
      throw new Error('hash failed')
    }
    await expect(extractFrom(files, baseDir, { hash: brokenHash }))
      .rejects
      .toThrow('hash failed')
  })

  it('extracts a query from a .ts file with type annotations', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/query.ts`]: `import { createGazania } from 'gazania'
const API: string = 'https://api.example.com/graphql'
const gazania = createGazania(API)
const TypedQuery = gazania.query('TypedQuery').select($ => $.select(['id']))`,
    }
    const { manifest } = await extractFrom(files, baseDir)
    expect(manifest.operations).toHaveProperty('TypedQuery')
  })

  it('extracts a query from a .js file containing JSX', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/query.js`]: `import { gazania } from 'gazania'
export const App = () => <div />
const doc = gazania.query('JsxInJsQuery').select($ => $.select(['id']))`,
    }
    const { manifest } = await extractFrom(files, baseDir)
    expect(manifest.operations).toHaveProperty('JsxInJsQuery')
  })

  it('extracts a query from a .tsx file with JSX and TypeScript types', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/App.tsx`]: `import { createGazania } from 'gazania'
const API = 'https://api.example.com/graphql'
const gazania = createGazania(API)
const TsxQuery = gazania.query('TsxQuery').select($ => $.select(['id']))
interface User { id: string }
function App() { return <div /> }`,
    }
    const { manifest } = await extractFrom(files, baseDir)
    expect(manifest.operations).toHaveProperty('TsxQuery')
  })

  it('extracts a query that uses a same-file partial', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/query.ts`]: `import { gazania } from 'gazania'
const userPartial = gazania.partial('UserFields')
  .on('User')
  .select($ => $.select(['id', 'name']))
const doc = gazania.query('GetUser')
  .select($ => $.select([{
    user: $ => $.select([
      ...userPartial({}),
    ]),
  }]))`,
    }
    const { manifest } = await extractFrom(files, baseDir)
    expect(manifest.operations).toHaveProperty('GetUser')
    expect(manifest.operations.GetUser.body).toContain('...UserFields')
    expect(manifest.operations.GetUser.body).toContain('fragment UserFields on User')
  })

  it('extracts a query that uses a same-file section', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/query.ts`]: `import { gazania } from 'gazania'
const userSection = gazania.section('UserFields')
  .on('User')
  .select($ => $.select(['id', 'name']))
const doc = gazania.query('GetUser')
  .select($ => $.select([{
    user: $ => $.select([
      ...userSection({}),
    ]),
  }]))`,
    }
    const { manifest } = await extractFrom(files, baseDir)
    expect(manifest.operations).toHaveProperty('GetUser')
    expect(manifest.operations.GetUser.body).toContain('...UserFields')
  })

  it('extracts a query using multiple same-file partials', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/query.ts`]: `import { gazania } from 'gazania'
const namePartial = gazania.partial('UserName')
  .on('User')
  .select($ => $.select(['name']))
const emailPartial = gazania.partial('UserEmail')
  .on('User')
  .select($ => $.select(['email']))
const doc = gazania.query('GetUser')
  .select($ => $.select([{
    user: $ => $.select([
      ...namePartial({}),
      ...emailPartial({}),
    ]),
  }]))`,
    }
    const { manifest } = await extractFrom(files, baseDir)
    expect(manifest.operations).toHaveProperty('GetUser')
    expect(manifest.operations.GetUser.body).toContain('...UserName')
    expect(manifest.operations.GetUser.body).toContain('...UserEmail')
  })
})

describe('extract: non-JS/TS files without a content mapper', () => {
  const baseDir = '/vfs/extract-unmapped-sfc'

  it('ignores unmapped .vue and .svelte files instead of crashing', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/Comp.vue`]: `<template><div /></template>
<script setup lang="ts">
import { gazania } from 'gazania'
const VueQuery = gazania.query('VueQuery').select($ => $.select(['id']))
</script>`,
      [`${baseDir}/src/App.svelte`]: `<script lang="ts">
import { gazania } from 'gazania'
const SvelteQuery = gazania.query('SvelteQuery').select($ => $.select(['id']))
</script>
<main />`,
      [`${baseDir}/src/query.ts`]: `import { gazania } from 'gazania'
const TsQuery = gazania.query('TsQuery').select($ => $.select(['id']))`,
    }

    // Default include: non-JS/TS extensions are not even discovered.
    const defaults = await extractFrom(files, baseDir)
    expect(defaults.manifest.operations).toHaveProperty('TsQuery')
    expect(defaults.manifest.operations).not.toHaveProperty('VueQuery')
    expect(defaults.manifest.operations).not.toHaveProperty('SvelteQuery')
    expect(defaults.skipped).toEqual([])

    // Explicit include: the files are scanned but skipped because no content
    // mapper covers their extension.
    const explicit = await extractFrom(files, baseDir, { include: '**/*.{ts,vue,svelte}' })
    expect(explicit.manifest.operations).toHaveProperty('TsQuery')
    expect(explicit.manifest.operations).not.toHaveProperty('VueQuery')
    expect(explicit.manifest.operations).not.toHaveProperty('SvelteQuery')
    expect(explicit.skipped).toEqual([])
  })
})

describe('extract with tsconfig (cross-file)', () => {
  const baseDir = '/vfs/extract-crossfile'

  it('extracts a query that uses a cross-file partial', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/fragments/user.ts`]: `import { gazania } from 'gazania'
export const userPartial = gazania.partial('UserFields')
  .on('User')
  .select($ => $.select(['id', 'name']))`,
      [`${baseDir}/src/query.ts`]: `import { gazania } from 'gazania'
import { userPartial } from './fragments/user'
const doc = gazania.query('GetUser')
  .select($ => $.select([{
    user: $ => $.select([
      ...userPartial({}),
    ]),
  }]))`,
    }
    const { manifest } = await extractFrom(files, baseDir)
    expect(manifest.operations).toHaveProperty('GetUser')
    expect(manifest.operations.GetUser.body).toContain('...UserFields')
    expect(manifest.operations.GetUser.body).toContain('fragment UserFields on User')
  })

  it('extracts a query that uses a cross-file section', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/fragments/user.ts`]: `import { gazania } from 'gazania'
export const userSection = gazania.section('UserFields')
  .on('User')
  .select($ => $.select(['id', 'name']))`,
      [`${baseDir}/src/query.ts`]: `import { gazania } from 'gazania'
import { userSection } from './fragments/user'
const doc = gazania.query('GetUser')
  .select($ => $.select([{
    user: $ => $.select([
      ...userSection({}),
    ]),
  }]))`,
    }
    const { manifest } = await extractFrom(files, baseDir)
    expect(manifest.operations).toHaveProperty('GetUser')
    expect(manifest.operations.GetUser.body).toContain('...UserFields')
  })

  it('extracts with multiple cross-file partials from different files', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/fragments/name.ts`]: `import { gazania } from 'gazania'
export const namePartial = gazania.partial('UserName')
  .on('User')
  .select($ => $.select(['name']))`,
      [`${baseDir}/src/fragments/email.ts`]: `import { gazania } from 'gazania'
export const emailPartial = gazania.partial('UserEmail')
  .on('User')
  .select($ => $.select(['email']))`,
      [`${baseDir}/src/query.ts`]: `import { gazania } from 'gazania'
import { namePartial } from './fragments/name'
import { emailPartial } from './fragments/email'
const doc = gazania.query('GetUser')
  .select($ => $.select([{
    user: $ => $.select([
      ...namePartial({}),
      ...emailPartial({}),
    ]),
  }]))`,
    }
    const { manifest } = await extractFrom(files, baseDir)
    expect(manifest.operations).toHaveProperty('GetUser')
    expect(manifest.operations.GetUser.body).toContain('...UserName')
    expect(manifest.operations.GetUser.body).toContain('...UserEmail')
  })

  it('handles re-exported partials with alias', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/fragments/user.ts`]: `import { gazania } from 'gazania'
const _userPartial = gazania.partial('UserFields')
  .on('User')
  .select($ => $.select(['id', 'name']))
export { _userPartial as userPartial }`,
      [`${baseDir}/src/query.ts`]: `import { gazania } from 'gazania'
import { userPartial } from './fragments/user'
const doc = gazania.query('GetUser')
  .select($ => $.select([{
    user: $ => $.select([
      ...userPartial({}),
    ]),
  }]))`,
    }
    const { manifest } = await extractFrom(files, baseDir)
    expect(manifest.operations).toHaveProperty('GetUser')
    expect(manifest.operations.GetUser.body).toContain('...UserFields')
  })

  it('still extracts simple queries without cross-file dependencies', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/query.ts`]: `import { gazania } from 'gazania'
const doc = gazania.query('SimpleQuery').select($ => $.select(['id']))`,
    }
    const { manifest } = await extractFrom(files, baseDir)
    expect(manifest.operations).toHaveProperty('SimpleQuery')
  })

  it('extracts operations that use cross-file partials when a circular dependency exists', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/index.ts`]: `import { createGazania } from 'gazania'
import { userPartial } from './fragments'
export const gazania = createGazania('https://example.com/graphql')
export const GetUsersWithFragment = gazania.query('GetUsersWithFragment')
  .select($ => $.select([{
    users: $ => $.select([...userPartial({})]),
  }]))`,
      [`${baseDir}/src/fragments.ts`]: `import { gazania } from './index'
export const userPartial = gazania.partial('UserFields')
  .on('User')
  .select($ => $.select(['id', 'name']))`,
    }
    const { manifest } = await extractFrom(files, baseDir)
    expect(manifest.operations).toHaveProperty('GetUsersWithFragment')
    expect(manifest.operations.GetUsersWithFragment!.body).toContain('...UserFields')
    expect(manifest.operations.GetUsersWithFragment!.body).toContain('fragment UserFields on User')
  })

  it('extracts operations from .ts and .tsx files that import gazania from a local module', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/index.ts`]: `import { createGazania } from 'gazania'
export const gazania = createGazania('https://example.com/graphql')`,
      [`${baseDir}/src/plain.ts`]: `import { gazania } from './index'
const PlainQuery = gazania.query('GetUsers_Ts').select($ => $.select(['id', 'name']))`,
      [`${baseDir}/src/react.tsx`]: `import { gazania } from './index'
const ReactQuery = gazania.query('GetUsers_React').select($ => $.select(['id', 'name']))`,
    }
    const { manifest } = await extractFrom(files, baseDir)
    expect(manifest.operations).toHaveProperty('GetUsers_Ts')
    expect(manifest.operations).toHaveProperty('GetUsers_React')
  })
})

describe('extract: skipped calls', () => {
  const baseDir = '/vfs/extract-skipped'

  it('returns empty skipped array when all calls succeed', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/query.ts`]: `import { gazania } from 'gazania'\nconst doc = gazania.query('OkQuery').select($ => $.select(['id']))`,
    }
    const { skipped } = await extractFrom(files, baseDir)
    expect(skipped).toHaveLength(0)
  })

  it('throws ExtractionError when a call references an undefined variable', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/query.ts`]: `import { gazania } from 'gazania'\nconst doc = gazania.query('FailQuery').select($ => $.select([...missingPartial({})]))`,
    }
    try {
      await extractFrom(files, baseDir)
      expect.unreachable('Should have thrown')
    }
    catch (err) {
      expect(err).toBeInstanceOf(ExtractionError)
      const skipped = (err as ExtractionError).skipped
      expect(skipped).toHaveLength(1)
      expect(skipped[0]!.reason).toMatch(/missingPartial is not defined/)
      expect(skipped[0]!.category).toBe('unresolved')
    }
  })

  it('extractionError.skipped entry has the relative file path', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/query.ts`]: `import { gazania } from 'gazania'\nconst doc = gazania.query('X').select($ => $.select([...gone({})]))`,
    }
    try {
      await extractFrom(files, baseDir)
      expect.unreachable('Should have thrown')
    }
    catch (err) {
      expect(err).toBeInstanceOf(ExtractionError)
      expect((err as ExtractionError).skipped[0]!.file).toBe('query.ts')
    }
  })

  it('extractionError.skipped entry has a 1-based line number pointing to the failing call', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/query.ts`]: `import { gazania } from 'gazania'\n\nconst doc = gazania.query('LineTest').select($ => $.select([...gone({})]))`,
    }
    try {
      await extractFrom(files, baseDir)
      expect.unreachable('Should have thrown')
    }
    catch (err) {
      expect(err).toBeInstanceOf(ExtractionError)
      expect((err as ExtractionError).skipped[0]!.line).toBe(3)
    }
  })

  it('collects skipped calls from multiple files in ExtractionError', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/a.ts`]: `import { gazania } from 'gazania'\nconst d = gazania.query('A').select($ => $.select([...x({})]))`,
      [`${baseDir}/src/b.ts`]: `import { gazania } from 'gazania'\nconst d = gazania.query('B').select($ => $.select([...y({})]))`,
    }
    try {
      await extractFrom(files, baseDir)
      expect.unreachable('Should have thrown')
    }
    catch (err) {
      expect(err).toBeInstanceOf(ExtractionError)
      const skipped = (err as ExtractionError).skipped
      expect(skipped).toHaveLength(2)
      const files = skipped.map(s => s.file)
      expect(files.some(f => f.endsWith('a.ts'))).toBe(true)
      expect(files.some(f => f.endsWith('b.ts'))).toBe(true)
    }
  })

  it('ignoreCategories suppresses ExtractionError for matching categories', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/query.ts`]: `import { gazania } from 'gazania'\nconst doc = gazania.query('FailQuery').select($ => $.select([...missingPartial({})]))`,
    }
    const { manifest, skipped } = await extractFrom(files, baseDir, {
      ignoreCategories: ['unresolved'],
    })
    expect(manifest.operations).not.toHaveProperty('FailQuery')
    expect(skipped).toHaveLength(1)
    expect(skipped[0]!.category).toBe('unresolved')
  })

  it('ignoreCategories with all categories suppresses all errors', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/query.ts`]: `import { gazania } from 'gazania'\nconst doc = gazania.query('FailQuery').select($ => $.select([...missingPartial({})]))`,
    }
    const { skipped } = await extractFrom(files, baseDir, {
      ignoreCategories: ['unresolved', 'analysis', 'circular'],
    })
    expect(skipped).toHaveLength(1)
  })

  it('ignoreCategories does not suppress non-matching categories', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/query.ts`]: `import { gazania } from 'gazania'\nconst doc = gazania.query('FailQuery').select($ => $.select([...missingPartial({})]))`,
    }
    await expect(extractFrom(files, baseDir, {
      ignoreCategories: ['analysis'],
    }))
      .rejects
      .toThrow(ExtractionError)
  })

  it('cross-file mode: skipped when imported file is outside the scanned directory', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: JSON.stringify({
        compilerOptions: {
          target: 'esnext',
          moduleResolution: 'bundler',
          paths: {
            gazania: [
              join(projectRoot, 'src', 'index.ts'),
            ],
          },
        },
        include: ['src', 'fragments'],
      }),
      [`${baseDir}/fragments/user.ts`]: `import { gazania } from 'gazania'\nexport const myPartial = gazania.partial('User').on('User').select($ => $.select(['id']))`,
      [`${baseDir}/src/query.ts`]: `import { myPartial } from '../fragments/user'\nimport { gazania } from 'gazania'\nconst doc = gazania.query('GetUser').select($ => $.select([...myPartial({})]))`,
    }
    const { manifest, skipped } = await extractFrom(files, baseDir, {
      ignoreCategories: ['unresolved'],
    })
    expect(manifest.operations).not.toHaveProperty('GetUser')
    expect(skipped).toHaveLength(1)
    expect(skipped[0]!.reason).toMatch(/myPartial is not defined/)
    expect(skipped[0]!.category).toBe('unresolved')
  })
})

describe('extract: integration', () => {
  const baseDir = '/vfs/extract-integration'

  it('manifest entries contain loc field', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/query.ts`]: `import { gazania } from 'gazania'
const doc = gazania.query('LocQuery').select($ => $.select(['id', 'name']))`,
    }
    const { manifest } = await extractFrom(files, baseDir)
    const entry = manifest.operations.LocQuery
    expect(entry).toBeDefined()
    expect(entry!.locs).toBeDefined()
    expect(entry!.locs[0]!.start.line).toBeGreaterThanOrEqual(1)
    expect(entry!.locs[0]!.start.column).toBeGreaterThanOrEqual(1)
    expect(entry!.locs[0]!.end.line).toBeGreaterThanOrEqual(entry!.locs[0]!.start.line)
    expect(entry!.locs[0]!.start.offset).toBeGreaterThanOrEqual(0)
    expect(entry!.locs[0]!.end.offset).toBeGreaterThanOrEqual(entry!.locs[0]!.start.offset)
  })

  it('throws for duplicate operation names with different bodies across files', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/a.ts`]: `import { gazania } from 'gazania'
const doc = gazania.query('DupQuery').select($ => $.select(['id']))`,
      [`${baseDir}/src/b.ts`]: `import { gazania } from 'gazania'
const doc = gazania.query('DupQuery').select($ => $.select(['name']))`,
    }
    await expect(extractFrom(files, baseDir))
      .rejects
      .toThrow(/Duplicate operation name "DupQuery"/)
  })

  it('silently skips duplicate operations with identical bodies across files', async () => {
    const queryCode = `import { gazania } from 'gazania'\nconst doc = gazania.query('SameQuery').select($ => $.select(['id']))`
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/a.ts`]: queryCode,
      [`${baseDir}/src/b.ts`]: queryCode,
    }
    const { manifest } = await extractFrom(files, baseDir)
    expect(Object.keys(manifest.operations)).toHaveLength(1)
    expect(manifest.operations).toHaveProperty('SameQuery')
  })

  it('loc field points to the correct source line', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/query.ts`]: `// comment line 1
// comment line 2
import { gazania } from 'gazania'
const doc = gazania.query('LineQuery').select($ => $.select(['id']))`,
    }
    const { manifest } = await extractFrom(files, baseDir)
    const entry = manifest.operations.LineQuery
    expect(entry).toBeDefined()
    expect(entry!.locs[0]!.start.line).toBeGreaterThanOrEqual(3)
  })

  it('loc has exact line/column for a .ts file (SourceFile reuse path)', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/query.ts`]: `import { gazania } from 'gazania'
const doc = gazania.query('ExactLoc').select($ => $.select(['id']))`,
    }
    const { manifest } = await extractFrom(files, baseDir)
    const entry = manifest.operations.ExactLoc
    expect(entry).toBeDefined()
    expect(entry!.locs[0]!.start.line).toBe(2)
    expect(entry!.locs[0]!.start.column).toBeGreaterThanOrEqual(1)
    expect(entry!.locs[0]!.end.line).toBe(2)
    expect(entry!.locs[0]!.end.offset).toBeGreaterThan(entry!.locs[0]!.start.offset)
    expect(entry!.locs[0]!.file).toContain('query.ts')
  })

  it('loc end is after start for a multi-line chained call', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/query.ts`]: `import { gazania } from 'gazania'
const doc = gazania
  .query('MultiLine')
  .select($ => $.select(['id']))`,
    }
    const { manifest } = await extractFrom(files, baseDir)
    const entry = manifest.operations.MultiLine
    expect(entry).toBeDefined()
    expect(entry!.locs[0]!.start.line).toBe(2)
    expect(entry!.locs[0]!.end.line).toBe(4)
    expect(entry!.locs[0]!.end.offset).toBeGreaterThan(entry!.locs[0]!.start.offset)
  })
})

describe('oxc-parser parsing', () => {
  it('parses plain JavaScript', async () => {
    const { parseSource } = await import('../../src/extract/parse')
    const ast = parseSource(`const x = 1`)
    expect(ast.type).toBe('Program')
  })

  it('parses JSX', async () => {
    const { parseSource } = await import('../../src/extract/parse')
    const ast = parseSource(`const App = () => <div>hello</div>`, { jsx: true })
    expect(ast.type).toBe('Program')
  })

  it('parses TypeScript directly', async () => {
    const { parseSource } = await import('../../src/extract/parse')
    const ast = parseSource(`const x: string = 'hello'`, { filePath: 'test.ts' })
    expect(ast.type).toBe('Program')
  })

  it('parses TypeScript + JSX', async () => {
    const { parseSource } = await import('../../src/extract/parse')
    const ast = parseSource(`const x: string = 'hello'; const App = () => <div />`, { filePath: 'test.tsx' })
    expect(ast.type).toBe('Program')
  })
})

describe('extract: auto-import (declare global)', () => {
  const baseDir = '/vfs/extract-auto-import'
  const autoImportDTS = [
    'import type { gazania } from \'gazania\'',
    'declare global {',
    '  const schema: typeof gazania',
    '}',
    'export {}',
  ].join('\n')

  it('extracts a query from a .ts file using an auto-imported builder', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/auto-imports.d.ts`]: autoImportDTS,
      [`${baseDir}/src/query.ts`]: `const doc = schema.query('AutoImportTs').select($ => $.select(['id']))`,
    }
    const { manifest } = await extractFrom(files, baseDir)
    expect(manifest.operations).toHaveProperty('AutoImportTs')
    expect(manifest.operations.AutoImportTs!.body).toContain('query AutoImportTs')
  })

  it('extracts a query from a .tsx file using an auto-imported builder', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/auto-imports.d.ts`]: autoImportDTS,
      [`${baseDir}/src/Comp.tsx`]: `const doc = schema.query('AutoImportTsx').select($ => $.select(['id']))
export function App() { return <div /> }`,
    }
    const { manifest } = await extractFrom(files, baseDir)
    expect(manifest.operations).toHaveProperty('AutoImportTsx')
    expect(manifest.operations.AutoImportTsx!.body).toContain('query AutoImportTsx')
  })

  it('extracts queries from .ts and .tsx files simultaneously', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/auto-imports.d.ts`]: autoImportDTS,
      [`${baseDir}/src/query.ts`]: `const doc = schema.query('AutoImportTs').select($ => $.select(['id']))`,
      [`${baseDir}/src/Comp.tsx`]: `const doc = schema.query('AutoImportTsx').select($ => $.select(['name']))
export function App() { return <div /> }`,
    }
    const { manifest } = await extractFrom(files, baseDir)
    expect(manifest.operations).toHaveProperty('AutoImportTs')
    expect(manifest.operations).toHaveProperty('AutoImportTsx')
  })

  it('ignores files that have no queries even with the global builder in scope', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/auto-imports.d.ts`]: autoImportDTS,
      [`${baseDir}/src/no-queries.ts`]: `// schema is available but no queries are defined here\nconst x = 1`,
    }
    const { manifest } = await extractFrom(files, baseDir)
    expect(Object.keys(manifest.operations)).toHaveLength(0)
  })

  it('expands an auto-imported partial in a query that uses it', async () => {
    const files = {
      [`${baseDir}/tsconfig.json`]: makeTSConfig(),
      [`${baseDir}/src/auto-imports.d.ts`]: autoImportDTS,
      [`${baseDir}/src/partial.ts`]: `export const userPartial = schema.partial('UserFields').on('User').select($ => $.select(['id', 'name']))`,
      [`${baseDir}/src/query.ts`]: `import { userPartial } from './partial'
const doc = schema.query('AutoImportPartial').select($ => $.select([{
  user: $ => $.select([...userPartial({})]),
}]))`,
    }
    const { manifest } = await extractFrom(files, baseDir)
    expect(manifest.operations).toHaveProperty('AutoImportPartial')
    expect(manifest.operations.AutoImportPartial!.body).toContain('...UserFields')
    expect(manifest.operations.AutoImportPartial!.body).toContain('fragment UserFields on User')
  })
})
