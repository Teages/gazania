/**
 * Native TypeScript 7.1+ compiler driver loader.
 *
 * Loads the native compiler client API from `typescript/sync` (pure TS >= 7.1)
 * or falls back to `@typescript/native/sync` (compatibility setup where
 * `typescript` is aliased to 6.x alongside `@typescript/native`).
 */
import type { CompilerDriver } from './types'
import { createNativeDriver } from './native'

export { createNativeDriver, NativeDriver } from './native'
export type {
  CompilerDriver,
  CompilerProgram,
  EstreeNodeMap,
  ExtractChecker,
  ExtractFS,
  ExtractNode,
  ExtractSourceFile,
  ExtractSymbol,
  ExtractSyntaxKinds,
  ExtractSystem,
  ExtractType,
  ModuleResolver,
  ParsedBlockResult,
  ParsedConfig,
  SourceSpanMapper,
} from './types'

// Specifiers kept in variables so TypeScript <= 6 toolchains (e.g. compatibility
// setups where `typescript` is aliased to 6.x) do not try to type-resolve the
// `typescript/sync` subpath statically. At runtime the first triple that
// imports wins.
const nativeModuleTriples = [
  ['typescript/sync', 'typescript/ast', 'typescript/fs'],
  ['@typescript/native/sync', '@typescript/native/ast', '@typescript/native/fs'],
] as const

async function importNativeModules(): Promise<[object, object, object]> {
  let lastError: unknown
  for (const [sync, ast, fs] of nativeModuleTriples) {
    try {
      return [
        await import(sync),
        await import(ast),
        await import(fs),
      ]
    }
    catch (error) {
      lastError = error
    }
  }
  throw new Error(
    'Gazania extraction requires TypeScript >= 7.1 (`typescript/sync` or `@typescript/native/sync`).',
    { cause: lastError },
  )
}

export async function loadCompiler(): Promise<CompilerDriver> {
  return createNativeDriver(...await importNativeModules() as Parameters<typeof createNativeDriver>)
}
