import type {
  CloseProjectParams,
  InitializeParams,
  InitializeResult,
  MapperDiagnostic,
  OpenProjectParams,
  OpenProjectResult,
  OptionDiagnostic,
  PositionEncoding,
  SpanMapping,
  TransformParams,
  TransformResult,
} from './protocol'
import type { SchemaTransformOptions } from './transform'
import { Buffer } from 'node:buffer'
import process from 'node:process'
import { setImmediate } from 'node:timers'
import { DiagnosticCode, transformSchema } from './transform'

/** Protocol revision this mapper speaks. */
export const CONTENT_MAPPER_PROTOCOL_VERSION = 1

/** Prefix used for diagnostics authored by this mapper. */
export const CONTENT_MAPPER_DIAGNOSTIC_SOURCE = 'gazania'

/** JSON-RPC error codes used by the server. */
export const JsonRpcErrorCode = {
  ParseError: -32700,
  InvalidRequest: -32600,
  MethodNotFound: -32601,
  InvalidParams: -32602,
  InternalError: -32603,
} as const

const HEADER_END = Buffer.from('\r\n\r\n')
const SUPPORTED_ENCODINGS: readonly PositionEncoding[] = ['utf-16', 'utf-8']

export interface ContentMapperRequest {
  jsonrpc?: '2.0'
  id?: string | number | null
  method?: string
  params?: unknown
}

export interface ContentMapperServerOptions {
  /** Stream that carries framed JSON-RPC requests, normally the child's stdin. */
  input: NodeJS.ReadableStream
  /** Stream that receives framed JSON-RPC responses, normally the child's stdout. */
  output: NodeJS.WritableStream
  /** Diagnostic prefix. Defaults to `gazania`. */
  diagnosticSource?: string
  /** Preferred coordinate space for reported offsets. Defaults to `utf-16`. */
  positionEncoding?: PositionEncoding
  /** Protocol revision reported to the host. */
  protocolVersion?: number
  /** Invoked when a frame cannot be understood or a response cannot be written. */
  onError?: (error: unknown) => void
  /** Invoked when the input stream closes. */
  onClose?: () => void
}

export interface ContentMapperServer {
  /** Stop reading requests and forget every open project. */
  dispose: () => void
}

interface ProjectState {
  options: SchemaTransformOptions
}

/**
 * Create a content mapper server on the given streams.
 *
 * The protocol is JSON-RPC 2.0 with LSP base-protocol framing, matching what
 * the TypeScript compiler's content-mapper host sends:
 *
 * ```
 * Content-Length: 87\r\n\r\n{"jsonrpc":"2.0","id":1,"method":"initialize",...}
 * ```
 *
 * Every project the host opens is remembered by its `projectHandle` so the
 * mapper's tsconfig `options` reach `transform`.
 */
