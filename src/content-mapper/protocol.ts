/**
 * Type definitions for the TypeScript content mapper protocol.
 *
 * A content mapper is a child process started by the TypeScript compiler
 * (>= 7.1) for packages registered in a tsconfig's `contentMappers`. It talks
 * JSON-RPC 2.0 over stdio using the LSP base protocol framing
 * (`Content-Length: <bytes>\r\n\r\n<json>`), and turns file content TypeScript
 * cannot parse natively into a virtual TypeScript module plus span mappings.
 *
 * Positions and lengths in this protocol are absolute offsets in the
 * `positionEncoding` chosen during `initialize`.
 *
 * @see https://github.com/microsoft/typescript-go/pull/4712
 */

/** Coordinate space used for every position and length the mapper reports. */
export type PositionEncoding = 'utf-8' | 'utf-16'

/** File extensions TypeScript can parse; the virtual module must use one. */
export type VirtualExtension
  = | '.js'
    | '.jsx'
    | '.mjs'
    | '.cjs'
    | '.ts'
    | '.tsx'
    | '.mts'
    | '.cts'
    | '.json'

/** JSON-RPC methods the compiler sends. */
export type ContentMapperMethod = 'initialize' | 'openProject' | 'closeProject' | 'transform'

export interface InitializeParams {
  /** Protocol revision. Absent on hosts predating negotiation. */
  protocolVersion?: number
  /** Encodings the host accepts; the mapper must pick one of them. */
  positionEncodings?: readonly PositionEncoding[]
  /** BCP 47 locale requested for diagnostics. */
  locale?: string
}

export interface InitializeResult {
  /** Protocol revision the mapper speaks. */
  protocolVersion: number
  positionEncoding: PositionEncoding
  /**
   * Prefix used for every diagnostic the mapper reports. Must not be `ts`,
   * `tsc`, `typescript`, or a file extension TypeScript knows.
   */
  diagnosticSource: string
}

export interface OpenProjectParams {
  /** Absolute tsconfig path, or an empty string for a config-less project. */
  configFileName: string
  /** Opaque handle the host uses for every subsequent request of this project. */
  projectHandle: string
  /** The `options` object of the matching tsconfig `contentMappers` entry. */
  options?: Record<string, unknown>
  /** The project's effective compiler options. */
  compilerOptions?: Record<string, unknown>
}

/** A diagnostic about one value of the mapper's `options` object. */
export interface OptionDiagnostic {
  /** Property names and array indexes relative to the options object. */
  path: (string | number)[]
  messageText: string
  code: number
}

export interface OpenProjectResult {
  /** Diagnostics for invalid values in this mapper's `contentMappers` options. */
  optionDiagnostics?: OptionDiagnostic[]
}

export interface CloseProjectParams {
  projectHandle: string
}

export interface TransformParams {
  fileName: string
  /** Original text of the `.graphqls` file. */
  content: string
  projectHandle: string
}

/** How positions inside a mapped span relate to the original text. */
export type SpanMapKind = 0 | 1 | 2

export const spanMapKind = {
  /** Same length and content in both texts; interior positions map 1:1. */
  Verbatim: 0,
  /** Different length and content; interior positions clamp to the endpoints. */
  Atom: 1,
  /** Atom geometry that additionally asserts both texts name the same entity. */
  Alias: 2,
} as const satisfies Record<string, SpanMapKind>

/** Language-service features allowed to use a span mapping. */
export type SpanMapFeature = number

export const spanMapFeature = {
  None: 0,
  Hover: 1 << 0,
  SignatureHelp: 1 << 1,
  Completion: 1 << 2,
  Definition: 1 << 3,
  TypeDefinition: 1 << 4,
  Implementation: 1 << 5,
  References: 1 << 6,
  DocumentHighlights: 1 << 7,
  Rename: 1 << 8,
  CallHierarchy: 1 << 9,
  CodeActions: 1 << 10,
  Formatting: 1 << 11,
  InlayHints: 1 << 12,
  SemanticTokens: 1 << 13,
  FoldingRanges: 1 << 14,
  SelectionRanges: 1 << 15,
  LinkedEditing: 1 << 16,
  AutoInsert: 1 << 17,
  DocumentSymbols: 1 << 18,
  CodeLens: 1 << 19,
  /** Enables every feature. */
  All: (1 << 20) - 1,
} as const satisfies Record<string, SpanMapFeature>

/**
 * One segment of the virtual-to-original span map.
 *
 * Positions and lengths are absolute offsets in the negotiated
 * `positionEncoding`.
 */
export type SpanMapping = [
  virtualStart: number,
  virtualLength: number,
  originalStart: number,
  originalLength: number,
  kind?: SpanMapKind,
  features?: SpanMapFeature,
]

export interface MappedOutput {
  /** Valid TypeScript/JavaScript/JSON text the virtual module consists of. */
  text: string
  /** How TypeScript parses `text`. */
  extension: VirtualExtension
  /**
   * Segments that tie `text` back to the original file. Omit or leave empty
   * for entirely synthesized output.
   */
  mappings?: SpanMapping[]
}

/** A diagnostic the mapper reports against the original file. */
export interface MapperDiagnostic {
  messageText: string
  /** Absolute offset in the negotiated `positionEncoding`. */
  start: number
  length: number
  code: number
}

export interface TransformResult extends MappedOutput {
  /** Diagnostics in the original content, e.g. GraphQL syntax errors. */
  diagnostics?: MapperDiagnostic[]
  /** Extra virtual files associated with this input. */
  supplemental?: MappedOutput[]
}
