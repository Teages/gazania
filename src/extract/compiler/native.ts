import type { Node as NativeNode, SourceFile as NativeSourceFile } from '@typescript/native/ast'
import type { FileSystemCallbacks } from '@typescript/native/fs'
import type {
  CreateSnapshotParams,
  Checker as NativeChecker,
  Type as NativeType,
  Snapshot,
} from '@typescript/native/sync'
/**
 * Compiler driver for the native TypeScript compiler client API
 * (`typescript/sync` or `@typescript/native/sync`, shipped by TypeScript >= 7.1).
 *
 * The driver spawns the compiler's bundled server process lazily, keeps one
 * snapshot per extraction run, and maps ESTree nodes position-exactly onto
 * native compiler nodes (including files provided via tsconfig `contentMappers`).
 */
import type { Program as EstreeProgram } from 'estree'
import type {
  CompilerDriver,
  CompilerProgram,
  EstreeNodeMap,
  ExtractChecker,
  ExtractFS,
  ExtractNode,
  ExtractSyntaxKinds,
  ExtractSystem,
  ExtractType,
  ModuleResolver,
  ParsedBlockResult,
  ParsedConfig,
} from './types'
import { parseSource } from '../parse'
import { walkAST } from '../walk'

type SyncModule = typeof import('@typescript/native/sync')
type AstModule = typeof import('@typescript/native/ast')
type FsModule = typeof import('@typescript/native/fs')
type NativeAPI = InstanceType<SyncModule['API']>
type NativeModuleResolver = ReturnType<NativeAPI['createModuleResolver']>

/**
 * The native client's node/symbol objects and our seam interfaces describe
 * the same compiler objects from opposite sides of the RPC boundary; convert
 * at this driver boundary only.
 */
function toNative<T>(value: unknown): T {
  return value as T
}

const NULLABLE_FLAGS = 4 | 8 // TypeFlags.Undefined | TypeFlags.Null

/** Normalize `/`-separated paths, collapsing `.` and `..` segments. */
function normalizePath(path: string): string {
  const isAbsolute = path.startsWith('/')
  const out: string[] = []
  for (const segment of path.split('/')) {
    if (segment === '' || segment === '.') {
      continue
    }
    if (segment === '..' && out.length > 0 && out[out.length - 1] !== '..') {
      out.pop()
      continue
    }
    out.push(segment)
  }
  return (isAbsolute ? '/' : '') + out.join('/')
}

/**
 * TypeScript 7 dropped `baseUrl` support: `paths` targets are relative to
 * the defining tsconfig directory (`pathsBasePath` when inherited via
 * `extends`, otherwise the config directory). Absolutize relative targets
 * against that base so the client-side resolver resolves inherited and local
 * aliases consistently.
 */
function absolutizePaths(options: object, configPath: string): object {
  const opts = options as { paths?: Record<string, readonly string[]>, pathsBasePath?: string }
  if (!opts.paths) {
    return options
  }
  const configDir = configPath.includes('/')
    ? configPath.slice(0, configPath.lastIndexOf('/'))
    : '.'
  const pathsBase = opts.pathsBasePath ?? configDir
  const baseDir = pathsBase.endsWith('/')
    ? pathsBase
    : `${pathsBase}/`
  const absolutize = (target: string): string => {
    if (target.startsWith('/') || /^[a-z]+:/i.test(target)) {
      return target
    }
    return normalizePath(`${baseDir}${target}`)
  }
  const paths: Record<string, readonly string[]> = {}
  for (const [pattern, targets] of Object.entries(opts.paths)) {
    paths[pattern] = targets.map(absolutize)
  }
  return { ...opts, paths }
}

function formatDiagnostic(error: { text: string, messageChain?: readonly { text: string }[] }): string {
  return [
    error.text,
    ...(error.messageChain ?? []).map(c => c.text),
  ].join('\n')
}