export function createContentMapperServer(options: ContentMapperServerOptions): ContentMapperServer {
  const diagnosticSource = options.diagnosticSource ?? CONTENT_MAPPER_DIAGNOSTIC_SOURCE
  const preferredEncoding: PositionEncoding = options.positionEncoding ?? 'utf-16'
  const protocolVersion = options.protocolVersion ?? CONTENT_MAPPER_PROTOCOL_VERSION
  const projects = new Map<string, ProjectState>()

  let negotiatedEncoding: PositionEncoding = preferredEncoding
  let pending: Buffer = Buffer.alloc(0)
  let disposed = false
  let pendingWrites = 0
  let pendingErrorTicks = 0
  let outputDetached = false
  let pendingClose = false
  const reportedErrors = new WeakSet<object>()

  const reportError = (error: unknown): void => {
    // A failing Writable._write invokes both the write callback and the
    // stream's 'error' event with the same Error instance; report it once.
    if (error !== null && typeof error === 'object') {
      if (reportedErrors.has(error)) {
        return
      }
      reportedErrors.add(error)
    }
    options.onError?.(error)
  }

  const offListener = (
    stream: NodeJS.EventEmitter,
    event: string,
    listener: (...args: any[]) => void,
  ): void => {
    if (typeof stream.off === 'function') {
      stream.off(event, listener)
    }
    else if (typeof stream.removeListener === 'function') {
      stream.removeListener(event, listener)
    }
  }

  const maybeFinalizeOutput = (): void => {
    if (!disposed || pendingWrites > 0 || pendingErrorTicks > 0) {
      return
    }
    if (!outputDetached) {
      outputDetached = true
      offListener(options.output, 'error', reportError)
    }
    if (pendingClose) {
      pendingClose = false
      options.onClose?.()
    }
  }

  function write(message: unknown): void {
    if (disposed) {
      return
    }
    const body = JSON.stringify(message)
    const frame = `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`
    pendingWrites++
    let settled = false
    const onSettled = (error?: Error | null): void => {
      if (settled) {
        return
      }
      settled = true
      pendingWrites = Math.max(0, pendingWrites - 1)
      if (error) {
        reportError(error)
        // Node emits the stream 'error' event via process.nextTick after the
        // write callback (including when the callback ran inside a microtask);
        // defer detachment to setImmediate so nextTick always drains first.
        pendingErrorTicks++
        setImmediate(() => {
          pendingErrorTicks = Math.max(0, pendingErrorTicks - 1)
          maybeFinalizeOutput()
        })
        return
      }
      maybeFinalizeOutput()
    }
    try {
      options.output.write(frame, onSettled)
    }
    catch (error) {
      onSettled(error instanceof Error
        ? error
        : new Error(errorMessage(error)))
    }
  }

  function respond(id: string | number | null | undefined, result: unknown): void {
    // JSON-RPC 2.0 forbids responding to notifications (messages without `id`).
    if (id === undefined) {
      return
    }
    write({ jsonrpc: '2.0', id, result })
  }

  function reject(id: string | number | null | undefined, code: number, message: string): void {
    if (id === undefined) {
      return
    }
    write({
      jsonrpc: '2.0',
      id,
      error: { code, message },
    })
  }

  function initialize(params: InitializeParams | undefined): InitializeResult {
    const requested = params?.positionEncodings
    if (requested !== undefined && !Array.isArray(requested)) {
      throw new InvalidParamsError('`positionEncodings` must be an array of position encodings.')
    }
    if (requested && requested.length > 0) {
      const match = requested.includes(preferredEncoding)
        ? preferredEncoding
        : SUPPORTED_ENCODINGS.find(encoding => requested.includes(encoding))
      if (!match) {
        throw new InvalidParamsError(
          `No supported positionEncoding in [${requested.join(', ')}]; supported encodings: ${SUPPORTED_ENCODINGS.join(', ')}.`,
        )
      }
      negotiatedEncoding = match
    }
    else {
      negotiatedEncoding = preferredEncoding
    }
    return { protocolVersion, positionEncoding: negotiatedEncoding, diagnosticSource }
  }

  function openProject(params: OpenProjectParams): OpenProjectResult {
    const { options: rawOptions, diagnostics } = normalizeProjectOptions(params.options)
    projects.set(params.projectHandle, { options: rawOptions })
    return diagnostics.length > 0
      ? { optionDiagnostics: diagnostics }
      : {}
  }

  function transform(params: TransformParams): TransformResult {
    const state = projects.get(params.projectHandle)
    const { text, diagnostics, mappings } = transformSchema(params.content, state?.options)
    const encodedMappings = negotiatedEncoding === 'utf-8'
      ? mappings.map(mapping => encodeSpanMappingUtf8(mapping, text, params.content))
      : mappings
    const encodedDiagnostics = negotiatedEncoding === 'utf-8'
      ? diagnostics.map(diagnostic => encodeDiagnosticUtf8(diagnostic, params.content))
      : diagnostics
    return {
      text,
      extension: '.ts',
      mappings: encodedMappings,
      ...(encodedDiagnostics.length > 0
        ? { diagnostics: encodedDiagnostics }
        : {}),
    }
  }

  function handle(request: ContentMapperRequest): void {
    const { id, method, params } = request
    try {
      switch (method) {
        case 'initialize': {
          const initParams = params === undefined || params === null
            ? undefined
            : asObject<InitializeParams>(params, [])
          respond(id, initialize(initParams))
          return
        }
        case 'openProject': {
          respond(id, openProject(asObject<OpenProjectParams>(params, ['configFileName', 'projectHandle'])))
          return
        }
        case 'closeProject': {
          const { projectHandle } = asObject<CloseProjectParams>(params, ['projectHandle'])
          projects.delete(projectHandle)
          respond(id, null)
          return
        }
        case 'transform': {
          respond(id, transform(asObject<TransformParams>(params, ['fileName', 'content', 'projectHandle'])))
          return
        }
        default: {
          reject(id, JsonRpcErrorCode.MethodNotFound, `Unknown content mapper method: ${String(method)}`)
        }
      }
    }
    catch (error) {
      if (error instanceof InvalidParamsError) {
        reject(id, JsonRpcErrorCode.InvalidParams, error.message)
        return
      }
      reject(id, JsonRpcErrorCode.InternalError, errorMessage(error))
    }
  }

  function handlePayload(payload: string): void {
    let message: ContentMapperRequest
    try {
      message = JSON.parse(payload) as ContentMapperRequest
    }
    catch {
      reject(null, JsonRpcErrorCode.ParseError, 'Request body is not valid JSON')
      return
    }
    if (message === null || typeof message !== 'object' || typeof message.method !== 'string') {
      reject(null, JsonRpcErrorCode.InvalidRequest, 'Request must be a JSON-RPC request object')
      return
    }
    handle(message)
  }

  function read(): void {
    for (;;) {
      const headerEnd = pending.indexOf(HEADER_END)
      if (headerEnd === -1) {
        return
      }
      const contentLength = contentLengthOf(pending.subarray(0, headerEnd).toString('utf8'))
      if (contentLength === null) {
        // A frame without a usable length cannot be resynchronized.
        pending = Buffer.alloc(0)
        reportError(new Error('Received a content mapper request without a valid Content-Length header'))
        return
      }
      const bodyStart = headerEnd + HEADER_END.length
      if (pending.length < bodyStart + contentLength) {
        return
      }
      const payload = pending.subarray(bodyStart, bodyStart + contentLength).toString('utf8')
      pending = pending.subarray(bodyStart + contentLength)
      handlePayload(payload)
    }
  }

  const onData = (chunk: Buffer | string): void => {
    if (disposed) {
      return
    }
    const buffer = typeof chunk === 'string'
      ? Buffer.from(chunk, 'utf8')
      : chunk
    pending = pending.length === 0
      ? buffer
      : Buffer.concat([pending, buffer])
    try {
      read()
    }
    catch (error) {
      // Keep serving: a single malformed frame must not take the mapper down.
      reportError(error)
    }
  }

  const cleanup = (): boolean => {
    if (disposed) {
      return false
    }
    disposed = true
    projects.clear()
    offListener(options.input, 'data', onData)
    offListener(options.input, 'end', onEnd)
    offListener(options.input, 'close', onEnd)
    offListener(options.input, 'error', reportError)
    maybeFinalizeOutput()
    return true
  }

  function onEnd(): void {
    if (disposed) {
      return
    }
    pendingClose = true
    cleanup()
  }

  options.input.on('data', onData)
  options.input.on('end', onEnd)
  options.input.on('close', onEnd)
  options.input.on('error', reportError)
  options.output.on('error', reportError)
  if (typeof (options.input as { resume?: () => void }).resume === 'function') {
    ;(options.input as { resume: () => void }).resume()
  }

  return {
    dispose: () => {
      cleanup()
    },
  }
}

