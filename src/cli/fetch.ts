import type { SchemaLoader } from './config'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, relative, resolve } from 'node:path'
import { cwd as getCwd, stderr, stdout } from 'node:process'
import { resolveSchema } from './loader'

export interface FetchCommandOptions {
  source: string
  output?: string | null
  headers?: string[]
  method?: string
  silent?: boolean
  cwd?: string
}

export function parseHeaderFlags(rawHeaders: readonly string[] = []): Record<string, string> {
  const headers: Record<string, string> = {}
  for (const raw of rawHeaders) {
    const separator = raw.indexOf(':')
    if (separator === -1) {
      throw new Error(`Invalid header "${raw}". Expected "Name: Value" format.`)
    }
    const name = raw.slice(0, separator).trim()
    const value = raw.slice(separator + 1).trim()
    if (!name) {
      throw new Error(`Invalid header "${raw}". Header name must not be empty.`)
    }
    headers[name] = value
  }
  return headers
}

function parseHttpMethod(method: string | undefined): 'GET' | 'POST' | undefined {
  if (method === undefined) {
    return undefined
  }
  const normalized = method.toUpperCase()
  if (normalized !== 'GET' && normalized !== 'POST') {
    throw new Error(`Invalid HTTP method "${method}". Expected "GET" or "POST".`)
  }
  return normalized
}

export async function runFetch(options: FetchCommandOptions): Promise<void> {
  const { source, output = null, silent = false, cwd = getCwd() } = options
  if (!source || source.trim() === '') {
    throw new Error('Schema source is required. Usage: gazania fetch <source> [options]')
  }

  const headers = parseHeaderFlags(options.headers)
  const method = parseHttpMethod(options.method)
  const isUrl = source.startsWith('http://') || source.startsWith('https://')

  if (!isUrl && (Object.keys(headers).length > 0 || method !== undefined)) {
    throw new Error('--header and --method are only supported for HTTP/HTTPS URL sources.')
  }

  const loader: SchemaLoader = isUrl
    ? {
        url: source,
        ...(Object.keys(headers).length > 0
          ? { headers }
          : {}),
        ...(method
          ? { method }
          : {}),
      }
    : resolve(cwd, source)

  const sdl = await resolveSchema(loader)
  const content = sdl.endsWith('\n')
    ? sdl
    : `${sdl}\n`

  if (output === null || output === '-') {
    stdout.write(content)
    return
  }

  const outputPath = resolve(cwd, output)
  await mkdir(dirname(outputPath), { recursive: true })
  await writeFile(outputPath, content, 'utf-8')

  if (!silent) {
    stderr.write(`Schema written to ${relative(cwd, outputPath) || outputPath}\n`)
  }
}