/** Strip `| undefined` / `| null` members from a union type. */
function unwrapNullable(type: NativeType): NativeType {
  if (!type.isUnionType()) {
    return type
  }
  return type.getTypes().find(member => !(member.flags & NULLABLE_FLAGS)) ?? type
}

function adaptChecker(checker: NativeChecker): ExtractChecker {
  return {
    getTypeAtLocation: node => toNative<ExtractType>(checker.getTypeAtLocation(toNative(node))),
    getPropertyOfType: (type, propertyName) => checker.getPropertyOfType(toNative(type), propertyName),
    getTypeOfSymbol: symbol => toNative<ExtractType>(checker.getTypeOfSymbol(toNative(symbol))),
    getSymbolAtLocation: node => checker.getSymbolAtLocation(toNative(node)),
    getExportsOfModule: symbol => checker.getExportsOfModule(toNative(symbol)),
    stringPropertyOf: (type, propertyName, location) => {
      const symbol = checker.getPropertyOfType(toNative(type), propertyName)
      if (!symbol) {
        return null
      }
      // Object-literal builders: the declaration initializer's node type
      // keeps the literal where getTypeOfSymbol widens to `string`.
      const declaration = symbol.declarations[0]?.resolve()
      const initializer = declaration
        ? toNative<{ initializer?: NativeNode }>(declaration).initializer
        : undefined
      if (initializer) {
        const literal = checker.getTypeAtLocation(toNative(initializer))
        if (literal.isStringLiteralType()) {
          return literal.value
        }
      }
      // Generic instantiations (imported builders): the property type keeps
      // the literal but may be wrapped in an optional union.
      const propType = unwrapNullable(
        location !== undefined
          ? checker.getTypeOfSymbolAtLocation(toNative(symbol), toNative(location))
          : checker.getTypeOfSymbol(symbol),
      )
      return propType.isStringLiteralType()
        ? propType.value
        : null
    },
  }
}

function nativeNodeStart(node: NativeNode): number {
  return typeof node.getStart === 'function'
    ? node.getStart()
    : node.pos ?? 0
}

interface RangedEstreeNode {
  range?: [number, number]
}

/** Map ESTree nodes to compiler nodes by identical [start, end) offsets. */
function buildPositionNodeMap(ast: EstreeProgram, sourceFile: NativeSourceFile): EstreeNodeMap {
  const byRange = new Map<string, NativeNode[]>()
  const index = (node: NativeNode): void => {
    const key = `${nativeNodeStart(node)}:${node.end}`
    const bucket = byRange.get(key)
    if (bucket) {
      bucket.push(node)
    }
    else {
      byRange.set(key, [node])
    }
    node.forEachChild(index)
  }
  sourceFile.forEachChild(index)

  const map: EstreeNodeMap = new WeakMap()
  walkAST(ast, (node) => {
    const range = (node as RangedEstreeNode).range
    if (!range) {
      return
    }
    const hit = byRange.get(`${range[0]}:${range[1]}`)?.[0]
    if (hit) {
      map.set(node, toNative<ExtractNode>(hit))
    }
  })
  return map
}

export class NativeDriver implements CompilerDriver {
  private readonly sync: SyncModule
  private readonly ast: AstModule
  private readonly fs: FsModule
  private api?: NativeAPI
  private snapshot?: Snapshot
  private moduleResolver?: NativeModuleResolver
  private system?: ExtractSystem
  private configPath?: string
  private mapperExtensions: readonly string[] = []
  private mapperMode = false

  constructor(sync: SyncModule, ast: AstModule, fs: FsModule) {
    this.sync = sync
    this.ast = ast
    this.fs = fs
  }

