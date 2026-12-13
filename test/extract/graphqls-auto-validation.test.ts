import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { stderr } from 'node:process'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { runExtract } from '../../src/cli/extract'
import { nodeFileSystem } from '../../src/cli/extract-node'
import { extract } from '../../src/extract'

const repoRoot = resolve(process.cwd())
const built = existsSync(join(repoRoot, 'dist', 'content-mapper', 'bin.mjs'))
const sha256 = (body: string) => `sha256:${createHash('sha256').update(body).digest('hex')}`

const dirs: string[] = []

afterAll(() => {
  for (const dir of dirs) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function createProject(files: Record<string, string>, extensions: string[] = ['.graphqls']): string {
  const dir = mkdtempSync(join(repoRoot, `.gazania-extract-graphqls-${randomUUID()}`))
  dirs.push(dir)
  mkdirSync(join(dir, 'src'), { recursive: true })
  mkdirSync(join(dir, 'schemas'), { recursive: true })
  mkdirSync(join(dir, 'node_modules'), { recursive: true })
  symlinkSync(
    repoRoot,
    join(dir, 'node_modules', 'gazania'),
    process.platform === 'win32'
      ? 'junction'
      : 'dir',
  )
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
        extensions,
      },
    ],
  }, null, 2))
  for (const [relPath, content] of Object.entries(files)) {
    writeFileSync(join(dir, relPath), content)
  }
  return dir
}

describe.skipIf(!built)('extract auto-discovers .graphqls schemas from TypeScript program', { timeout: 120_000 }, () => {
  it('discovers .graphqls imported from outside --dir and skips scanning .graphqls as query files', async () => {
    const dir = createProject({
      'schemas/shop.graphqls': `"""Documentation mentioning .select( must not trigger query extraction"""
type Query {
  product(id: ID!): Product
}

type Product {
  id: ID!
  title: String!
}
`,
      'src/queries.ts': `import type { Schema } from '../schemas/shop.graphqls'
import { createGazania } from 'gazania'

const shop = createGazania<Schema>()

export const GetProduct = shop.query('GetProduct')
  .vars({ id: 'ID!' })
  .select(($, vars) => $.select([{
    product: $ => $.args({ id: vars.id }).select(['id', 'title']),
  }]))
`,
    })

    const result = await extract({
      dir: join(dir, 'src'),
      tsconfig: join(dir, 'tsconfig.json'),
      hash: sha256,
      fs: nodeFileSystem,
      basePath: dir,
    })

    expect(result.skipped).toEqual([])
    expect(result.manifest.operations.GetProduct).toBeDefined()
    expect(result.manifest.operations.GetProduct!.schemaHash).toMatch(/^sha256:[a-f0-9]{64}$/)
    expect(result.schemaFiles).toEqual([
      join(dir, 'schemas', 'shop.graphqls'),
    ])
  })

  it('auto-validates multiple .graphqls schemas in CLI without gazania.config.ts or --schema', async () => {
    const mockStderr = vi.spyOn(stderr, 'write').mockImplementation((() => true) as any)
    try {
      const dir = createProject({
        'schemas/shop.graphqls': `type Query {
  product: Product
}

type Product {
  id: ID!
  title: String!
}
`,
        'schemas/blog.graphqls': `type Query {
  post: Post
}

type Post {
  id: ID!
  legacySlug: String @deprecated(reason: "use slug")
}
`,
        'src/queries.ts': `import type { Schema as BlogSchema } from '../schemas/blog.graphqls'
import type { Schema as ShopSchema } from '../schemas/shop.graphqls'
import { createGazania } from 'gazania'

const shop = createGazania<ShopSchema>()
const blog = createGazania<BlogSchema>()

export const GetProduct = shop.query('GetProduct')
  .select($ => $.select([{
    product: $ => $.select(['id', 'title']),
  }]))

export const GetPost = blog.query('GetPost')
  .select($ => $.select([{
    post: $ => $.select(['id', 'legacySlug']),
  }]))
`,
      })

      // Non-strict: succeeds and emits deprecation warning from blog.graphqls, with default dir ('src')
      await expect(runExtract({
        cwd: dir,
        noEmit: true,
        silent: true,
      })).resolves.toBeUndefined()

      const warnings = mockStderr.mock.calls.map(c => c[0] as string)
      expect(warnings.some(msg => msg.includes('legacySlug') && msg.includes('use slug'))).toBe(true)

      // Strict: rejects deprecated field automatically without --schema or gazania.config.ts
      await expect(runExtract({
        cwd: dir,
        noEmit: true,
        silent: true,
        strict: true,
      })).rejects.toThrow('strict mode')
    }
    finally {
      mockStderr.mockRestore()
    }
  })

  it('fails validation when a query references a field missing from its inferred .graphqls schema', async () => {
    const mockStderr = vi.spyOn(stderr, 'write').mockImplementation((() => true) as any)
    try {
      const dir = createProject({
        'schemas/shop.graphqls': `type Query {
  product: Product
}

type Product {
  id: ID!
}
`,
        'src/bad.ts': `import type { Schema } from '../schemas/shop.graphqls'
import { createGazania } from 'gazania'

const shop = createGazania<Schema>()

export const BadProduct = shop.query('BadProduct')
  .select($ => $.select([{
    // @ts-expect-error testing GraphQL validation error against inferred .graphqls
    product: $ => $.select(['id', 'doesNotExist']),
  }]))
`,
      })

      await expect(runExtract({
        cwd: dir,
        noEmit: true,
        silent: true,
      })).rejects.toThrow('GraphQL validation failed')

      const errors = mockStderr.mock.calls.map(c => c[0] as string)
      expect(errors.some(msg => msg.includes('doesNotExist'))).toBe(true)
    }
    finally {
      mockStderr.mockRestore()
    }
  })

  it('auto-validates schemas registered under custom contentMapper extensions such as .gqls', async () => {
    const mockStderr = vi.spyOn(stderr, 'write').mockImplementation((() => true) as any)
    try {
      const dir = createProject({
        'schemas/custom.gqls': `type Query {
  hello: String!
}
`,
        'src/query.ts': `import type { Schema } from '../schemas/custom.gqls'
import { createGazania } from 'gazania'

const g = createGazania<Schema>()

export const Hello = g.query('Hello').select($ => $.select(['hello']))
`,
      }, ['.gqls'])

      await expect(runExtract({
        cwd: dir,
        noEmit: true,
        silent: true,
        strict: true,
      })).resolves.toBeUndefined()
    }
    finally {
      mockStderr.mockRestore()
    }
  })
})
