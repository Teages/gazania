import { describe, expect, it } from 'vitest'
import { DiagnosticCode, SCHEMA_EXTENSION, spanMapFeature, spanMapKind, transformSchema } from '../../src/content-mapper'
import { computeSchemaSourceHash } from '../../src/lib/schema-hash'

const SIMPLE_SDL = `"""The root query type"""
type Query {
  """Say hello"""
  hello: String
  user(id: ID!): User
}

type User {
  id: ID!
  name: String!
  status: Status
}

enum Status {
  ACTIVE
  INACTIVE
}
`

describe('transformSchema', () => {
  it('exposes the schema as a .graphqls extension', () => {
    expect(SCHEMA_EXTENSION).toBe('.graphqls')
  })

  it('emits a module declaring Schema, like the codegen API', () => {
    const { text, diagnostics } = transformSchema(SIMPLE_SDL)

    expect(diagnostics).toEqual([])
    expect(text).toContain(`import type { DefaultScalars as __Gazania_DefaultScalars, DefaultSchemaRoots as __Gazania_DefaultSchemaRoots, DefineSchema as __Gazania_DefineSchema, EnumType as __Gazania_EnumType, Field as __Gazania_Field, Input as __Gazania_Input, ObjectType as __Gazania_ObjectType, ScalarType as __Gazania_ScalarType } from 'gazania'`)
    expect(text).toContain('export type Schema<Scalars extends { Int?: unknown, Float?: unknown, String?: unknown, Boolean?: unknown, ID?: unknown } = __Gazania_DefaultScalars> = __Gazania_DefineSchema<{')
    expect(text).toContain(`Query: Type_Query`)
    expect(text).toContain(`User: Type_User`)
    expect(text).toContain(`type Type_Query = __Gazania_ObjectType<'Query', {`)
    expect(text).toContain(`hello: __Gazania_Field<Scalar_String | null>`)
    expect(text).toContain(`user: __Gazania_Field<Type_User | null, {`)
  })

  it('keeps enum unions and descriptions', () => {
    const { text } = transformSchema(SIMPLE_SDL)

    expect(text).toContain('export type Status =')
    expect(text).toContain(`| 'ACTIVE'`)
    expect(text).toContain(`| 'INACTIVE'`)
    expect(text).toContain('/** The root query type */')
    expect(text).toContain('/** Say hello */')
  })

  it('maps the whole virtual module to the whole file with one atom', () => {
    const { text, mappings } = transformSchema(SIMPLE_SDL)

    expect(mappings).toEqual([
      [
        0,
        text.length,
        0,
        SIMPLE_SDL.length,
        spanMapKind.Atom,
        spanMapFeature.All,
      ],
    ])
  })

  it('exposes custom and built-in scalars in the Schema<Scalars> constraint', () => {
    const { text, diagnostics } = transformSchema('scalar Date\nscalar JSON\ntype Query { now: Date, meta: JSON }\n')

    expect(diagnostics).toEqual([])
    expect(text).toContain(`type Scalar_Date = __Gazania_ScalarType<'Date', unknown, unknown>`)
    expect(text).toContain(`type Scalar_JSON = __Gazania_ScalarType<'JSON', unknown, unknown>`)
    expect(text).toContain('export type Schema<Scalars extends { Date?: unknown, JSON?: unknown, Int?: unknown, Float?: unknown, String?: unknown, Boolean?: unknown, ID?: unknown } = __Gazania_DefaultScalars> = __Gazania_DefineSchema<{')
  })

  it('reports a syntax error at its offset in the file', () => {
    const sdl = 'type Query {\n  hello: String\n'
    const { text, diagnostics } = transformSchema(sdl)

    expect(text).toBe('export {}\n')
    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0]!.code).toBe(DiagnosticCode.InvalidSchema)
    expect(diagnostics[0]!.messageText).toContain('Syntax Error')
    // The document ends unexpectedly, so the error sits at EOF.
    expect(diagnostics[0]!.start).toBe(sdl.length)
  })

  it('rejects GraphQL operations in a schema file', () => {
    const sdl = 'query Foo { hello }\ntype Query { hello: String }\n'
    const { text, diagnostics } = transformSchema(sdl)

    expect(text).toBe('export {}\n')
    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0]!.code).toBe(DiagnosticCode.OperationsInSchema)
    expect(diagnostics[0]!.messageText).toContain('cannot live in a .graphqls schema file')
    expect(diagnostics[0]!.start).toBe(0)
    expect(diagnostics[0]!.length).toBe('query Foo { hello }'.length)
  })

  it('rejects GraphQL fragments in a schema file', () => {
    const sdl = 'fragment F on Query { hello }\ntype Query { hello: String }\n'
    const { diagnostics } = transformSchema(sdl)

    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0]!.code).toBe(DiagnosticCode.OperationsInSchema)
    expect(diagnostics[0]!.start).toBe(0)
  })

  it('reports duplicate type definitions at the duplicate location', () => {
    const sdl = 'type Query { a: String }\ntype Query { b: String }\n'
    const { text, diagnostics } = transformSchema(sdl)

    expect(text).toBe('export {}\n')
    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0]!.code).toBe(DiagnosticCode.InvalidSchema)
    expect(diagnostics[0]!.messageText).toContain('There can be only one type named "Query"')
    expect(diagnostics[0]!.start).toBe(sdl.lastIndexOf('Query'))
    expect(diagnostics[0]!.length).toBe('Query'.length)
  })

  it('reports unknown GraphQL type references at the offending type name', () => {
    const sdl = 'type Query {\n  user: Ghost\n}\n'
    const { text, diagnostics } = transformSchema(sdl)

    expect(text).toBe('export {}\n')
    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0]!.code).toBe(DiagnosticCode.InvalidSchema)
    expect(diagnostics[0]!.messageText).toContain('Unknown type "Ghost"')
    expect(diagnostics[0]!.start).toBe(sdl.indexOf('Ghost'))
    expect(diagnostics[0]!.length).toBe('Ghost'.length)
  })

  it('reports schema validation errors such as object types used as input arguments', () => {
    const sdl = 'type Query {\n  user(filter: Query): String\n}\n'
    const { text, diagnostics } = transformSchema(sdl)

    expect(text).toBe('export {}\n')
    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0]!.code).toBe(DiagnosticCode.InvalidSchema)
    expect(diagnostics[0]!.messageText).toContain('must be Input Type')
    expect(diagnostics[0]!.start).toBe(sdl.lastIndexOf('Query'))
    expect(diagnostics[0]!.length).toBe('Query'.length)
  })

  it('merges extend type definitions within the same .graphqls file', () => {
    const sdl = 'type Query { a: String }\nextend type Query { b: Int }\n'
    const { text, diagnostics } = transformSchema(sdl)

    expect(diagnostics).toEqual([])
    expect(text).toContain('a: __Gazania_Field<Scalar_String | null>')
    expect(text).toContain('b: __Gazania_Field<Scalar_Int | null>')
  })

  it('embeds the same canonical schemaHash as computeSchemaSourceHash', async () => {
    const { text, diagnostics } = transformSchema(SIMPLE_SDL)
    const expectedHash = await computeSchemaSourceHash(SIMPLE_SDL)

    expect(diagnostics).toEqual([])
    expect(text).toContain(`, '${expectedHash}', __Gazania_DefaultSchemaRoots, Scalars>`)
  })
})