  /**
   * Server-side filesystem callbacks routed through the caller's system.
   * Unhandled probes fall back to the server's own OS filesystem, so real
   * files (node_modules, the TypeScript lib) keep resolving. `undefined`
   * until a public method receives a system — a bare API stays OS-backed.
   */
  private serverFS(): FileSystemCallbacks | undefined {
    if (!this.system) {
      return undefined
    }
    // Sentinels are `unique symbol`s — reference them via property access so
    // the literal types survive (destructuring widens to `symbol`).
    const sentinels = this.fs.serverFS
    const readFile = (path: string) => this.system?.readFile(path)
    return {
      readFile,
      fileExists: path => this.system?.fileExists?.(path) ?? readFile(path) !== undefined,
      directoryExists: (path) => {
        const system = this.system
        if (!system) {
          return sentinels.useOS
        }
        if (system.directoryExists) {
          return system.directoryExists(path)
        }
        // Minimal ExtractFS without directoryExists: probe readDirectory so
        // virtual directories resolve, falling back to OS for real dirs.
        if (system.readDirectory(path, undefined, ['node_modules', '.git']).length > 0) {
          return true
        }
        return sentinels.useOS
      },
      getAccessibleEntries: (dir) => {
        const system = this.system
        if (!system) {
          return { files: [], directories: [], symlinks: undefined }
        }
        // When getDirectories is provided, readDirectory at depth 1 lists
        // immediate files cheaply. For minimal ExtractFS implementations
        // without getDirectories, omit depth so nested paths surface child
        // directories while skipping node_modules/.git.
        const prefix = dir.endsWith('/')
          ? dir
          : `${dir}/`
        const files = new Set<string>()
        const directories = new Set<string>()
        const hasGetDirectories = typeof system.getDirectories === 'function'
        if (hasGetDirectories) {
          for (const child of system.getDirectories!(dir)) {
            const rel = child.startsWith(prefix)
              ? child.slice(prefix.length)
              : child
            if (rel && !rel.includes('/')) {
              directories.add(rel)
            }
          }
        }
        const entries = hasGetDirectories
          ? system.readDirectory(dir, undefined, undefined, undefined, 1)
          : system.readDirectory(dir, undefined, ['node_modules', '.git'])
        for (const listed of entries) {
          const entry = listed.startsWith(prefix)
            ? listed.slice(prefix.length)
            : listed
          if (!entry) {
            continue
          }
          const slash = entry.indexOf('/')
          if (slash === -1) {
            files.add(entry)
          }
          else {
            directories.add(entry.slice(0, slash))
          }
        }
        return {
          files: [...files],
          directories: [...directories],
          symlinks: undefined,
        }
      },
      realpath: sentinels.identity,
      stat: sentinels.fakeStat,
      writeFile: sentinels.noop,
      removeFile: sentinels.noop,
    }
  }

  private ensureApi(): NativeAPI {
    if (!this.api) {
      this.api = new this.sync.API({
        cwd: this.system?.getCurrentDirectory?.() ?? '.',
        fs: this.serverFS(),
        // Only consulted for configured projects; allows the mapper processes
        // the project's own tsconfig declares under `contentMappers`.
        runExternalCode: true,
      })
    }
    return this.api
  }

  /**
   * The tsconfig to open as a configured project at snapshot creation.
   * `contentMappers` only reach the server through configured projects, and
   * the beta loads their files only when `openProjects` is passed to
   * `createSnapshot` — a later `update({ openProjects })` opens the project
   * but yields an empty program.
   */
  private projectOpen(): readonly string[] | undefined {
    return this.mapperExtensions.length > 0 && this.configPath !== undefined
      ? [this.configPath]
      : undefined
  }

  private ensureSnapshot(): Snapshot {
    if (this.snapshot) {
      return this.snapshot
    }
    const params: CreateSnapshotParams = {}
    const openProjects = this.projectOpen()
    if (openProjects) {
      params.openProjects = openProjects
    }
    this.snapshot = this.ensureApi().createSnapshot(params)
    return this.snapshot
  }

