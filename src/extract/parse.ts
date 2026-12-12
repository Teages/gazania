import type { Program } from 'estree'
import { parseSync } from 'oxc-parser'

export interface ParseSourceOptions {
  filePath?: string
  jsx?: boolean
}

function resolveLang(filePath: string, jsx?: boolean): 'js' | 'jsx' | 'ts' | 'tsx' {
  if (jsx === true || filePath.endsWith('.tsx')) {
    return 'tsx'
  }
  if (jsx === false) {
    return filePath.endsWith('.js') || filePath.endsWith('.mjs') || filePath.endsWith('.cjs')
      ? 'jsx'
      : 'ts'
  }
  if (filePath.endsWith('.jsx') || filePath.endsWith('.js') || filePath.endsWith('.mjs') || filePath.endsWith('.cjs')) {
    return 'jsx'
  }
  return 'ts'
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
  const lang = resolveLang(filePath, options?.jsx)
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
