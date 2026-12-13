/**
 * Gazania content mapper, end to end through the TypeScript 7.1 native driver.
 *
 * A fixture project registers `gazania` in its tsconfig `contentMappers` for
 * `.graphqls`, so the compiler spawns the published mapper executable
 * (`dist/content-mapper/bin.mjs`, via this package's `typescript.contentMapper`
 * field) and turns schema files into `Schema` types at their original paths.
 *
 * The assertions are type-level: a selection that does not exist in the SDL
 * must be a compile error, and a broken SDL must surface as a `gazania`
 * diagnostic on the schema file.
 *
 * Requires a build (`pnpm build`); the suite skips when `dist` is absent.
 */
import type { Diagnostic } from '@typescript/native/sync'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import * as nativeSync from '@typescript/native/sync'
import { afterAll, describe, expect, it } from 'vitest'

const repoRoot = resolve(process.cwd())
const built = existsSync(join(repoRoot, 'dist', 'content-mapper', 'bin.mjs'))

let api: InstanceType<typeof nativeSync.API> | undefined
const fixtures: string[] = []

afterAll(() => {
  api?.close()
  api = undefined
  for (const dir of fixtures) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function getAPI(): InstanceType<typeof nativeSync.API> {
  api ??= new nativeSync.API({ cwd: repoRoot, runExternalCode: true })
  return api
}

interface Fixture {
  tsconfig: string
}

function createFixture(files: Record<string, string>, mapperEntry: Record<string, unknown> = {}): Fixture {
  const dir = mkdtempSync(join(repoRoot, `.gazania-content-mapper-${randomUUID()}`))
  fixtures.push(dir)
  mkdirSync(join(dir, 'src'), { recursive: true })
  mkdirSync(join(dir, 'node_modules'), { recursive: true })
  // Resolve `gazania` (and with it the mapper executable) from the repo itself.
  symlinkSync(repoRoot, join(dir, 'node_modules', 'gazania'), process.platform === 'win32'
    ? 'junction'
    : 'dir')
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
        ...mapperEntry,
      },
    ],
  }, null, 2))
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(dir, 'src', name), content)
  }
  return {
    tsconfig: join(dir, 'tsconfig.json'),
  }
}

interface ReportedDiagnostic {
  text: string
  code: number
  source?: string
  file?: string
}

function diagnosticsOf(fixture: Fixture): ReportedDiagnostic[] {
  const snapshot = getAPI().createSnapshot({
    openProjects: [fixture.tsconfig],
  })
  try {
    const project = snapshot.getProjects()[0]
    expect(project).toBeDefined()
    const program = snapshot.getProgram(project!.id)
    expect(program).toBeDefined()
    return [
      ...program!.getSyntacticDiagnostics(),
      ...program!.getSemanticDiagnostics(),
    ]
      .map((diagnostic: Diagnostic) => ({
        text: diagnostic.text,
        code: diagnostic.code,
        source: diagnostic.source,
        file: diagnostic.fileName,
      }))
  }
  finally {
    snapshot.dispose()
  }
}

const SCHEMA = `"""The root query type"""
type Query {
  """Say hello"""
  hello: String
  user(id: ID!): User
}

type User {
  id: ID!
  name: String!
  status: Status
}

enum Status {
  ACTIVE
  INACTIVE
}
`