if (import.meta.vitest) {
  const { describe, it, expect, beforeEach, afterEach, vi } = import.meta.vitest
  const { Buffer } = await import('node:buffer')
  const { createServer } = await import('node:http')
  const { mkdir: mkdirTest, readFile, rm, writeFile: writeFileTest } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { randomUUID } = await import('node:crypto')
  const { buildSchema, graphql, introspectionFromSchema } = await import('graphql')

  const TEST_SDL = `
    scalar URL @specifiedBy(url: "https://tools.ietf.org/html/rfc3986")

    input LookupInput @oneOf {
      id: ID
      email: String
    }

    type Query {
      hello(name: String = "world"): String!
      site: URL
      find(by: LookupInput!): String
    }
  `

  describe('parseHeaderFlags', () => {
    it('parses Name: Value headers and preserves colons in values', () => {
      expect(parseHeaderFlags([
        'Authorization: Bearer token:with:colons',
        'X-Custom:   value  ',
      ])).toEqual({
        'Authorization': 'Bearer token:with:colons',
        'X-Custom': 'value',
      })
    })

    it('throws on malformed header strings', () => {
      expect(() => parseHeaderFlags(['NoColonHere'])).toThrow('Expected "Name: Value"')
      expect(() => parseHeaderFlags([': empty-name'])).toThrow('Header name must not be empty')
    })
  })

  describe('runFetch', () => {
    let dir: string
    const mockStderr = vi.spyOn(stderr, 'write').mockImplementation((() => true) as any)

    beforeEach(async () => {
      dir = join(tmpdir(), `gazania-fetch-test-${randomUUID()}`)
      await mkdirTest(dir, { recursive: true })
    })

    afterEach(async () => {
      await rm(dir, { recursive: true, force: true })
      mockStderr.mockClear()
    })

    async function startMockGraphQLServer(opts: {
      schemaSdl?: string
      rejectModernIntrospection?: boolean
      onRequest?: (req: { method: string, headers: Record<string, string | string[] | undefined>, url: string }) => void
    } = {}) {
      const schema = buildSchema(opts.schemaSdl ?? TEST_SDL)
      const server = createServer(async (req, res) => {
        opts.onRequest?.({
          method: req.method ?? '',
          headers: req.headers,
          url: req.url ?? '',
        })

        let query = ''
        if (req.method === 'GET') {
          const parsedUrl = new URL(req.url ?? '/', 'http://127.0.0.1')
          query = parsedUrl.searchParams.get('query') ?? ''
        }
        else {
          const chunks: Uint8Array[] = []
          for await (const chunk of req) {
            chunks.push(typeof chunk === 'string'
              ? Buffer.from(chunk)
              : chunk as Uint8Array)
          }
          const body = JSON.parse(Buffer.concat(chunks).toString('utf-8')) as { query: string }
          query = body.query
        }

        if (opts.rejectModernIntrospection && (query.includes('isOneOf') || query.includes('specifiedByURL'))) {
          res.writeHead(400, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({
            errors: [
              { message: 'Cannot query field "isOneOf" on type "__Type".' },
            ],
          }))
          return
        }

        const result = await graphql({ schema, source: query })
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(result))
      })

      await new Promise<void>(resolveListen => server.listen(0, '127.0.0.1', resolveListen))
      const address = server.address() as { port: number }
      return {
        url: `http://127.0.0.1:${address.port}/graphql`,
        close: () => new Promise<void>(resolveClose => server.close(() => resolveClose())),
      }
    }

    it('fetches SDL from a URL with POST, headers, @specifiedBy, and @oneOf', async () => {
      let seenAuth: string | undefined
      let seenMethod: string | undefined
      const mock = await startMockGraphQLServer({
        onRequest: (req) => {
          seenMethod = req.method
          seenAuth = req.headers.authorization as string | undefined
        },
      })

      try {
        await runFetch({
          source: mock.url,
          output: 'nested/schema.graphqls',
          headers: ['Authorization: Bearer secret-123'],
          cwd: dir,
        })

        expect(seenMethod).toBe('POST')
        expect(seenAuth).toBe('Bearer secret-123')
        const written = await readFile(join(dir, 'nested/schema.graphqls'), 'utf-8')
        expect(written).toContain('type Query')
        expect(written).toContain('scalar URL @specifiedBy(url: "https://tools.ietf.org/html/rfc3986")')
        expect(written).toContain('input LookupInput @oneOf')
        expect(written.endsWith('\n')).toBe(true)
      }
      finally {
        await mock.close()
      }
    })

    it('falls back to baseline introspection when a server rejects newer introspection fields', async () => {
      const mock = await startMockGraphQLServer({
        schemaSdl: 'type Query { hello: String! }',
        rejectModernIntrospection: true,
      })

      try {
        await runFetch({
          source: mock.url,
          output: 'schema.graphqls',
          silent: true,
          cwd: dir,
        })

        const written = await readFile(join(dir, 'schema.graphqls'), 'utf-8')
        expect(written).toContain('type Query')
        expect(written).toContain('hello: String!')
      }
      finally {
        await mock.close()
      }
    })

    it('supports GET method for URL introspection', async () => {
      let seenMethod: string | undefined
      const mock = await startMockGraphQLServer({
        schemaSdl: 'type Query { ping: Boolean }',
        onRequest: (req) => {
          seenMethod = req.method
        },
      })

      try {
        await runFetch({
          source: mock.url,
          output: 'schema.graphqls',
          method: 'get',
          silent: true,
          cwd: dir,
        })

        expect(seenMethod).toBe('GET')
        const written = await readFile(join(dir, 'schema.graphqls'), 'utf-8')
        expect(written).toContain('ping: Boolean')
      }
      finally {
        await mock.close()
      }
    })

    it('converts a local introspection JSON file (both raw and wrapped in { data }) to SDL and writes to stdout by default', async () => {
      const schema = buildSchema('type Query { count: Int! }')
      const introspection = introspectionFromSchema(schema)
      await writeFileTest(join(dir, 'introspection.json'), JSON.stringify(introspection))
      await writeFileTest(join(dir, 'wrapped.json'), JSON.stringify({ data: introspection }))

      const mockStdout = vi.spyOn(stdout, 'write').mockImplementation((() => true) as any)
      try {
        await runFetch({
          source: 'introspection.json',
          cwd: dir,
        })

        const printed = mockStdout.mock.calls.map(c => c[0] as string).join('')
        expect(printed).toContain('type Query')
        expect(printed).toContain('count: Int!')

        mockStdout.mockClear()
        await runFetch({
          source: 'wrapped.json',
          cwd: dir,
        })
        const wrappedPrinted = mockStdout.mock.calls.map(c => c[0] as string).join('')
        expect(wrappedPrinted).toContain('count: Int!')
      }
      finally {
        mockStdout.mockRestore()
      }
    })

    it('writes to stdout when output is "-"', async () => {
      await writeFileTest(join(dir, 'local.graphql'), 'type Query { ok: Boolean }\n')
      const mockStdout = vi.spyOn(stdout, 'write').mockImplementation((() => true) as any)
      try {
        await runFetch({
          source: 'local.graphql',
          output: '-',
          cwd: dir,
        })
        const printed = mockStdout.mock.calls.map(c => c[0] as string).join('')
        expect(printed).toContain('ok: Boolean')
      }
      finally {
        mockStdout.mockRestore()
      }
    })

    it('rejects --header / --method on non-URL sources and invalid HTTP methods', async () => {
      await expect(runFetch({
        source: 'local.graphql',
        headers: ['Authorization: Bearer x'],
        cwd: dir,
      })).rejects.toThrow('--header and --method are only supported for HTTP/HTTPS URL sources')

      await expect(runFetch({
        source: 'https://api.example.com/graphql',
        method: 'DELETE',
        cwd: dir,
      })).rejects.toThrow('Invalid HTTP method')
    })
  })
}