  parseTSConfig(tsconfigPath: string, system: ExtractSystem): ParsedConfig {
    this.system = system
    if (this.snapshot) {
      try {
        this.snapshot.dispose()
      }
      catch (e) {
        if (!(e instanceof Error)) {
          throw e
        }
      }
      this.snapshot = undefined
    }
    const api = this.ensureApi()
    const configPath = system.resolvePath
      ? system.resolvePath(tsconfigPath)
      : tsconfigPath
    const configFile = api.readConfigFile(configPath)
    if (configFile.error !== undefined) {
      const error = configFile.error
      const message = [
        error.text,
        ...(error.messageChain ?? []).map(c => c.text),
      ].join('\n')
      throw new Error(`Failed to read tsconfig at "${configPath}": ${message}`)
    }
    const parsed = api.parseJsonConfigFileContent(configFile.config, { configFileName: configPath })
    // Ignore TS18003 ("No inputs were found" — legitimate for empty or
    // mapper-only projects) and TS18068 (standalone parse notice that
    // contentMappers need `--runExternalCode`, which the configured project
    // enables via `runExternalCode: true`). Surface all other config errors
    // (such as TS5083 for a missing `extends` file).
    const fatalConfigErrors = parsed.errors.filter(error => error.code !== 18003 && error.code !== 18068)
    if (fatalConfigErrors.length > 0) {
      throw new Error(`Invalid tsconfig at "${configPath}": ${formatDiagnostic(fatalConfigErrors[0]!)}`)
    }
    // Read `contentMappers` from `parsed.raw` (which merges `extends` bases)
    // before falling back to the unextended config JSON.
    const rawConfig = (parsed.raw ?? configFile.config) as {
      contentMappers?: Array<{ package?: string, extensions?: readonly string[] }>
    }
    const mapperEntries = rawConfig.contentMappers ?? []
    this.mapperExtensions = [
      ...new Set(mapperEntries.flatMap(entry => entry.extensions ?? [])),
    ]
    const schemaMapperExtensions = [
      ...new Set(
        mapperEntries
          .filter(entry => entry.package === 'gazania')
          .flatMap(entry => entry.extensions ?? []),
      ),
    ]
    this.configPath = configPath
    return {
      fileNames: parsed.fileNames,
      options: absolutizePaths(parsed.options, configPath),
      raw: parsed,
      contentMapperExtensions: this.mapperExtensions.length > 0
        ? this.mapperExtensions
        : undefined,
      schemaMapperExtensions: schemaMapperExtensions.length > 0
        ? schemaMapperExtensions
        : undefined,
    }
  }

  systemFromFS(fs: ExtractFS): ExtractSystem {
    // Delegate through the original instance so class-based ExtractFS
    // implementations with prototype methods or `this` bindings stay intact.
    const maybeSystem = fs as ExtractSystem
    return {
      readFile: path => fs.readFile(path),
      readDirectory: (path, extensions, excludes, includes, depth) =>
        fs.readDirectory(path, extensions, excludes, includes, depth),
      fileExists: path => (typeof fs.fileExists === 'function'
        ? fs.fileExists(path)
        : fs.readFile(path) !== undefined),
      ...(typeof maybeSystem.resolvePath === 'function'
        ? {
            resolvePath: (path: string) => maybeSystem.resolvePath!(path),
          }
        : {}),
      ...(typeof maybeSystem.getCurrentDirectory === 'function'
        ? {
            getCurrentDirectory: () => maybeSystem.getCurrentDirectory!(),
          }
        : {}),
      ...(typeof maybeSystem.directoryExists === 'function'
        ? {
            directoryExists: (path: string) => maybeSystem.directoryExists!(path),
          }
        : {}),
      ...(typeof maybeSystem.getDirectories === 'function'
        ? {
            getDirectories: (path: string) => maybeSystem.getDirectories!(path),
          }
        : {}),
    }
  }