describe.skipIf(!built)('gazania content mapper (TypeScript 7.1)', { timeout: 120_000 }, () => {
  it('turns a .graphqls import into a fully typed schema', () => {
    const fixture = createFixture({
      'schema.graphqls': SCHEMA,
      'query.ts': `import type { Schema } from './schema.graphqls'
import { createGazania } from 'gazania'

const gazania = createGazania({} as Schema)

export const Hello = gazania.query('Hello')
  .select($ => $.select(['hello']))

export const GetUser = gazania.query('GetUser')
  .vars({ id: 'ID!' })
  .select(($, vars) => $.select([{
    user: $ => $.args({ id: vars.id }).select(['id', 'name', 'status']),
  }]))
`,
    })

    expect(diagnosticsOf(fixture)).toEqual([])
  })

  it('type-checks selections against the imported schema', () => {
    const fixture = createFixture({
      'schema.graphqls': SCHEMA,
      'bad.ts': `import type { Schema } from './schema.graphqls'
import { createGazania } from 'gazania'

const gazania = createGazania({} as Schema)

export const Bad = gazania.query('Bad')
  .select($ => $.select(['nonexistent']))
`,
    })

    const diagnostics = diagnosticsOf(fixture)
    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0]!.text).toContain('nonexistent')
    expect(diagnostics[0]!.file).toMatch(/bad\.ts$/)
  })

  it('reports schema errors on the .graphqls file', () => {
    const fixture = createFixture({
      'schema.graphqls': 'type Query {\n  hello: String\n',
      'query.ts': `import type { Schema } from './schema.graphqls'
import { createGazania } from 'gazania'

export const gazania = createGazania({} as Schema)
`,
    })

    const mapperDiagnostics = diagnosticsOf(fixture).filter(diagnostic => diagnostic.source === 'gazania')
    expect(mapperDiagnostics).toHaveLength(1)
    expect(mapperDiagnostics[0]!.code).toBe(1001)
    expect(mapperDiagnostics[0]!.text).toContain('Syntax Error')
    expect(mapperDiagnostics[0]!.file).toMatch(/schema\.graphqls$/)
  })

  it('reports semantic GraphQL errors (unknown type) as gazania diagnostics, not TS2304', () => {
    const fixture = createFixture({
      'schema.graphqls': 'type Query {\n  user: Ghost\n}\n',
      'query.ts': `import type { Schema } from './schema.graphqls'
import { createGazania } from 'gazania'

export const gazania = createGazania({} as Schema)
`,
    })

    const allDiagnostics = diagnosticsOf(fixture)
    const mapperDiagnostics = allDiagnostics.filter(diagnostic => diagnostic.source === 'gazania')
    expect(mapperDiagnostics).toHaveLength(1)
    expect(mapperDiagnostics[0]!.code).toBe(1001)
    expect(mapperDiagnostics[0]!.text).toContain('Unknown type "Ghost"')
    expect(mapperDiagnostics[0]!.file).toMatch(/schema\.graphqls$/)
    expect(allDiagnostics.some(diagnostic => diagnostic.code === 2304)).toBe(false)
  })

  it('supports per-schema scalar overrides in TypeScript via Schema<{ ... }>', () => {
    const fixture = createFixture({
      'shop.graphqls': `scalar DateTime
scalar Money
scalar JSON

type Query {
  order(since: DateTime!, amount: Money!): Order
}

type Order {
  createdAt: DateTime!
  total: Money!
  meta: JSON
}
`,
      'blog.graphqls': `scalar DateTime

type Query {
  post(since: DateTime!): Post
}

type Post {
  publishedAt: DateTime!
}
`,
      'query.ts': `import type { ResultOf, VariablesOf } from 'gazania'
import type { Schema as BlogSchema } from './blog.graphqls'
import type { Schema as ShopSchema } from './shop.graphqls'
import { createGazania } from 'gazania'

interface Decimal { readonly brand: unique symbol }

const shop = createGazania<ShopSchema<{
  DateTime: string
  Money: { input: string | number, output: Decimal }
  JSON: Record<string, unknown>
}>>()

const blog = createGazania<BlogSchema<{
  DateTime: number
}>>()

const GetOrder = shop.query('GetOrder')
  .vars({ since: 'DateTime!', amount: 'Money!' })
  .select(($, vars) => $.select([{
    order: $ => $.args({ since: vars.since, amount: vars.amount }).select(['createdAt', 'total', 'meta']),
  }]))

const GetPost = blog.query('GetPost')
  .vars({ since: 'DateTime!' })
  .select(($, vars) => $.select([{
    post: $ => $.args({ since: vars.since }).select(['publishedAt']),
  }]))

export const shopCreatedAt: string = null as unknown as NonNullable<ResultOf<typeof GetOrder>['order']>['createdAt']
export const shopTotal: Decimal = null as unknown as NonNullable<ResultOf<typeof GetOrder>['order']>['total']
export const shopMeta: Record<string, unknown> | null | undefined = null as unknown as NonNullable<ResultOf<typeof GetOrder>['order']>['meta']
export const shopVars: { since: string, amount: string | number } = null as unknown as VariablesOf<typeof GetOrder>

export const blogPublishedAt: number = null as unknown as NonNullable<ResultOf<typeof GetPost>['post']>['publishedAt']
export const blogVars: { since: number } = null as unknown as VariablesOf<typeof GetPost>
`,
    })

    expect(diagnosticsOf(fixture)).toEqual([])
  })

  it('handles enum names that match Gazania helper types without identifier collision', () => {
    const fixture = createFixture({
      'schema.graphqls': `enum Field {
  A
  B
}

type Query {
  field: Field
}
`,
      'query.ts': `import type { ResultOf } from 'gazania'
import type { Field, Schema } from './schema.graphqls'
import { createGazania } from 'gazania'

const gazania = createGazania({} as Schema)
const GetField = gazania.query('GetField').select($ => $.select(['field']))
export const check: Field | null | undefined = null as unknown as ResultOf<typeof GetField>['field']
`,
    })

    expect(diagnosticsOf(fixture)).toEqual([])
  })

  it('supports custom operation root type names declared via schema definition', () => {
    const fixture = createFixture({
      'schema.graphqls': `schema {
  query: Root
  mutation: Mut
}

type Root {
  hello: String!
}

type Mut {
  ping: Boolean!
}
`,
      'query.ts': `import type { ResultOf } from 'gazania'
import type { Schema } from './schema.graphqls'
import { createGazania } from 'gazania'

const gazania = createGazania({} as Schema)
const Hello = gazania.query('Hello').select($ => $.select(['hello', '__typename']))
const Ping = gazania.mutation('Ping').select($ => $.select(['ping', '__typename']))
export const helloCheck: string = null as unknown as ResultOf<typeof Hello>['hello']
export const rootTypename: 'Root' = null as unknown as ResultOf<typeof Hello>['__typename']
export const pingCheck: boolean = null as unknown as ResultOf<typeof Ping>['ping']
`,
    })

    expect(diagnosticsOf(fixture)).toEqual([])
  })

  it('treats non-null arguments and input fields with default values as optional while rejecting null', () => {
    const validFixture = createFixture({
      'schema.graphqls': `input FindInput {
  id: ID! = "default-id"
}

type Query {
  find(input: FindInput! = { id: "x" }, limit: Int! = 10, glob: String! = "src/**/*.ts"): String!
}
`,
      'query.ts': `import type { Schema } from './schema.graphqls'
import { createGazania } from 'gazania'

const gazania = createGazania({} as Schema)
// Scalar field whose arguments all have defaults can be selected via shorthand
export const shorthand = gazania.query('Shorthand').select($ => $.select(['find']))
// Explicit call omitting defaulted arguments or defaulted input fields
export const omitted = gazania.query('Omitted').select($ => $.select([{
  find: $ => $.args({ input: {} }),
}]))
// Passing a nullable variable to a non-null argument with default value (GraphQL §5.8.5)
export const nullableVar = gazania.query('NullableVar').vars({ n: 'Int' }).select(($, v) => $.select([{
  find: $ => $.args({ limit: v.n }),
}]))
`,
    })
    expect(diagnosticsOf(validFixture)).toEqual([])

    const invalidNullFixture = createFixture({
      'schema.graphqls': `type Query {
  find(limit: Int! = 10): String!
}
`,
      'query.ts': `import type { Schema } from './schema.graphqls'
import { createGazania } from 'gazania'

const gazania = createGazania({} as Schema)
export const badNull = gazania.query('BadNull').select($ => $.select([{
  find: $ => $.args({ limit: null }),
}]))
`,
    })
    const diagnostics = diagnosticsOf(invalidNullFixture)
    expect(diagnostics.length).toBeGreaterThan(0)
    expect(diagnostics.some(d => d.file?.endsWith('query.ts'))).toBe(true)
  })

  it('enforces @oneOf single non-null field constraint on input objects', () => {
    const schema = `scalar JSON

input UserByInput @oneOf {
  id: ID
  email: String
  meta: JSON
  tags: [String]
}

type Query {
  user(by: UserByInput!): String
}
`
    const validFixture = createFixture({
      'schema.graphqls': schema,
      'query.ts': `import type { Schema } from './schema.graphqls'
import { createGazania } from 'gazania'

const gazania = createGazania({} as Schema)
export const byId = gazania.query('ById').select($ => $.select([{
  user: $ => $.args({ by: { id: '1' } }),
}]))
export const byEmail = gazania.query('ByEmail').select($ => $.select([{
  user: $ => $.args({ by: { email: 'a@example.com' } }),
}]))
export const byMeta = gazania.query('ByMeta').select($ => $.select([{
  user: $ => $.args({ by: { meta: { nested: 1 } } }),
}]))
export const byTags = gazania.query('ByTags').select($ => $.select([{
  user: $ => $.args({ by: { tags: ['a', null] } }),
}]))
export const byVar = gazania.query('ByVar').vars({ id: 'ID!' }).select(($, v) => $.select([{
  user: $ => $.args({ by: { id: v.id } }),
}]))
`,
    })
    expect(diagnosticsOf(validFixture)).toEqual([])

    for (const invalidArgs of [
      '{}',
      '{ id: "1", email: "a@example.com" }',
      '{ id: null }',
      '{ meta: null }',
      '{ meta: undefined }',
      '{ tags: null }',
    ]) {
      const invalidFixture = createFixture({
        'schema.graphqls': schema,
        'query.ts': `import type { Schema } from './schema.graphqls'
import { createGazania } from 'gazania'

const gazania = createGazania({} as Schema)
export const bad = gazania.query('Bad').select($ => $.select([{
  user: $ => $.args({ by: ${invalidArgs} }),
}]))
`,
      })
      const diagnostics = diagnosticsOf(invalidFixture)
      expect(diagnostics.length).toBeGreaterThan(0)
      expect(diagnostics.some(d => d.file?.endsWith('query.ts'))).toBe(true)
    }
  })
})
