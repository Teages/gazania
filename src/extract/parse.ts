import type { Program } from 'estree'
import { parseSync } from 'oxc-parser'

export interface ParseSourceOptions {
  filePath?: string
  jsx?: boolean
}

/**
 * Parse JavaScript/TypeScript (and JSX/TSX) source text into an ESTree
 * `Program` with UTF-16 `range: [start, end]` offsets.
 *
 * Uses `oxc-parser` directly with no dependency on the classic TypeScript
 * compiler API, so extraction runs cleanly under pure TypeScript >= 7.1 as
 * well as compatibility setups.
 */
export function parseSource(code: string, options?: ParseSourceOptions): Program {
  const filePath = options?.filePath ?? (options?.jsx ? 'file.tsx' : 'file.ts')
  const lang = options?.jsx || filePath.endsWith('.tsx') || filePath.endsWith('.jsx')
    ? 'tsx'
    : 'ts'
  const result = parseSync(filePath, code, {
    lang,
    range: true,
    preserveParens: false,
  })
  if (result.errors.length > 0) {
    throw new Error(result.errors[0]!.message)
  }
  return result.program as unknown as Program
}