  createModuleResolver(parsed: ParsedConfig, system: ExtractSystem): ModuleResolver {
    this.system = system
    this.ensureSnapshot()
    if (this.moduleResolver) {
      try {
        this.moduleResolver.dispose()
      }
      catch (e) {
        if (!(e instanceof Error)) {
          throw e
        }
      }
    }
    const nativeResolver: NativeModuleResolver = this.ensureApi().createModuleResolver(parsed.options)
    this.moduleResolver = nativeResolver
    const resolveOnce = (modulePath: string, fromFile: string): string | undefined => {
      const containingDirectory = fromFile.includes('/')
        ? fromFile.slice(0, fromFile.lastIndexOf('/'))
        : '.'
      // Resolve against the live snapshot (never a stale/disposed capture).
      const result = nativeResolver.resolveModuleName(modulePath, containingDirectory, undefined, { snapshot: this.snapshot ?? this.ensureSnapshot() })
      const resolved = result.resolvedModule?.resolvedFileName
      if (resolved === undefined) {
        return undefined
      }
      // Mapper-provided files surface under a virtual TypeScript name
      // (`file.vue.tsx`, `file.mdx.jsx`, ...); graph keys are the original
      // paths the scanner walks. Preserve real physical `.tsx`/`.jsx` files
      // (e.g. an actual `widget.vue.tsx` on disk).
      if (!this.system?.fileExists?.(resolved)) {
        for (const suffix of ['.tsx', '.jsx']) {
          if (!resolved.endsWith(suffix)) {
            continue
          }
          const stem = resolved.slice(0, -suffix.length)
          const dot = stem.lastIndexOf('.')
          if (dot !== -1 && this.mapperExtensions.includes(stem.slice(dot))) {
            return stem
          }
        }
      }
      return resolved
    }
    return {
      resolve: (modulePath, fromFile) => {
        const direct = resolveOnce(modulePath, fromFile)
        if (direct !== undefined) {
          return direct
        }
        // Standalone module resolution does not consult mapper extensions
        // for extensionless specifiers; retry with them appended the way
        // bundlers resolve './user' to './user.vue'.
        for (const ext of this.mapperExtensions) {
          const mapped = resolveOnce(`${modulePath}${ext}`, fromFile)
          if (mapped !== undefined) {
            return mapped
          }
        }
        return undefined
      },
    }
  }

