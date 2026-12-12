/**
 * Directory-tree file matching for `readDirectory` consumers, ported from
 * the TypeScript compiler's `matchFiles` (the algorithm behind
 * `ts.System.readDirectory`).
 *
 * Glob semantics come from `./match-patterns`; this module walks real (or
 * synthetic) directory listings, applying include/exclude regexes, depth
 * limits, extension filtering, and symlink-safe visit deduplication exactly
 * like the compiler does for tsconfig file resolution.
 */
import { combineAbsolute, getRegularExpressionsForWildcards, getRootPrefix, normalizePath } from './match-patterns'

/** Directory listing shape consumed during the walk. */
export interface FileSystemEntries {
  readonly files: readonly string[]
  readonly directories: readonly string[]
}

export interface MatchFilesOptions {
  /** Directory to scan (absolute, or relative to `currentDirectory`). */
  path: string
  /** File extensions to keep. When omitted, every file matches. */
  extensions?: readonly string[] | undefined
  /** Glob patterns; matching files are skipped and matching directories pruned. */
  excludes?: readonly string[] | undefined
  /** Glob patterns; when present, only matching files are returned. */
  includes?: readonly string[] | undefined
  /**
   * Directory levels to descend below `path`. `1` scans `path` itself only;
   * `undefined` is unlimited. (Mirrors the compiler's depth handling, where
   * non-positive values also mean unlimited.)
   */
  depth?: number | undefined
  /** Absolute directory relative specs resolve against. */
  currentDirectory: string
  /** Case-insensitive matching (Windows). Defaults to case-sensitive. */
  caseSensitive?: boolean
  /** List one directory's entries. Errors mean "nothing accessible here". */
  getEntries: (path: string) => FileSystemEntries
  /** Resolve symlinks for cycle-safe visit deduplication. */
  realpath: (path: string) => string
}

const wildcardCharCodes = [42, 63] // * ?

function toRegex(pattern: string | undefined, caseSensitive: boolean): RegExp | undefined {
  return pattern === undefined
    ? undefined
    : new RegExp(pattern, caseSensitive ? '' : 'i')
}

function hasExtension(absolute: string): boolean {
  const lastSlash = absolute.lastIndexOf('/')
  const lastSegment = absolute.slice(lastSlash + 1)
  const dot = lastSegment.lastIndexOf('.')
  return dot > 0
}

function joinChildPath(dir: string, child: string): string {
  return dir.endsWith('/')
    ? `${dir}${child}`
    : `${dir}/${child}`
}

/** The non-wildcard prefix of an include spec; walking starts there. */
function getIncludeBasePath(absolute: string): string {
  const root = getRootPrefix(absolute)
  for (let i = 0; i < absolute.length; i++) {
    if (wildcardCharCodes.includes(absolute.charCodeAt(i))) {
      const cut = absolute.lastIndexOf('/', i)
      if (cut < root.length) {
        return root
      }
      return absolute.substring(0, cut)
    }
  }
  if (hasExtension(absolute)) {
    const cut = absolute.lastIndexOf('/')
    return cut < root.length
      ? root
      : absolute.slice(0, cut)
  }
  return absolute
}

function containsPath(parent: string, child: string, caseSensitive: boolean): boolean {
  const fold = (p: string) => (caseSensitive
    ? p
    : p.toLowerCase())
  const foldedParent = fold(parent)
  const foldedChild = fold(child)
  if (foldedChild === foldedParent) {
    return true
  }
  const prefix = foldedParent.endsWith('/')
    ? foldedParent
    : `${foldedParent}/`
  return foldedChild.startsWith(prefix)
}

function getBasePaths(path: string, includes: readonly string[] | undefined, caseSensitive: boolean): string[] {
  const basePaths = [path]
  if (!includes) {
    return basePaths
  }
  const includeBasePaths = includes
    .filter(spec => !!spec)
    .map((include) => {
      const absolute = combineAbsolute(path, include)
      return getIncludeBasePath(absolute)
    })
  const fold = (value: string) => (caseSensitive
    ? value
    : value.toLowerCase())
  includeBasePaths.sort((a, b) => compareStrings(fold(a), fold(b)))
  for (const includeBasePath of includeBasePaths) {
    if (basePaths.every(basePath => !containsPath(basePath, includeBasePath, caseSensitive))) {
      basePaths.push(includeBasePath)
    }
  }
  return basePaths
}