/**
 * Start a content mapper on the current process's stdio, exiting when the
 * compiler closes the connection.
 */
export function startContentMapperServer(options: {
  input?: NodeJS.ReadableStream
  output?: NodeJS.WritableStream
  onError?: (error: unknown) => void
} = {}): ContentMapperServer {
  return createContentMapperServer({
    input: options.input ?? process.stdin,
    output: options.output ?? process.stdout,
    onError: options.onError ?? ((error: unknown) => {
      process.stderr.write(`[gazania] content mapper: ${errorMessage(error)}\n`)
    }),
    onClose: () => {
      process.exit(0)
    },
  })
}

/** Convert a tsconfig `contentMappers` `options` object into transform options. */
export function normalizeProjectOptions(
  raw: unknown,
): { options: SchemaTransformOptions, diagnostics: OptionDiagnostic[] } {
  if (raw === undefined || raw === null) {
    return { options: {}, diagnostics: [] }
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      options: {},
      diagnostics: [
        { path: [], messageText: 'Gazania content mapper options must be an object.', code: DiagnosticCode.InvalidOption },
      ],
    }
  }

  const diagnostics: OptionDiagnostic[] = []
  const options: SchemaTransformOptions = {}
  const { scalars, ...rest } = raw as { scalars?: unknown } & Record<string, unknown>

  if (scalars !== undefined) {
    const normalizedScalars = normalizeScalars(scalars, diagnostics)
    if (normalizedScalars !== undefined) {
      options.scalars = normalizedScalars
    }
  }

  for (const key of Object.keys(rest)) {
    diagnostics.push({
      path: [key],
      messageText: `Unknown gazania content mapper option \`${key}\`.`,
      code: DiagnosticCode.InvalidOption,
    })
  }

  return { options, diagnostics }
}