  createTypeCheckerProgram(parsed: ParsedConfig, system: ExtractSystem): CompilerProgram {
    this.system = system
    const snapshot = this.ensureSnapshot()
    // Synthetic createPrograms carry no mapper registration; with mappers the
    // configured project was opened at snapshot creation (see projectOpen).
    this.mapperMode = (parsed.contentMapperExtensions?.length ?? 0) > 0 && this.configPath !== undefined
    const updated = this.mapperMode
      ? snapshot
      : snapshot.update({
          createPrograms: [
            {
              rootFiles: [...parsed.fileNames],
              compilerOptions: parsed.options,
            },
          ],
        })
    if (updated !== snapshot) {
      try {
        snapshot.dispose()
      }
      catch (e) {
        if (!(e instanceof Error)) {
          throw e
        }
      }
    }
    this.snapshot = updated
    const project = updated.getProjects()[0]
    const program = project
      ? updated.getProgram(project.id)
      : undefined
    if (!project || !program) {
      throw new Error('Failed to create a native TypeScript program for extraction.')
    }
    if (this.mapperMode) {
      const configDiagnostics = program.getConfigFileParsingDiagnostics()
        .filter(diagnostic => diagnostic.code !== 18003)
      if (configDiagnostics.length > 0) {
        const message = formatDiagnostic(configDiagnostics[0]!)
        try {
          program.dispose()
        }
        finally {
          try {
            updated.dispose()
          }
          finally {
            if (this.snapshot === updated) {
              this.snapshot = undefined
            }
          }
        }
        throw new Error(`Invalid tsconfig or content mapper configuration at "${this.configPath}": ${message}`)
      }
    }

    const syntax: ExtractSyntaxKinds = {
      ImportDeclaration: this.ast.SyntaxKind.ImportDeclaration,
      ImportClause: this.ast.SyntaxKind.ImportClause,
      NamespaceImport: this.ast.SyntaxKind.NamespaceImport,
      NamedImports: this.ast.SyntaxKind.NamedImports,
      ImportSpecifier: this.ast.SyntaxKind.ImportSpecifier,
      VariableDeclaration: this.ast.SyntaxKind.VariableDeclaration,
      Identifier: this.ast.SyntaxKind.Identifier,
      StringLiteral: this.ast.SyntaxKind.StringLiteral,
    }
    const checker = adaptChecker(project.checker)
    const isMappedSource = (filePath: string): boolean => {
      if (!this.mapperMode) {
        return false
      }
      const dot = filePath.lastIndexOf('.')
      const ext = dot === -1
        ? ''
        : filePath.slice(dot)
      return this.mapperExtensions.includes(ext)
    }

    return {
      getSourceFile: filePath => toNative<ExtractNode | undefined>(program.getSourceFile(filePath)),
      getSourceFileNames: () => program.getSourceFileNames(),
      checker,
      syntax,
      isMappedSource,
      getMappedSource: (filePath) => {
        if (!isMappedSource(filePath)) {
          return undefined
        }
        const sourceFile = toNative<NativeSourceFile | undefined>(program.getSourceFile(filePath))
        return typeof sourceFile?.text === 'string'
          ? sourceFile.text
          : undefined
      },
      getSpanMapper: (filePath) => {
        if (!isMappedSource(filePath)) {
          return undefined
        }
        const spanMap = toNative<NativeSourceFile | undefined>(program.getSourceFile(filePath))?.spanMap
        if (!spanMap) {
          return undefined
        }
        return {
          virtualToOriginalSpan: (virtualStart, virtualEnd) => {
            const mapped = spanMap.virtualToOriginalSpan({ pos: virtualStart, end: virtualEnd })
            return { start: mapped.range.pos, end: mapped.range.end }
          },
        }
      },
      parseBlock: (code, filePath, isJSX): ParsedBlockResult => {
        const sourceFile = toNative<NativeSourceFile | undefined>(program.getSourceFile(filePath))
        const parseFilename = filePath.replace(/^.*[/\\]/, '')
        // Honor non-JSX ScriptKind on mapped files (e.g. `ScriptKind.TS`) and
        // also fall back from TSX to TS if JSX parsing fails on a mapped block
        // (such as angle-bracket assertions like `<number>1`).
        const useJSX = isMappedSource(filePath) && sourceFile?.scriptKind === this.ast.ScriptKind.TS
          ? false
          : isJSX
        let ast: EstreeProgram
        try {
          ast = parseSource(code, { filePath: parseFilename, jsx: useJSX })
        }
        catch (error) {
          if (useJSX && isMappedSource(filePath)) {
            ast = parseSource(code, { filePath: parseFilename, jsx: false })
          }
          else {
            throw error
          }
        }
        const nodeMap = sourceFile
          ? buildPositionNodeMap(ast, sourceFile)
          : undefined
        return { ast, nodeMap }
      },
      dispose: () => {
        try {
          program.dispose()
        }
        catch (e) {
          if (!(e instanceof Error)) {
            throw e
          }
        }
        try {
          updated.dispose()
        }
        catch (e) {
          // Double dispose / server teardown races are non-fatal.
          if (!(e instanceof Error)) {
            throw e
          }
        }
        finally {
          if (this.snapshot === updated) {
            this.snapshot = undefined
          }
        }
      },
    }
  }

  /** Release the compiler server process. Call after the extraction run. */
  disposeServer(): void {
    try {
      this.moduleResolver?.dispose()
    }
    catch (e) {
      if (!(e instanceof Error)) {
        throw e
      }
    }
    try {
      this.api?.close()
    }
    catch (e) {
      if (!(e instanceof Error)) {
        throw e
      }
    }
    this.api = undefined
    this.snapshot = undefined
    this.moduleResolver = undefined
  }
}

export function createNativeDriver(sync: SyncModule, ast: AstModule, fs: FsModule): NativeDriver {
  return new NativeDriver(sync, ast, fs)
}