function fileExtensionIsOneOf(name: string, extensions: readonly string[]): boolean {
  return extensions.some(ext => name.endsWith(ext))
}

function compareStrings(a: string, b: string): number {
  if (a === b) {
    return 0
  }
  return a < b
    ? -1
    : 1
}

/** Anchor bare subpatterns into one alternation regex for directory pruning. */
function directoryRegex(patterns: string[] | undefined, terminator: string, caseSensitive: boolean): RegExp | undefined {
  if (!patterns) {
    return undefined
  }
  return toRegex(`^(?:${patterns.map(p => `(?:${p})`).join('|')})${terminator}`, caseSensitive)
}

/**
 * List files under `path` honoring includes/excludes/depth/extensions with
 * the compiler's exact semantics. Results are grouped per include pattern
 * (then flattened), mirroring `matchFiles` output order.
 */
export function matchFiles(options: MatchFilesOptions): string[] {
  const { getEntries, realpath } = options
  const caseSensitive = options.caseSensitive ?? true
  const path = normalizePath(options.path)
  const currentDirectory = normalizePath(options.currentDirectory)
  const scanRoot = combineAbsolute(currentDirectory, path)
  const extensions = options.extensions && options.extensions.length > 0
    ? options.extensions
    : undefined

  const patternBase = scanRoot
  const hasExplicitIncludes = Boolean(options.includes && options.includes.some(spec => !!spec))
  const includeFilePatterns = (getRegularExpressionsForWildcards(options.includes, patternBase, 'files') ?? [])
    .map(pattern => new RegExp(`^${pattern}$`, caseSensitive ? '' : 'i'))
  if (hasExplicitIncludes && includeFilePatterns.length === 0) {
    return []
  }
  const includeDirectoryRegex = directoryRegex(
    getRegularExpressionsForWildcards(options.includes, patternBase, 'directories'),
    '$',
    caseSensitive,
  )
  const excludeRegex = directoryRegex(
    getRegularExpressionsForWildcards(options.excludes, patternBase, 'exclude'),
    '(?:$|/)',
    caseSensitive,
  )

  const includeFilePatternsCount = includeFilePatterns.length
  const fileBuckets: string[][] = includeFilePatterns.map(() => [])
  const unmatchedFiles: string[] = []
  const visited = new Set<string>()

  const visitDirectory = (dir: string, absoluteDir: string, depth: number | undefined): void => {
    const canonical = realpath(absoluteDir)
    if (visited.has(canonical)) {
      return
    }
    visited.add(canonical)
    const { files, directories } = getEntries(dir)
    for (const current of [...files].sort(compareStrings)) {
      const name = joinChildPath(dir, current)
      const absoluteName = joinChildPath(absoluteDir, current)
      if (extensions && !fileExtensionIsOneOf(name, extensions)) {
        continue
      }
      if (excludeRegex?.test(absoluteName)) {
        continue
      }
      if (includeFilePatternsCount === 0) {
        unmatchedFiles.push(name)
        continue
      }
      const includeIndex = includeFilePatterns.findIndex(re => re.test(absoluteName))
      const bucket = includeIndex === -1
        ? undefined
        : fileBuckets[includeIndex]
      bucket?.push(name)
    }
    if (depth !== undefined) {
      depth--
      if (depth === 0) {
        return
      }
    }
    for (const current of [...directories].sort(compareStrings)) {
      const name = joinChildPath(dir, current)
      const absoluteName = joinChildPath(absoluteDir, current)
      if (includeDirectoryRegex && !includeDirectoryRegex.test(absoluteName)) {
        continue
      }
      if (excludeRegex?.test(absoluteName)) {
        continue
      }
      visitDirectory(name, absoluteName, depth)
    }
  }

  for (const basePathToVisit of getBasePaths(scanRoot, options.includes, caseSensitive)) {
    visitDirectory(basePathToVisit, basePathToVisit, options.depth)
  }

  return includeFilePatternsCount > 0
    ? fileBuckets.flat()
    : unmatchedFiles
}
