/**
 * Gazania content mapper for TypeScript.
 *
 * Register the package in a tsconfig to make `.graphqls` files importable as
 * schema types:
 *
 * ```json
 * {
 *   "contentMappers": [{ "package": "gazania", "extensions": [".graphqls"] }]
 * }
 * ```
 *
 * ```ts
 * import type { Schema } from './schema.graphqls'
 * import { createGazania } from 'gazania'
 *
 * const gazania = createGazania({} as Schema)
 * ```
 *
 * Requires TypeScript >= 7.1 and `--runExternalCode` when compiling from the
 * command line.
 *
 * This module exposes the server contract for tests and for embedders; the
 * compiler itself runs the executable declared in this package's
 * `typescript.contentMapper` field.
 */

export type {
  CloseProjectParams,
  ContentMapperMethod,
  InitializeParams,
  InitializeResult,
  MappedOutput,
  MapperDiagnostic,
  OpenProjectParams,
  OpenProjectResult,
  OptionDiagnostic,
  PositionEncoding,
  SpanMapping,
  TransformParams,
  TransformResult,
  VirtualExtension,
} from './protocol'
export { spanMapFeature, spanMapKind } from './protocol'

export type {
  ContentMapperRequest,
  ContentMapperServer,
  ContentMapperServerOptions,
} from './server'
export {
  CONTENT_MAPPER_DIAGNOSTIC_SOURCE,
  CONTENT_MAPPER_PROTOCOL_VERSION,
  createContentMapperServer,
  JsonRpcErrorCode,
  normalizeProjectOptions,
  startContentMapperServer,
} from './server'

export type { SchemaTransformOptions, SchemaTransformResult } from './transform'
export { DiagnosticCode, SCHEMA_EXTENSION, transformSchema } from './transform'