function normalizeScalars(
  value: unknown,
  diagnostics: OptionDiagnostic[],
): SchemaTransformOptions['scalars'] | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    diagnostics.push({
      path: ['scalars'],
      messageText: '`scalars` must map scalar names to a TypeScript type or an `{ input, output }` pair of types.',
      code: DiagnosticCode.InvalidOption,
    })
    return undefined
  }

  const valid: NonNullable<SchemaTransformOptions['scalars']> = {}
  let hasValid = false

  for (const [name, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry === 'string') {
      if (entry.trim() === '') {
        diagnostics.push({
          path: ['scalars', name],
          messageText: `Scalar \`${name}\` must map to a non-empty TypeScript type string.`,
          code: DiagnosticCode.InvalidOption,
        })
      }
      else {
        valid[name] = entry
        hasValid = true
      }
      continue
    }

    if (entry !== null && typeof entry === 'object' && !Array.isArray(entry)) {
      const record = entry as Record<string, unknown>
      let entryValid = true
      for (const field of ['input', 'output'] as const) {
        const fieldValue = record[field]
        if (typeof fieldValue !== 'string' || fieldValue.trim() === '') {
          entryValid = false
          diagnostics.push({
            path: ['scalars', name, field],
            messageText: `Scalar \`${name}.${field}\` must be a non-empty TypeScript type string.`,
            code: DiagnosticCode.InvalidOption,
          })
        }
      }
      for (const extraKey of Object.keys(record)) {
        if (extraKey !== 'input' && extraKey !== 'output') {
          entryValid = false
          diagnostics.push({
            path: ['scalars', name, extraKey],
            messageText: `Unknown option \`${extraKey}\` for scalar \`${name}\`. Expected only \`input\` and \`output\`.`,
            code: DiagnosticCode.InvalidOption,
          })
        }
      }
      if (entryValid) {
        valid[name] = { input: record.input as string, output: record.output as string }
        hasValid = true
      }
      continue
    }

    diagnostics.push({
      path: ['scalars', name],
      messageText: `Scalar \`${name}\` must be a non-empty TypeScript type string or an \`{ input, output }\` object.`,
      code: DiagnosticCode.InvalidOption,
    })
  }

  return hasValid ? valid : undefined
}

class InvalidParamsError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InvalidParamsError'
  }
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xDC00 && code <= 0xDFFF
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xD800 && code <= 0xDBFF
}

function utf16SpanToUtf8(text: string, start: number, length: number): { start: number, length: number } {
  let clampedStart = Math.max(0, Math.min(start, text.length))
  let clampedEnd = Math.max(clampedStart, Math.min(clampedStart + Math.max(0, length), text.length))
  // Never slice in the middle of a valid UTF-16 surrogate pair; otherwise
  // Buffer.byteLength would encode a lone surrogate as 3-byte U+FFFD.
  if (clampedStart > 0 && clampedStart < text.length && isLowSurrogate(text.charCodeAt(clampedStart)) && isHighSurrogate(text.charCodeAt(clampedStart - 1))) {
    clampedStart -= 1
  }
  if (clampedEnd > 0 && clampedEnd < text.length && isLowSurrogate(text.charCodeAt(clampedEnd)) && isHighSurrogate(text.charCodeAt(clampedEnd - 1))) {
    clampedEnd += 1
  }
  return {
    start: Buffer.byteLength(text.slice(0, clampedStart), 'utf8'),
    length: Buffer.byteLength(text.slice(clampedStart, clampedEnd), 'utf8'),
  }
}

function encodeSpanMappingUtf8(mapping: SpanMapping, virtualText: string, originalText: string): SpanMapping {
  const [virtualStart, virtualLength, originalStart, originalLength, kind, features] = mapping
  const virtualSpan = utf16SpanToUtf8(virtualText, virtualStart, virtualLength)
  const originalSpan = utf16SpanToUtf8(originalText, originalStart, originalLength)
  if (features !== undefined) {
    return [
      virtualSpan.start,
      virtualSpan.length,
      originalSpan.start,
      originalSpan.length,
      kind,
      features,
    ]
  }
  if (kind !== undefined) {
    return [
      virtualSpan.start,
      virtualSpan.length,
      originalSpan.start,
      originalSpan.length,
      kind,
    ]
  }
  return [
    virtualSpan.start,
    virtualSpan.length,
    originalSpan.start,
    originalSpan.length,
  ]
}

function encodeDiagnosticUtf8(diagnostic: MapperDiagnostic, originalText: string): MapperDiagnostic {
  const span = utf16SpanToUtf8(originalText, diagnostic.start, diagnostic.length)
  return { ...diagnostic, start: span.start, length: span.length }
}

function asObject<T>(params: unknown, required: (keyof T & string)[]): T {
  if (params === null || typeof params !== 'object' || Array.isArray(params)) {
    throw new InvalidParamsError('Content mapper request is missing its params object')
  }
  for (const key of required) {
    if (!(key in params)) {
      throw new InvalidParamsError(`Content mapper request is missing "${key}"`)
    }
  }
  return params as T
}

function contentLengthOf(header: string): number | null {
  for (const line of header.split('\r\n')) {
    const separator = line.indexOf(':')
    if (separator === -1) {
      continue
    }
    if (line.slice(0, separator).trim().toLowerCase() !== 'content-length') {
      continue
    }
    const value = Number(line.slice(separator + 1).trim())
    return Number.isInteger(value) && value >= 0
      ? value
      : null
  }
  return null
}

function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : String(error)
}
