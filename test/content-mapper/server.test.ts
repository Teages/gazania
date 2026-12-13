import { Buffer } from 'node:buffer'
import { PassThrough, Writable } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CONTENT_MAPPER_DIAGNOSTIC_SOURCE,
  CONTENT_MAPPER_PROTOCOL_VERSION,
  createContentMapperServer,
  JsonRpcErrorCode,
  normalizeProjectOptions,
} from '../../src/content-mapper'

const SDL = 'type Query {\n  hello: String\n}\n'

function frame(message: unknown): Buffer {
  const body = JSON.stringify(message)
  return Buffer.concat([
    Buffer.from(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n`),
    Buffer.from(body),
  ])
}

interface Harness {
  send: (message: unknown) => void
  sendRaw: (chunk: Buffer | string) => void
  next: () => Promise<Record<string, any>>
  dispose: () => void
}

function createHarness(): Harness {
  const input = new PassThrough()
  const output = new PassThrough()
  const received: Record<string, any>[] = []
  let pending: Buffer = Buffer.alloc(0)

  output.on('data', (chunk: Buffer) => {
    pending = Buffer.concat([pending, chunk])
    for (;;) {
      const headerEnd = pending.indexOf('\r\n\r\n')
      if (headerEnd === -1) {
        return
      }
      const length = Number(/content-length:\s*(\d+)/i.exec(pending.subarray(0, headerEnd).toString())?.[1])
      const bodyStart = headerEnd + 4
      if (pending.length < bodyStart + length) {
        return
      }
      received.push(JSON.parse(pending.subarray(bodyStart, bodyStart + length).toString()))
      pending = pending.subarray(bodyStart + length)
    }
  })

  const server = createContentMapperServer({ input, output })

  return {
    send: message => input.write(frame(message)),
    sendRaw: chunk => input.write(chunk),
    next: async () => {
      await vi.waitFor(() => {
        if (received.length === 0) {
          throw new Error('No response yet')
        }
      })
      return received.shift()!
    },
    dispose: () => server.dispose(),
  }
}

describe('content mapper server', () => {
  let harness: Harness | undefined

  afterEach(() => {
    harness?.dispose()
    harness = undefined
  })

  it('negotiates the protocol on initialize', async () => {
    harness = createHarness()
    harness.send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        positionEncodings: ['utf-8', 'utf-16'],
      },
    })

    expect(await harness.next()).toEqual({
      jsonrpc: '2.0',
      id: 1,
      result: {
        protocolVersion: CONTENT_MAPPER_PROTOCOL_VERSION,
        positionEncoding: 'utf-16',
        diagnosticSource: CONTENT_MAPPER_DIAGNOSTIC_SOURCE,
      },
    })
  })

  it('transforms a .graphqls file into a schema module', async () => {
    harness = createHarness()
    harness.send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {},
    })
    await harness.next()
    harness.send({
      jsonrpc: '2.0',
      id: 2,
      method: 'openProject',
      params: { configFileName: '/tmp/tsconfig.json', projectHandle: 'gazania@0.0.0:0' },
    })
    await harness.next()
    harness.send({
      jsonrpc: '2.0',
      id: 3,
      method: 'transform',
      params: {
        fileName: '/tmp/schema.graphqls',
        content: SDL,
        projectHandle: 'gazania@0.0.0:0',
      },
    })

    const response = await harness.next()
    const result = response.result
    expect(result.extension).toBe('.ts')
    expect(result.text).toContain('export type Schema = __Gazania_DefineSchema<{')
    expect(result.text).toContain(`Query: Type_Query`)
    expect(result.diagnostics).toBeUndefined()
    expect(result.mappings).toEqual([
      [
        0,
        result.text.length,
        0,
        SDL.length,
        1,
        1048575,
      ],
    ])
  })

  it('forwards tsconfig mapper options to the transform', async () => {
    harness = createHarness()
    harness.send({
      jsonrpc: '2.0',
      id: 1,
      method: 'openProject',
      params: {
        configFileName: '/tmp/tsconfig.json',
        projectHandle: 'p',
        options: {
          scalars: { Date: 'string' },
        },
      },
    })
    expect((await harness.next()).result).toEqual({})

    harness.send({
      jsonrpc: '2.0',
      id: 2,
      method: 'transform',
      params: { fileName: '/tmp/schema.graphqls', content: 'scalar Date\ntype Query { now: Date }\n', projectHandle: 'p' },
    })

    expect((await harness.next()).result.text).toContain(`__Gazania_ScalarType<'Date', string, string>`)
  })

  it('reports invalid mapper options on openProject with precise paths', async () => {
    harness = createHarness()
    harness.send({
      jsonrpc: '2.0',
      id: 1,
      method: 'openProject',
      params: {
        configFileName: '/tmp/tsconfig.json',
        projectHandle: 'p',
        options: {
          scalars: {
            Date: 1,
            Empty: '   ',
            Custom: { input: 'string', output: '', extra: true },
          },
          typo: true,
        },
      },
    })

    const { result } = await harness.next()
    expect(result.optionDiagnostics.map((d: any) => d.path)).toEqual([
      ['scalars', 'Date'],
      ['scalars', 'Empty'],
      ['scalars', 'Custom', 'output'],
      ['scalars', 'Custom', 'extra'],
      ['typo'],
    ])
  })

  it('negotiates utf-8 positionEncoding and encodes diagnostic and mapping offsets in bytes', async () => {
    harness = createHarness()
    harness.send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        positionEncodings: ['utf-8'],
      },
    })
    expect((await harness.next()).result.positionEncoding).toBe('utf-8')

    // Multi-byte UTF-8 prefix (`"""中文🚀"""`) shifts byte offset relative to UTF-16 code units.
    const sdl = '"""中文🚀"""\ntype Query {\n  u: Ghost\n}\n'
    harness.send({
      jsonrpc: '2.0',
      id: 2,
      method: 'transform',
      params: { fileName: '/tmp/schema.graphqls', content: sdl, projectHandle: 'p' },
    })

    const { result } = await harness.next()
    const ghostUtf16 = sdl.indexOf('Ghost')
    const ghostUtf8 = Buffer.byteLength(sdl.slice(0, ghostUtf16), 'utf8')
    expect(ghostUtf8).toBeGreaterThan(ghostUtf16)
    expect(result.diagnostics).toHaveLength(1)
    expect(result.diagnostics[0].start).toBe(ghostUtf8)
    expect(result.diagnostics[0].length).toBe(Buffer.byteLength('Ghost', 'utf8'))
    expect(result.mappings[0][3]).toBe(Buffer.byteLength(sdl, 'utf8'))

    // Syntax error directly on an astral character (4-byte UTF-8 / surrogate pair)
    // must report full 4-byte length without splitting the surrogate pair.
    const astralErrorSdl = 'type Query { a: String }\n🚀'
    harness.send({
      jsonrpc: '2.0',
      id: 3,
      method: 'transform',
      params: { fileName: '/tmp/astral.graphqls', content: astralErrorSdl, projectHandle: 'p' },
    })
    const astralResult = (await harness.next()).result
    expect(astralResult.diagnostics).toHaveLength(1)
    expect(astralResult.diagnostics[0].start).toBe(Buffer.byteLength('type Query { a: String }\n', 'utf8'))
    expect(astralResult.diagnostics[0].length).toBe(Buffer.byteLength('🚀', 'utf8'))
    expect(astralResult.mappings[0][3]).toBe(Buffer.byteLength(astralErrorSdl, 'utf8'))

    // Valid SDL with non-ASCII JSDoc also converts virtual text length to UTF-8 bytes.
    const validNonAsciiSdl = '"""中文🚀"""\ntype Query { hello: String }\n'
    harness.send({
      jsonrpc: '2.0',
      id: 4,
      method: 'transform',
      params: { fileName: '/tmp/valid.graphqls', content: validNonAsciiSdl, projectHandle: 'p' },
    })
    const validResult = (await harness.next()).result
    expect(validResult.diagnostics).toBeUndefined()
    expect(validResult.mappings[0][1]).toBe(Buffer.byteLength(validResult.text, 'utf8'))
    expect(validResult.mappings[0][1]).toBeGreaterThan(validResult.text.length)
  })

  it('rejects initialize when host offers no supported positionEncoding', async () => {
    harness = createHarness()
    harness.send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        positionEncodings: ['utf-32'],
      },
    })

    const response = await harness.next()
    expect(response.id).toBe(1)
    expect(response.error.code).toBe(JsonRpcErrorCode.InvalidParams)
  })

  it('does not respond to JSON-RPC notifications (messages without id)', async () => {
    harness = createHarness()
    // Notification with unknown method and notification with valid method
    harness.send({ jsonrpc: '2.0', method: 'initialized', params: {} })
    harness.send({ jsonrpc: '2.0', method: 'unknownNotification' })
    // Follow up with a real request; the first response must belong to id=42.
    harness.send({
      jsonrpc: '2.0',
      id: 42,
      method: 'initialize',
      params: {},
    })

    const response = await harness.next()
    expect(response.id).toBe(42)
    expect(response.result.protocolVersion).toBe(CONTENT_MAPPER_PROTOCOL_VERSION)
  })

  it('returns mapper diagnostics for an invalid schema', async () => {
    harness = createHarness()
    harness.send({
      jsonrpc: '2.0',
      id: 1,
      method: 'transform',
      params: { fileName: '/tmp/schema.graphqls', content: 'query Foo { hello }\n', projectHandle: 'unknown' },
    })

    const { result } = await harness.next()
    expect(result.text).toBe('export {}\n')
    expect(result.diagnostics).toHaveLength(1)
    expect(result.diagnostics[0].code).toBe(1002)
  })

  it('forgets projects when they are closed', async () => {
    harness = createHarness()
    harness.send({
      jsonrpc: '2.0',
      id: 1,
      method: 'openProject',
      params: {
        configFileName: '/tmp/tsconfig.json',
        projectHandle: 'p',
        options: {
          scalars: { Date: 'string' },
        },
      },
    })
    await harness.next()
    harness.send({
      jsonrpc: '2.0',
      id: 2,
      method: 'closeProject',
      params: { projectHandle: 'p' },
    })
    expect((await harness.next()).result).toBeNull()

    harness.send({
      jsonrpc: '2.0',
      id: 3,
      method: 'transform',
      params: { fileName: '/tmp/schema.graphqls', content: 'scalar Date\ntype Query { now: Date }\n', projectHandle: 'p' },
    })
    expect((await harness.next()).result.text).toContain(`__Gazania_ScalarType<'Date', unknown, unknown>`)
  })

  it('reassembles requests split across chunks', async () => {
    harness = createHarness()
    const request = frame({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {},
    })
    harness.sendRaw(request.subarray(0, 12))
    harness.sendRaw(request.subarray(12, 40))
    harness.sendRaw(request.subarray(40))

    const response = await harness.next()
    expect(response.id).toBe(1)
    expect(response.result.positionEncoding).toBe('utf-16')
  })

  it('rejects unknown methods', async () => {
    harness = createHarness()
    harness.send({ jsonrpc: '2.0', id: 7, method: 'nope' })

    const response = await harness.next()
    expect(response.id).toBe(7)
    expect(response.error.code).toBe(JsonRpcErrorCode.MethodNotFound)
  })

  it('rejects malformed JSON with a parse error', async () => {
    harness = createHarness()
    harness.sendRaw('Content-Length: 7\r\n\r\nnotjson')

    const response = await harness.next()
    expect(response.id).toBeNull()
    expect(response.error.code).toBe(JsonRpcErrorCode.ParseError)
  })

  it('forwards output-stream errors to onError and removes listeners on dispose and input end', async () => {
    const input = new PassThrough()
    const output = new PassThrough()
    const onError = vi.fn()
    const server = createContentMapperServer({ input, output, onError })

    const err = new Error('broken pipe')
    output.emit('error', err)
    expect(onError).toHaveBeenCalledWith(err)

    server.dispose()
    expect(output.listenerCount('error')).toBe(0)

    // Input termination before dispose() also detaches the output listener.
    const input2 = new PassThrough()
    const onError2 = vi.fn()
    let resolveClosed!: () => void
    const closed = new Promise<void>((resolve) => {
      resolveClosed = resolve
    })
    const onClose2 = vi.fn(() => resolveClosed())
    const server2 = createContentMapperServer({
      input: input2,
      output,
      onError: onError2,
      onClose: onClose2,
    })
    expect(output.listenerCount('error')).toBe(1)

    input2.end()
    await closed
    expect(onClose2).toHaveBeenCalledTimes(1)
    expect(output.listenerCount('error')).toBe(0)

    // Subsequent dispose() stays idempotent.
    server2.dispose()
    expect(output.listenerCount('error')).toBe(0)
  })

  it('keeps output error listener active until pending writes settle on input end or dispose', async () => {
    // 1. Failing async write after input.end(): error reaches onError once,
    //    process does not see an unhandled 'error' event, then listener detaches and onClose fires.
    let finishWrite!: (err?: Error | null) => void
    const failingOutput = new Writable({
      write(_chunk, _encoding, callback) {
        finishWrite = callback
      },
    })
    const input = new PassThrough()
    const onError = vi.fn()
    let resolveClosed!: () => void
    const closed = new Promise<void>((resolve) => {
      resolveClosed = resolve
    })
    const onClose = vi.fn(() => resolveClosed())

    createContentMapperServer({
      input,
      output: failingOutput,
      onError,
      onClose,
    })
    input.write(frame({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {},
    }))
    input.end()
    await new Promise(resolve => setImmediate(resolve))

    // Write is still pending: listener stays attached and onClose has not fired yet.
    expect(failingOutput.listenerCount('error')).toBe(1)
    expect(onClose).not.toHaveBeenCalled()

    const writeErr = new Error('async write failure')
    finishWrite(writeErr)
    await closed

    expect(onError).toHaveBeenCalledTimes(1)
    expect(onError).toHaveBeenCalledWith(writeErr)
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(failingOutput.listenerCount('error')).toBe(0)

    // 2. Failing async write after explicit dispose(): error still reaches onError once, then detaches.
    let finishWrite2!: (err?: Error | null) => void
    const failingOutput2 = new Writable({
      write(_chunk, _encoding, callback) {
        finishWrite2 = callback
      },
    })
    const input2 = new PassThrough()
    const onError2 = vi.fn()
    const server2 = createContentMapperServer({ input: input2, output: failingOutput2, onError: onError2 })
    input2.write(frame({
      jsonrpc: '2.0',
      id: 2,
      method: 'initialize',
      params: {},
    }))
    await new Promise(resolve => setImmediate(resolve))
    server2.dispose()

    expect(failingOutput2.listenerCount('error')).toBe(1)
    const writeErr2 = new Error('dispose write failure')
    finishWrite2(writeErr2)
    await new Promise(resolve => setImmediate(resolve))
    await new Promise(resolve => setImmediate(resolve))

    expect(onError2).toHaveBeenCalledTimes(1)
    expect(onError2).toHaveBeenCalledWith(writeErr2)
    expect(failingOutput2.listenerCount('error')).toBe(0)

    // 3. Successful async write after input.end(): listener detaches and onClose fires once write completes.
    let finishWrite3!: (err?: Error | null) => void
    const slowOutput = new Writable({
      write(_chunk, _encoding, callback) {
        finishWrite3 = callback
      },
    })
    const input3 = new PassThrough()
    const onError3 = vi.fn()
    let resolveClosed3!: () => void
    const closed3 = new Promise<void>((resolve) => {
      resolveClosed3 = resolve
    })
    const onClose3 = vi.fn(() => resolveClosed3())

    createContentMapperServer({
      input: input3,
      output: slowOutput,
      onError: onError3,
      onClose: onClose3,
    })
    input3.write(frame({
      jsonrpc: '2.0',
      id: 3,
      method: 'initialize',
      params: {},
    }))
    input3.end()
    await new Promise(resolve => setImmediate(resolve))

    expect(slowOutput.listenerCount('error')).toBe(1)
    expect(onClose3).not.toHaveBeenCalled()

    finishWrite3()
    await closed3

    expect(onError3).not.toHaveBeenCalled()
    expect(onClose3).toHaveBeenCalledTimes(1)
    expect(slowOutput.listenerCount('error')).toBe(0)

    // 4. Input stream errors also forward to onError and clean up listeners.
    const input4 = new PassThrough()
    const output4 = new PassThrough()
    const onError4 = vi.fn()
    const server4 = createContentMapperServer({ input: input4, output: output4, onError: onError4 })
    const readErr = new Error('input read failure')
    input4.emit('error', readErr)
    expect(onError4).toHaveBeenCalledWith(readErr)
    server4.dispose()
    expect(input4.listenerCount('error')).toBe(0)
    expect(output4.listenerCount('error')).toBe(0)
  })
})

describe('normalizeProjectOptions', () => {
  it('accepts missing options', () => {
    expect(normalizeProjectOptions(undefined)).toEqual({ options: {}, diagnostics: [] })
  })

  it('accepts string and { input, output } scalars', () => {
    const { options, diagnostics } = normalizeProjectOptions({
      scalars: {
        Date: 'string',
        JSON: { input: 'unknown', output: 'unknown' },
      },
    })

    expect(diagnostics).toEqual([])
    expect(options.scalars).toEqual({
      Date: 'string',
      JSON: { input: 'unknown', output: 'unknown' },
    })
  })

  it('keeps valid scalars while reporting invalid siblings', () => {
    const { options, diagnostics } = normalizeProjectOptions({
      scalars: { Date: 'string', Bad: '' },
    })
    expect(options.scalars).toEqual({ Date: 'string' })
    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0]!.path).toEqual(['scalars', 'Bad'])
  })

  it('reports non-object options', () => {
    const { diagnostics } = normalizeProjectOptions('nope')
    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0]!.path).toEqual([])
  })
})
