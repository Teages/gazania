import type { DocumentNode, GraphQLError } from 'graphql'
import type { GenerateConfig } from '../codegen'
import type { MapperDiagnostic, SpanMapping } from './protocol'
import { createHash } from 'node:crypto'
import { buildASTSchema, Kind, parse, printSchema, validateSchema } from 'graphql'
import { validateSDL } from 'graphql/validation/validate.js'
import { generate } from '../codegen'
import { spanMapFeature, spanMapKind } from './protocol'

/** Extension that marks a GraphQL schema file handled by this content mapper. */
export const SCHEMA_EXTENSION = '.graphqls'

/** Numeric codes reported alongside mapper diagnostics. */
export const DiagnosticCode = {
  /** The file is not valid GraphQL SDL. */
  InvalidSchema: 1001,
  /** The file holds operations or fragments instead of schema definitions. */
  OperationsInSchema: 1002,
  /** A `contentMappers` option has an invalid value. */
  InvalidOption: 1003,
} as const

export interface SchemaTransformOptions {
  /** Scalar overrides, matching the `scalars` option of the codegen API. */
  scalars?: GenerateConfig['scalars']
}

export interface SchemaTransformResult {
  /** Virtual TypeScript module declaring `Schema` and the schema's enums. */
  text: string
  /** Diagnostics about the original `.graphqls` file. */
  diagnostics: MapperDiagnostic[]
  /** Span map linking the virtual module to the file. */
  mappings: SpanMapping[]
}

/**
 * The module emitted when the schema cannot be turned into types. It keeps the
 * virtual file a valid module so only the reported diagnostics surface.
 */
const EMPTY_MODULE = 'export {}\n'

/**
 * Turn GraphQL SDL into the virtual TypeScript module TypeScript should see
 * for a `.graphqls` file.
 *
 * The module matches what `gazania generate` produces — `export type Schema =
 * DefineSchema<..., sourceHash>`, an exported union per enum, and the `gazania`
 * type imports — so `import type { Schema } from './schema.graphqls'` behaves
 * identically to importing a generated schema file, including multi-schema
 * extraction validation via `~schemaHash`.
 */
export function transformSchema(content: string, options: SchemaTransformOptions = {}): SchemaTransformResult {
  const { text, diagnostics } = generateModule(content, options)
  return {
    text,
    diagnostics,
    // The generated module is not a lexicographic transform of the SDL, so the
    // whole file is one atom: diagnostics in the virtual text (or in files
    // importing it) land on the schema file.
    mappings: [
      [
        0,
        text.length,
        0,
        content.length,
        spanMapKind.Atom,
        spanMapFeature.All,
      ],
    ],
  }
}

function generateModule(
  content: string,
  options: SchemaTransformOptions,
): { text: string, diagnostics: MapperDiagnostic[] } {
  const document = parseDocument(content)
  if ('error' in document) {
    return {
      text: EMPTY_MODULE,
      diagnostics: [document.error],
    }
  }

  const unsupported = document.value.definitions.filter(
    definition => definition.kind === Kind.OPERATION_DEFINITION || definition.kind === Kind.FRAGMENT_DEFINITION,
  )
  if (unsupported.length > 0) {
    return {
      text: EMPTY_MODULE,
      diagnostics: unsupported.map(definition => ({
        messageText: `A ${definition.kind === Kind.OPERATION_DEFINITION
          ? 'GraphQL operation'
          : 'GraphQL fragment'} cannot live in a ${SCHEMA_EXTENSION} schema file. Move it to a document file, or write it with the gazania builder API.`,
        start: definition.loc?.start ?? 0,
        length: definition.loc
          ? definition.loc.end - definition.loc.start
          : 0,
        code: DiagnosticCode.OperationsInSchema,
      })),
    }
  }

  const sdlErrors = validateSDL(document.value)
  if (sdlErrors.length > 0) {
    return {
      text: EMPTY_MODULE,
      diagnostics: sdlErrors.map(error => graphqlErrorToDiagnostic(error, content)),
    }
  }

  let canonical: string
  try {
    const schema = buildASTSchema(document.value, { assumeValidSDL: true })
    const schemaErrors = validateSchema(schema)
    if (schemaErrors.length > 0) {
      return {
        text: EMPTY_MODULE,
        diagnostics: schemaErrors.map(error => graphqlErrorToDiagnostic(error, content)),
      }
    }
    canonical = printSchema(schema)
  }
  catch (error) {
    return {
      text: EMPTY_MODULE,
      diagnostics: [
        graphqlErrorToDiagnostic(error, content),
      ],
    }
  }

  return generateTypes(canonical, content, options)
}

function generateTypes(
  canonicalSDL: string,
  originalContent: string,
  options: SchemaTransformOptions,
): { text: string, diagnostics: MapperDiagnostic[] } {
  try {
    const sourceHash = `sha256:${createHash('sha256').update(canonicalSDL).digest('hex')}`
    return {
      text: generate({ source: canonicalSDL, scalars: options.scalars, sourceHash }),
      diagnostics: [],
    }
  }
  catch (error) {
    return {
      text: EMPTY_MODULE,
      diagnostics: [
        graphqlErrorToDiagnostic(error, originalContent),
      ],
    }
  }
}

function parseDocument(content: string): { value: DocumentNode } | { error: MapperDiagnostic } {
  try {
    return {
      value: parse(content),
    }
  }
  catch (error) {
    return {
      error: graphqlErrorToDiagnostic(error, content),
    }
  }
}

function isGraphQLErrorLike(error: unknown): error is GraphQLError {
  return error instanceof Error && ('nodes' in error || 'positions' in error)
}

function graphqlErrorToDiagnostic(error: unknown, content: string): MapperDiagnostic {
  if (isGraphQLErrorLike(error)) {
    // Prefer the last referenced AST node so duplicate-definition errors point
    // at the offending duplicate rather than the original declaration.
    const nodeLoc = error.nodes?.at(-1)?.loc
    if (nodeLoc) {
      return {
        messageText: error.message,
        start: nodeLoc.start,
        length: Math.max(0, nodeLoc.end - nodeLoc.start),
        code: DiagnosticCode.InvalidSchema,
      }
    }
    const start = error.positions?.[0] ?? 0
    const length = start < content.length
      ? ((content.codePointAt(start) ?? 0) > 0xFFFF
          ? 2
          : 1)
      : 0
    return {
      messageText: error.message,
      start,
      length,
      code: DiagnosticCode.InvalidSchema,
    }
  }
  return {
    messageText: messageOf(error),
    start: 0,
    length: 0,
    code: DiagnosticCode.InvalidSchema,
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error
    ? error.message
    : String(error)
}
