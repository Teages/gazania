/**
 * Compiler interfaces between the extraction pipeline and the native
 * TypeScript 7.1+ compiler client API (`typescript/sync` or
 * `@typescript/native/sync`).
 */
import type { Program } from 'estree'

/**
 * Minimal synchronous file-system interface for extract operations.
 * All methods are synchronous because TypeScript's sync compiler API is synchronous.
 *
 * For Node.js runtimes, import `nodeFileSystem` from `gazania/extract/node`.
 * For virtual/test environments, preload files into memory before passing.
 */
export interface ExtractFS {
  /** Read file contents. Return `undefined` if file doesn't exist. */
  readFile: (path: string) => string | undefined
  /**
   * Recursively list files in a directory, filtered by extensions.
   * Should exclude `node_modules` and `.git` directories.
   */
  readDirectory: (
    path: string,
    extensions?: readonly string[],
    excludes?: readonly string[] | undefined,
    includes?: readonly string[] | undefined,
    depth?: number,
  ) => string[]
  /**
   * Check if a file exists. Optional — if not provided, falls back to
   * `readFile(path) !== undefined`. Providing this is recommended for performance.
   */
  fileExists?: (path: string) => boolean
}

/** Filesystem view used by the compiler driver, with optional path/directory helpers. */
export type ExtractSystem = ExtractFS & {
  resolvePath?: (path: string) => string
  getCurrentDirectory?: () => string
  directoryExists?: (path: string) => boolean
  getDirectories?: (path: string) => string[]
}

/**
 * Opaque compiler type handle. All type inspection happens inside the
 * driver (see `ExtractChecker.stringPropertyOf`); passing raw handles
 * through the interface keeps them round-trippable to the compiler.
 */
export type ExtractType = object

/** Opaque symbol handle. Only the checker may operate on it. */
export type ExtractSymbol = object

/**
 * Minimal node view over the native compiler's AST. Structure is primarily
 * reached through `kind` + `forEachChild`, with optional `name`/`initializer`
 * getters for variable declarations.
 */
export interface ExtractNode {
  readonly kind: number
  readonly text?: string
  readonly fileName?: string
  readonly pos?: number
  readonly end?: number
  readonly name?: ExtractNode
  readonly initializer?: ExtractNode
  getStart?: (sourceFile?: unknown) => number
  forEachChild: (cb: (node: ExtractNode) => void, cbArray?: (nodes: readonly ExtractNode[]) => void) => void
}

export type ExtractSourceFile = ExtractNode

/** SyntaxKind values used by the extraction analysis. */
export interface ExtractSyntaxKinds {
  ImportDeclaration: number
  ImportClause: number
  NamespaceImport: number
  NamedImports: number
  ImportSpecifier: number
  VariableDeclaration: number
  Identifier: number
  StringLiteral: number
}

/** The TypeChecker queries the pipeline performs. */
export interface ExtractChecker {
  getTypeAtLocation: (node: ExtractNode) => ExtractType
  getPropertyOfType: (type: ExtractType, propertyName: string) => ExtractSymbol | undefined
  getTypeOfSymbol: (symbol: ExtractSymbol) => ExtractType
  getSymbolAtLocation: (node: ExtractNode) => ExtractSymbol | undefined
  getExportsOfModule: (symbol: ExtractSymbol) => readonly ExtractSymbol[]
  /**
   * Read a string-literal-valued property off a type (e.g. the
   * `$fragmentName` / `~schemaHash` markers). Returns null when the
   * property is missing or not a string literal.
   *
   * `location` (the node whose type was queried) unlocks the non-widened
   * lookup when `getTypeOfSymbol` widens to `string`.
   */
  stringPropertyOf: (type: ExtractType, propertyName: string, location?: ExtractNode) => string | null
}

/**
 * Parsed tsconfig for extraction.
 *
 * `contentMapperExtensions` lists the extensions the tsconfig delegates to
 * content mappers (`tsconfig.json` `contentMappers`). Files with these
 * extensions are type-checked and scanned from mapper-produced virtual
 * content at their original path.
 */
export interface ParsedConfig {
  readonly fileNames: readonly string[]
  readonly options: object
  readonly raw?: unknown
  readonly contentMapperExtensions?: readonly string[]
  /** Extensions registered to `package: "gazania"` in `tsconfig.json` `contentMappers` (e.g. `.graphqls`). */
  readonly schemaMapperExtensions?: readonly string[]
}

/** Import specifier -> source file resolver. */
export interface ModuleResolver {
  resolve: (modulePath: string, fromFile: string) => string | undefined
}

/** Node map from ESTree AST nodes to compiler nodes (for checker queries). */
export type EstreeNodeMap = WeakMap<object, ExtractNode>

export interface ParsedBlockResult {
  ast: Program
  nodeMap?: EstreeNodeMap
}

/**
 * Maps offsets in a mapper-produced virtual text back to the original file,
 * for manifest source locations. Ranges crossing segment boundaries come
 * back endpoint-mapped; synthesized gaps collapse to an insertion point.
 */
export interface SourceSpanMapper {
  virtualToOriginalSpan: (virtualStart: number, virtualEnd: number) => { start: number, end: number } | undefined
}

/**
 * A compiler program with type-checking capability, plus the syntax helpers
 * needed to walk its ASTs.
 */
export interface CompilerProgram {
  getSourceFile: (filePath: string) => ExtractSourceFile | undefined
  /** Return every source file path loaded into the program (including imported content-mapped files). */
  getSourceFileNames?: () => readonly string[]
  readonly checker: ExtractChecker
  readonly syntax: ExtractSyntaxKinds
  /**
   * Whether this file's program content comes from a content mapper (present
   * at its original path with mapper-transformed text).
   */
  isMappedSource: (filePath: string) => boolean
  /**
   * The mapper-produced program text for this file, when a content mapper
   * covers it. Statements are preserved verbatim, so it doubles as the
   * static-analysis block for the file.
   */
  getMappedSource: (filePath: string) => string | undefined
  /**
   * Offset remapper for `getMappedSource(filePath)` text — virtual offsets
   * back to original-file offsets, for manifest source locations.
   */
  getSpanMapper: (filePath: string) => SourceSpanMapper | undefined
  /**
   * Parse a source block with ESTree and return the position-exact mapping
   * to compiler nodes.
   */
  parseBlock: (code: string, filePath: string, isJSX: boolean) => ParsedBlockResult
  /** Release program and snapshot resources. */
  dispose: () => void
}

/**
 * Native TypeScript 7.1+ compiler driver.
 * All methods are synchronous; the driver spawns the compiler server process
 * lazily and reuses it across calls on the same driver instance.
 */
export interface CompilerDriver {
  parseTSConfig: (tsconfigPath: string, system: ExtractSystem) => ParsedConfig
  systemFromFS: (fs: ExtractFS) => ExtractSystem
  createModuleResolver: (parsed: ParsedConfig, system: ExtractSystem) => ModuleResolver
  createTypeCheckerProgram: (parsed: ParsedConfig, system: ExtractSystem) => CompilerProgram
  /** Release the compiler's server process after an extraction run. */
  disposeServer: () => void
}
