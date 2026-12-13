import type { ExtractFS } from './compiler/types'
import type { ExtractResult, HashFn, SkippedExtractionCategory } from './manifest'
import { staticExtractCrossFile } from './analyze/pipeline'
import { loadCompiler } from './compiler'
import { findFiles } from './files'
import { ExtractionError } from './manifest'

export type { ExtractFS, ExtractSystem } from './compiler/types'
export type { ExtractManifest, ExtractResult, FragmentMode, FragmentSourceLoc, HashFn, ManifestEntry, ManifestFragmentEntry, SkippedExtraction, SourceLoc } from './manifest'
export type { ValidationError, ValidationWarning } from './validate'
export { validateManifest, validateManifestBySchema } from './validate'

export interface ExtractLogger {
  debug: (...args: any[]) => void
  warn: (...args: any[]) => void
  error: (...args: any[]) => void
}

export interface ExtractOptions {
  /** Absolute path to directory to scan for source files. */
  dir: string
  /**
   * Glob pattern for files to include.
   * Defaults to JS/TS files (`**\/*.{ts,tsx,js,jsx}`) plus any extensions
   * declared under `contentMappers` in `tsconfig`.
   */
  include?: string
  /** Hash function for computing operation identifiers. */
  hash: HashFn
  /**
   * Path to `tsconfig.json` for cross-file resolution, type-aware detection,
   * and TypeScript 7.1+ `contentMappers` discovery.
   */
  tsconfig: string
  /**
   * Categories of skipped extractions to ignore (suppress from throwing).
   * By default, any skipped extraction causes extract() to throw ExtractionError.
   */
  ignoreCategories?: SkippedExtractionCategory[]
  logger?: ExtractLogger
  /**
   * File-system interface for all file operations during extraction.
   * The core is environment-agnostic — inject your runtime's filesystem.
   * Node.js ships one via `gazania/extract/node`.
   *
   * All methods must be synchronous. For async environments, preload
   * files into an in-memory implementation before calling `extract()`.
   */
  fs: ExtractFS
  /**
   * Base directory used to relativize file paths in manifest output.
   * When provided, all `loc.file` and `SkippedExtraction.file` paths in the
   * result will be relative to this directory instead of absolute.
   * Defaults to `dir` when omitted.
   */
  basePath?: string
}

/**
 * Scan source files for Gazania operations and return a persisted-query manifest.
 *
 * Powered by the TypeScript 7.1+ native compiler client API (`typescript/sync`
 * or `@typescript/native/sync`). Non-JS/TS languages (such as `.vue`, `.astro`,
 * `.mdx`) are handled through `tsconfig.json` `contentMappers`.
 *
 * @example
 * ```ts
 * import { extract } from 'gazania/extract'
 * import { nodeFileSystem } from 'gazania/extract/node'
 *
 * const { manifest } = await extract({
 *   dir: '/project/src',
 *   tsconfig: '/project/tsconfig.json',
 *   hash,
 *   fs: nodeFileSystem,
 * })
 * ```
 */
export async function extract(options: ExtractOptions): Promise<ExtractResult> {
  const {
    dir,
    include,
    hash,
    tsconfig,
    ignoreCategories = [],
    logger,
    fs,
    basePath,
  } = options

  if (!tsconfig) {
    throw new Error('tsconfig is required for extraction. Provide a path via extract({ tsconfig }) or CLI flag --tsconfig.')
  }

  const driver = await loadCompiler()
  // The native driver owns a compiler server process; release it on every
  // exit path — success, skipped extractions, and errors alike.
  try {
    const system = driver.systemFromFS(fs)
    const parsedTsconfig = driver.parseTSConfig(tsconfig, system)
    const schemaExts = new Set(parsedTsconfig.schemaMapperExtensions ?? [])
    const sourceMapperExtensions = parsedTsconfig.contentMapperExtensions?.filter(ext => !schemaExts.has(ext))
    const files = findFiles(
      dir,
      include,
      system,
      sourceMapperExtensions && sourceMapperExtensions.length > 0
        ? sourceMapperExtensions
        : undefined,
    )

    const result = staticExtractCrossFile(files, {
      tsconfig: parsedTsconfig,
      driver,
      hash,
      logger,
      system,
      basePath: basePath ?? dir,
    })

    const unignoredSkipped = result.skipped.filter(s => !ignoreCategories.includes(s.category))

    if (unignoredSkipped.length > 0) {
      throw new ExtractionError(unignoredSkipped)
    }

    return result
  }
  finally {
    driver.disposeServer()
  }
}
