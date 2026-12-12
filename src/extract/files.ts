import type { Program } from 'estree'
import type { CompilerProgram, EstreeNodeMap, ExtractFS, SourceSpanMapper } from './compiler/types'
import { parseSource } from './parse'

const JS_EXT_RE = /\.[mc]?[jt]sx?$/
const DEFAULT_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx'] as const

export interface ParsedBlock {
  code: string
  ast: Program
  nodeMap?: EstreeNodeMap
  /** Whether this block was produced from a content-mapper virtual module. */
  isMapped?: boolean
  /**
   * Mapper-produced block: `code` is the program's virtual text and offsets
   * into it must be remapped through this to the original file for manifest
   * source locations.
   */
  spanMapper?: SourceSpanMapper
  /** The file's raw text — remap target for mapper-produced blocks. */
  originalCode?: string
}

export interface ParseFileOptions {
  skipFilter?: boolean
  logger?: { debug: (...args: any[]) => void, warn: (...args: any[]) => void, error: (...args: any[]) => void }
}

export interface ParseFileContext {
  compilerProgram?: CompilerProgram
}

export function parseFile(filePath: string, options?: ParseFileOptions, host?: ExtractFS, context?: ParseFileContext): ParsedBlock[] | null {
  const rawCode = host?.readFile(filePath) ?? ''

  if (!options?.skipFilter && !rawCode.includes('.select(')) {
    return null
  }

  const compilerProgram = context?.compilerProgram

  // Mapper-covered files scan their program text: the mapper preserves
  // statements verbatim, so the virtual text IS the block and offsets are
  // remapped back to the original file through the span mapper.
  const mappedSource = compilerProgram?.getMappedSource(filePath)

  // Non-JS/TS files without a registered content mapper cannot be parsed.
  if (mappedSource === undefined && !JS_EXT_RE.test(filePath)) {
    return null
  }

  const code = mappedSource ?? rawCode
  if (!options?.skipFilter && !code.includes('.select(')) {
    return null
  }

  const isJSX = filePath.endsWith('.jsx') || filePath.endsWith('.tsx') || mappedSource !== undefined
  const spanMapper = mappedSource !== undefined
    ? compilerProgram?.getSpanMapper(filePath)
    : undefined

  try {
    let ast: Program
    let nodeMap: EstreeNodeMap | undefined

    if (compilerProgram) {
      const result = compilerProgram.parseBlock(code, filePath, isJSX)
      ast = result.ast
      nodeMap = result.nodeMap
    }
    else {
      const parseFilename = filePath.replace(/^.*[/\\]/, '')
      ast = parseSource(code, {
        filePath: parseFilename,
        jsx: isJSX,
      })
    }

    return [
      {
        code,
        ast,
        nodeMap,
        ...(mappedSource !== undefined
          ? {
              isMapped: true,
              originalCode: rawCode,
              ...(spanMapper
                ? { spanMapper }
                : {}),
            }
          : {}),
      },
    ]
  }
  catch {
    debugLog(filePath, 'parse failed', options)
    return null
  }
}

function debugLog(filePath: string, reason: string, options?: ParseFileOptions): void {
  options?.logger?.debug(`[gazania:extract] ${filePath} ${reason}`)
}

export function findFiles(
  dir: string,
  pattern: string | undefined,
  host: ExtractFS,
  extraExtensions?: readonly string[],
): string[] {
  const extensions = pattern !== undefined
    ? parseExtensions(pattern, extraExtensions)
    : new Set([
        ...DEFAULT_EXTENSIONS,
        ...(extraExtensions ?? []),
      ])
  return host.readDirectory(dir, Array.from(extensions), ['**/node_modules/**', '**/.git/**'], [] as readonly string[])
}

export function staticOffsetToLine(code: string, offset: number): number {
  return code.slice(0, offset).split('\n').length
}

export function offsetToLineColumn(code: string, offset: number): { line: number, column: number, offset: number } {
  const before = code.slice(0, offset)
  const line = before.split('\n').length
  const lastNewline = before.lastIndexOf('\n')
  const column = offset - lastNewline // 1-based since lastNewline is -1 when no newline
  return { line, column, offset }
}

function parseExtensions(pattern: string, extraExtensions?: readonly string[]): Set<string> {
  const match = /\.\{([^}]+)\}$/.exec(pattern) || /\.(\w+)$/.exec(pattern)
  if (!match) {
    return new Set([
      ...DEFAULT_EXTENSIONS,
      ...(extraExtensions ?? []),
    ])
  }
  const exts = match[1]!.split(',').map(e => `.${e.trim()}`)
  return new Set(exts)
}
