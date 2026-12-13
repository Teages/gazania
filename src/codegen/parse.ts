import type {
  ConstDirectiveNode,
  DocumentNode,
  EnumTypeDefinitionNode,
  EnumTypeExtensionNode,
  EnumValueDefinitionNode,
  FieldDefinitionNode,
  InputObjectTypeDefinitionNode,
  InputObjectTypeExtensionNode,
  InputValueDefinitionNode,
  InterfaceTypeDefinitionNode,
  InterfaceTypeExtensionNode,
  NameNode,
  ObjectTypeDefinitionNode,
  ObjectTypeExtensionNode,
  OperationTypeDefinitionNode,
  ScalarTypeDefinitionNode,
  ScalarTypeExtensionNode,
  SchemaExtensionNode,
  StringValueNode,
  UnionTypeDefinitionNode,
  UnionTypeExtensionNode,
} from 'graphql'
import type { GenerateConfig } from './schema'
import { Kind, parse, print } from 'graphql'

export interface OperationRootTypes {
  query?: string
  mutation?: string
  subscription?: string
}

const DEFAULT_ROOT_TYPE_NAMES: Required<OperationRootTypes> = {
  query: 'Query',
  mutation: 'Mutation',
  subscription: 'Subscription',
}

type TypeExtensionNode
  = | EnumTypeExtensionNode
    | InputObjectTypeExtensionNode
    | InterfaceTypeExtensionNode
    | ObjectTypeExtensionNode
    | ScalarTypeExtensionNode
    | UnionTypeExtensionNode

interface ScalarTypeData {
  name: string
  input: string
  output: string
  description?: string
  specifiedByUrl?: string
}

interface EnumValueData {
  name: string
  description?: string
  deprecationReason?: string
}

interface EnumTypeData {
  name: string
  description?: string
  values: EnumValueData[]
}

interface FieldData {
  name: string
  res: string
  args: InputFieldData[]
  description?: string
  deprecationReason?: string
}

interface InputFieldData {
  name: string
  type: string
  defaultValue?: string
  description?: string
  deprecationReason?: string
}

interface InputObjectData {
  name: string
  description?: string
  args: InputFieldData[]
  oneOf?: boolean
}

interface TypeObjectData {
  name: string
  description?: string
  fields: FieldData[]
  impl: string[]
}

interface InterfaceObjectData extends TypeObjectData {}

interface UnionData {
  name: string
  description?: string
  types: string[]
}

const DEFAULT_SCALARS: Record<string, { input: string, output: string }> = {
  Int: { input: 'number', output: 'number' },
  Float: { input: 'number', output: 'number' },
  String: { input: 'string', output: 'string' },
  Boolean: { input: 'boolean', output: 'boolean' },
  ID: { input: 'string | number', output: 'string' },
}

export class SchemaData {
  scalarTypes: Record<string, ScalarTypeData> = {}
  enumTypes: Record<string, EnumTypeData> = {}
  inputObjects: Record<string, InputObjectData> = {}
  interfaceObjects: Record<string, InterfaceObjectData> = {}
  typeObjects: Record<string, TypeObjectData> = {}
  unions: Record<string, UnionData> = {}
  hasSchemaDefinition = false
  operationRoots: OperationRootTypes = {}

  constructor(schema: DocumentNode, options?: Pick<GenerateConfig, 'scalars'>) {
    if (schema.kind !== Kind.DOCUMENT) {
      throw new Error('Invalid schema: expected DocumentNode')
    }

    const extensions: TypeExtensionNode[] = []
    const schemaExtensions: SchemaExtensionNode[] = []

    for (const def of schema.definitions) {
      switch (def.kind) {
        case Kind.SCHEMA_DEFINITION: {
          if (this.hasSchemaDefinition) {
            throw new Error('Duplicate schema definition')
          }
          this.hasSchemaDefinition = true
          applyOperationTypes(this.operationRoots, def.operationTypes)
          break
        }
        case Kind.SCHEMA_EXTENSION: {
          schemaExtensions.push(def)
          break
        }
        case Kind.ENUM_TYPE_DEFINITION: {
          const node = parseEnumNode(def)
          if (this.enumTypes[node.name]) {
            throw new Error(`Duplicate enum type: ${node.name}`)
          }
          this.enumTypes[node.name] = node
          break
        }
        case Kind.SCALAR_TYPE_DEFINITION: {
          const node = parseScalarNode(def, options?.scalars)
          if (this.scalarTypes[node.name]) {
            throw new Error(`Duplicate scalar type: ${node.name}`)
          }
          this.scalarTypes[node.name] = node
          break
        }
        case Kind.INPUT_OBJECT_TYPE_DEFINITION: {
          const node = parseInputObjectNode(def)
          if (this.inputObjects[node.name]) {
            throw new Error(`Duplicate input object type: ${node.name}`)
          }
          this.inputObjects[node.name] = node
          break
        }
        case Kind.INTERFACE_TYPE_DEFINITION: {
          const node = parseInterfaceNode(def)
          if (this.interfaceObjects[node.name]) {
            throw new Error(`Duplicate interface type: ${node.name}`)
          }
          this.interfaceObjects[node.name] = node
          break
        }
        case Kind.OBJECT_TYPE_DEFINITION: {
          const node = parseTypeObjectNode(def)
          if (this.typeObjects[node.name]) {
            throw new Error(`Duplicate object type: ${node.name}`)
          }
          this.typeObjects[node.name] = node
          break
        }
        case Kind.UNION_TYPE_DEFINITION: {
          const node = parseUnionNode(def)
          if (this.unions[node.name]) {
            throw new Error(`Duplicate union type: ${node.name}`)
          }
          this.unions[node.name] = node
          break
        }
        case Kind.ENUM_TYPE_EXTENSION:
        case Kind.SCALAR_TYPE_EXTENSION:
        case Kind.INPUT_OBJECT_TYPE_EXTENSION:
        case Kind.INTERFACE_TYPE_EXTENSION:
        case Kind.OBJECT_TYPE_EXTENSION:
        case Kind.UNION_TYPE_EXTENSION: {
          extensions.push(def)
          break
        }
        default:
          break
      }
    }

    // Fill in default scalars if not already defined in the schema, honoring
    // explicit scalar overrides (e.g. `scalars: { ID: 'number' }`) even when
    // canonicalized SDL omits built-in `scalar ID` declarations.
    for (const [name, types] of Object.entries(DEFAULT_SCALARS)) {
      if (!this.scalarTypes[name]) {
        const override = options?.scalars?.[name]
        if (override !== undefined) {
          this.scalarTypes[name] = {
            name,
            input: typeof override === 'string'
              ? override
              : override.input,
            output: typeof override === 'string'
              ? override
              : override.output,
          }
        }
        else {
          this.scalarTypes[name] = { name, ...types }
        }
      }
    }

    // Second pass: apply type extensions onto their base definitions.
    for (const ext of extensions) {
      this.applyTypeExtension(ext)
    }

    // Apply schema extensions onto operation root bindings.
    const hasSchemaExtOps = schemaExtensions.some(ext => (ext.operationTypes?.length ?? 0) > 0)
    if (!this.hasSchemaDefinition && hasSchemaExtOps) {
      // Without an explicit `schema` definition, any root type not overridden by
      // `extend schema` retains its conventional default name when that type exists.
      for (const op of ['query', 'mutation', 'subscription'] as const) {
        const defaultName = DEFAULT_ROOT_TYPE_NAMES[op]
        if (this.typeObjects[defaultName]) {
          this.operationRoots[op] = defaultName
        }
      }
    }
    for (const ext of schemaExtensions) {
      if (!ext.operationTypes?.length) {
        continue
      }
      for (const opDef of ext.operationTypes) {
        const op = opDef.operation
        if (this.operationRoots[op] !== undefined) {
          throw new Error(`Duplicate operation type "${op}" in schema extension`)
        }
        this.operationRoots[op] = parseName(opDef.type.name)
      }
    }
  }

  /**
   * Returns explicit operation root bindings when they differ in observable
   * behavior from the default `{ query: 'Query', mutation: 'Mutation', subscription: 'Subscription' }`.
   */
  getCustomOperationRoots(): OperationRootTypes | undefined {
    const hasExplicit = this.hasSchemaDefinition || Object.keys(this.operationRoots).length > 0
    if (!hasExplicit) {
      return undefined
    }

    for (const op of ['query', 'mutation', 'subscription'] as const) {
      const bound = this.operationRoots[op]
      const defaultName = DEFAULT_ROOT_TYPE_NAMES[op]
      if (bound !== undefined && bound !== defaultName) {
        return this.operationRoots
      }
      // If an explicit `schema { ... }` omits e.g. `mutation`, but a `type Mutation`
      // exists in the namespace, emitting explicit roots prevents falling back to it.
      if (bound === undefined && this.typeObjects[defaultName]) {
        return this.operationRoots
      }
    }
    return undefined
  }

  private applyTypeExtension(ext: TypeExtensionNode): void {
    const name = parseName(ext.name)
    switch (ext.kind) {
      case Kind.OBJECT_TYPE_EXTENSION: {
        const target = this.typeObjects[name]
        if (!target) {
          throw new Error(`Cannot extend object type "${name}": base definition does not exist`)
        }
        mergeFields(target.fields, ext.fields, `object type "${name}"`)
        mergeUniqueNames(target.impl, ext.interfaces?.map(i => parseName(i.name)))
        break
      }
      case Kind.INTERFACE_TYPE_EXTENSION: {
        const target = this.interfaceObjects[name]
        if (!target) {
          throw new Error(`Cannot extend interface type "${name}": base definition does not exist`)
        }
        mergeFields(target.fields, ext.fields, `interface type "${name}"`)
        mergeUniqueNames(target.impl, ext.interfaces?.map(i => parseName(i.name)))
        break
      }
      case Kind.UNION_TYPE_EXTENSION: {
        const target = this.unions[name]
        if (!target) {
          throw new Error(`Cannot extend union type "${name}": base definition does not exist`)
        }
        mergeUniqueNames(target.types, ext.types?.map(t => parseName(t.name)))
        break
      }
      case Kind.ENUM_TYPE_EXTENSION: {
        const target = this.enumTypes[name]
        if (!target) {
          throw new Error(`Cannot extend enum type "${name}": base definition does not exist`)
        }
        const existing = new Set(target.values.map(v => v.name))
        for (const value of parseEnumValues(ext.values)) {
          if (existing.has(value.name)) {
            throw new Error(`Duplicate enum value "${value.name}" in extension of enum type "${name}"`)
          }
          existing.add(value.name)
          target.values.push(value)
        }
        break
      }
      case Kind.INPUT_OBJECT_TYPE_EXTENSION: {
        const target = this.inputObjects[name]
        if (!target) {
          throw new Error(`Cannot extend input object type "${name}": base definition does not exist`)
        }
        const existing = new Set(target.args.map(a => a.name))
        for (const field of parseInputFields(ext.fields)) {
          if (existing.has(field.name)) {
            throw new Error(`Duplicate input field "${field.name}" in extension of input object type "${name}"`)
          }
          existing.add(field.name)
          target.args.push(field)
        }
        if (hasDirective(ext.directives, 'oneOf')) {
          target.oneOf = true
        }
        break
      }
      case Kind.SCALAR_TYPE_EXTENSION: {
        const target = this.scalarTypes[name]
        if (!target) {
          throw new Error(`Cannot extend scalar type "${name}": base definition does not exist`)
        }
        const specifiedByUrl = getSpecifiedByUrl(ext.directives)
        if (specifiedByUrl !== undefined) {
          target.specifiedByUrl = specifiedByUrl
        }
        break
      }
    }
  }
}

function applyOperationTypes(
  target: OperationRootTypes,
  operationTypes: readonly OperationTypeDefinitionNode[] | undefined,
): void {
  for (const opDef of operationTypes ?? []) {
    const op = opDef.operation
    if (target[op] !== undefined) {
      throw new Error(`Duplicate operation type "${op}" in schema definition`)
    }
    target[op] = parseName(opDef.type.name)
  }
}

function mergeFields(
  target: FieldData[],
  fields: readonly FieldDefinitionNode[] | undefined,
  ownerLabel: string,
): void {
  if (!fields?.length) {
    return
  }
  const existing = new Set(target.map(f => f.name))
  for (const field of fields) {
    const parsed = parseFieldNode(field)
    if (existing.has(parsed.name)) {
      throw new Error(`Duplicate field "${parsed.name}" in extension of ${ownerLabel}`)
    }
    existing.add(parsed.name)
    target.push(parsed)
  }
}

function mergeUniqueNames(target: string[], incoming: readonly string[] | undefined): void {
  if (!incoming?.length) {
    return
  }
  for (const name of incoming) {
    if (!target.includes(name)) {
      target.push(name)
    }
  }
}

function parseEnumValues(values: readonly EnumValueDefinitionNode[] | undefined): EnumValueData[] {
  return values?.map(v => ({
    name: parseName(v.name),
    description: getDescription(v.description),
    deprecationReason: getDeprecationReason(v.directives),
  })) ?? []
}

function parseEnumNode(def: EnumTypeDefinitionNode): EnumTypeData {
  return {
    name: parseName(def.name),
    description: getDescription(def.description),
    values: parseEnumValues(def.values),
  }
}

function parseScalarNode(
  def: ScalarTypeDefinitionNode,
  scalars: Record<string, string | { input: string, output: string }> = {},
): ScalarTypeData {
  const name = parseName(def.name)
  const option = scalars[name] ?? 'unknown'
  const input = typeof option === 'string'
    ? option
    : option.input
  const output = typeof option === 'string'
    ? option
    : option.output
  return {
    name,
    input,
    output,
    description: getDescription(def.description),
    specifiedByUrl: getSpecifiedByUrl(def.directives),
  }
}

function parseInputFields(fields: readonly InputValueDefinitionNode[] | undefined): InputFieldData[] {
  const args: InputFieldData[] = []
  for (const field of fields ?? []) {
    args.push({
      name: parseName(field.name),
      type: print(field.type),
      defaultValue: field.defaultValue
        ? print(field.defaultValue)
        : undefined,
      description: getDescription(field.description),
      deprecationReason: getDeprecationReason(field.directives),
    })
  }
  return args
}

function parseInputObjectNode(def: InputObjectTypeDefinitionNode): InputObjectData {
  return {
    name: parseName(def.name),
    description: getDescription(def.description),
    args: parseInputFields(def.fields),
    oneOf: hasDirective(def.directives, 'oneOf') || undefined,
  }
}

function parseInterfaceNode(def: InterfaceTypeDefinitionNode): InterfaceObjectData {
  return {
    name: parseName(def.name),
    description: getDescription(def.description),
    fields: def.fields?.map(parseFieldNode) ?? [],
    impl: def.interfaces?.map(i => parseName(i.name)) ?? [],
  }
}

function parseTypeObjectNode(def: ObjectTypeDefinitionNode): TypeObjectData {
  return {
    name: parseName(def.name),
    description: getDescription(def.description),
    fields: def.fields?.map(parseFieldNode) ?? [],
    impl: def.interfaces?.map(i => parseName(i.name)) ?? [],
  }
}

function parseUnionNode(def: UnionTypeDefinitionNode): UnionData {
  return {
    name: parseName(def.name),
    description: getDescription(def.description),
    types: def.types?.map(t => parseName(t.name)) ?? [],
  }
}

function parseFieldNode(def: FieldDefinitionNode): FieldData {
  return {
    name: parseName(def.name),
    res: print(def.type),
    args: parseInputFields(def.arguments),
    description: getDescription(def.description),
    deprecationReason: getDeprecationReason(def.directives),
  }
}

function parseName(node: NameNode): string {
  return node.value
}

function getDescription(desc: StringValueNode | undefined): string | undefined {
  return desc?.value || undefined
}

function getDeprecationReason(directives: readonly ConstDirectiveNode[] | undefined): string | undefined {
  if (!directives) {
    return undefined
  }
  for (const dir of directives) {
    if (dir.name.value !== 'deprecated') {
      continue
    }

    const reasonArg = dir.arguments?.find(
      arg => arg.name.value === 'reason' && arg.value.kind === Kind.STRING,
    )
    return reasonArg ? (reasonArg.value as StringValueNode).value : ''
  }
  return undefined
}

function getSpecifiedByUrl(directives: readonly ConstDirectiveNode[] | undefined): string | undefined {
  if (!directives) {
    return undefined
  }
  for (const dir of directives) {
    if (dir.name.value !== 'specifiedBy') {
      continue
    }

    const urlArg = dir.arguments?.find(
      arg => arg.name.value === 'url' && arg.value.kind === Kind.STRING,
    )
    if (urlArg) {
      return (urlArg.value as StringValueNode).value
    }
  }
  return undefined
}

function hasDirective(directives: readonly ConstDirectiveNode[] | undefined, name: string): boolean {
  return directives?.some(dir => dir.name.value === name) ?? false
}

export function parseSchema(sdl: string, options?: Pick<GenerateConfig, 'scalars'>): SchemaData {
  let doc: DocumentNode | undefined

  try {
    doc = parse(sdl, { noLocation: true })
  }
  catch {
    try {
      doc = parse(print(JSON.parse(sdl)), { noLocation: true })
    }
    catch { /* ignore */ }
  }

  if (!doc) {
    throw new Error('Invalid schema: expected SDL string or introspection JSON')
  }

  return new SchemaData(doc, options)
}

if (import.meta.vitest) {
  const { describe, it, expect } = import.meta.vitest

  const SIMPLE_SDL = `
  type Query {
    hello: String
    user(id: ID!): User
  }

  type User {
    id: ID!
    name: String!
    email: String
  }
`

  const SCHEMA_WITH_ENUM = `
  type Query {
    media(type: MediaType): Media
  }

  enum MediaType {
    ANIME
    MANGA
  }

  type Media {
    id: ID!
    title: String!
    type: MediaType!
  }
`

  const SCHEMA_WITH_UNION = `
  type Query {
    search: SearchResult
  }

  union SearchResult = Post | Video

  type Post {
    title: String!
  }

  type Video {
    duration: Int!
  }
`

  const SCHEMA_WITH_INPUT = `
  type Query {
    noop: String
  }

  type Mutation {
    createUser(input: CreateUserInput!): User
  }

  input CreateUserInput {
    name: String!
    email: String!
  }

  type User {
    id: ID!
    name: String!
  }
`

  const SCHEMA_WITH_INTERFACE = `
  type Query {
    node(id: ID!): Node
  }

  interface Node {
    id: ID!
  }

  type User implements Node {
    id: ID!
    name: String!
  }

  type Post implements Node {
    id: ID!
    title: String!
  }
`

  describe('parseSchema', () => {
    it('parses simple SDL', () => {
      const data = parseSchema(SIMPLE_SDL)
      expect(Object.keys(data.typeObjects)).toContain('Query')
      expect(Object.keys(data.typeObjects)).toContain('User')
    })

    it('includes default scalars', () => {
      const data = parseSchema(SIMPLE_SDL)
      expect(data.scalarTypes).toHaveProperty('String')
      expect(data.scalarTypes).toHaveProperty('ID')
      expect(data.scalarTypes).toHaveProperty('Int')
    })

    it('parses enum types', () => {
      const data = parseSchema(SCHEMA_WITH_ENUM)
      expect(data.enumTypes).toHaveProperty('MediaType')
      expect(data.enumTypes.MediaType!.values.map(v => v.name)).toEqual(['ANIME', 'MANGA'])
    })

    it('parses union types', () => {
      const data = parseSchema(SCHEMA_WITH_UNION)
      expect(data.unions).toHaveProperty('SearchResult')
      expect(data.unions.SearchResult!.types).toEqual(['Post', 'Video'])
    })

    it('parses input object types', () => {
      const data = parseSchema(SCHEMA_WITH_INPUT)
      expect(data.inputObjects).toHaveProperty('CreateUserInput')
      expect(data.inputObjects.CreateUserInput!.args.some(a => a.name === 'name')).toBe(true)
    })

    it('parses interface types', () => {
      const data = parseSchema(SCHEMA_WITH_INTERFACE)
      expect(data.interfaceObjects).toHaveProperty('Node')
    })

    it('respects custom scalar mappings', () => {
      const sdl = `scalar DateTime\ntype Query { now: DateTime }`
      const data = parseSchema(sdl, {
        scalars: { DateTime: 'string' },
      })
      expect(data.scalarTypes.DateTime!.input).toBe('string')
      expect(data.scalarTypes.DateTime!.output).toBe('string')
    })

    it('supports distinct input/output scalar types', () => {
      const sdl = `scalar Upload\ntype Query { file: Upload }`
      const data = parseSchema(sdl, {
        scalars: {
          Upload: { input: 'File', output: 'string' },
        },
      })
      expect(data.scalarTypes.Upload!.input).toBe('File')
      expect(data.scalarTypes.Upload!.output).toBe('string')
    })

    it('throws on invalid SDL', () => {
      expect(() => parseSchema('not valid graphql !!!')).toThrow()
    })

    it('merges all GraphQL type extensions into their base definitions', () => {
      const sdl = `
        interface Node { id: ID! }
        extend interface Node { updatedAt: String }

        type Query { find(input: FindInput!): [Entity!]! }
        extend type Query { version: Int! }

        type Entity implements Node { id: ID! }
        extend type Entity implements Node & Timestamped
        extend type Entity { label: String }

        interface Timestamped { updatedAt: String! }

        union Result = Entity
        extend union Result = Extra
        type Extra { name: String! }

        enum Status { ACTIVE }
        extend enum Status { INACTIVE }

        input FindInput { id: ID }
        extend input FindInput { email: String }

        scalar CustomDate
        extend scalar CustomDate @deprecated
        extend scalar ID @deprecated
      `
      const data = parseSchema(sdl)
      expect(data.typeObjects.Query!.fields.map(f => f.name)).toEqual(['find', 'version'])
      expect(data.typeObjects.Entity!.fields.map(f => f.name)).toEqual(['id', 'label'])
      expect(data.typeObjects.Entity!.impl).toEqual(['Node', 'Timestamped'])
      expect(data.interfaceObjects.Node!.fields.map(f => f.name)).toEqual(['id', 'updatedAt'])
      expect(data.unions.Result!.types).toEqual(['Entity', 'Extra'])
      expect(data.enumTypes.Status!.values.map(v => v.name)).toEqual(['ACTIVE', 'INACTIVE'])
      expect(data.inputObjects.FindInput!.args.map(a => a.name)).toEqual(['id', 'email'])
      expect(data.scalarTypes.CustomDate).toBeDefined()
    })

    it('merges extensions declared before their base definitions', () => {
      const sdl = `
        extend type Query { later: Int }
        type Query { first: String }
      `
      const data = parseSchema(sdl)
      expect(data.typeObjects.Query!.fields.map(f => f.name)).toEqual(['first', 'later'])
    })

    it('throws when extending a type whose base definition does not exist', () => {
      expect(() => parseSchema('type Query { ok: Boolean }\nextend type Ghost { x: String }'))
        .toThrow('Cannot extend object type "Ghost"')
      expect(() => parseSchema('type Query { ok: Boolean }\nextend interface Ghost { x: String }'))
        .toThrow('Cannot extend interface type "Ghost"')
      expect(() => parseSchema('type Query { ok: Boolean }\nextend union Ghost = Query'))
        .toThrow('Cannot extend union type "Ghost"')
      expect(() => parseSchema('type Query { ok: Boolean }\nextend enum Ghost { A }'))
        .toThrow('Cannot extend enum type "Ghost"')
      expect(() => parseSchema('type Query { ok: Boolean }\nextend input Ghost { a: String }'))
        .toThrow('Cannot extend input object type "Ghost"')
      expect(() => parseSchema('type Query { ok: Boolean }\nextend scalar Ghost @deprecated'))
        .toThrow('Cannot extend scalar type "Ghost"')
    })

    it('throws on duplicate fields or values introduced by extensions', () => {
      expect(() => parseSchema('type Query { a: String }\nextend type Query { a: Int }'))
        .toThrow('Duplicate field "a"')
      expect(() => parseSchema('enum Status { A }\nextend enum Status { A }\ntype Query { s: Status }'))
        .toThrow('Duplicate enum value "A"')
      expect(() => parseSchema('input Filter { a: String }\nextend input Filter { a: Int }\ntype Query { ok: Boolean }'))
        .toThrow('Duplicate input field "a"')
    })

    it('parses custom operation root types from schema definition and extension', () => {
      const sdl = `
        schema {
          query: Root
        }
        extend schema {
          mutation: Mut
          subscription: Sub
        }
        type Root { hello: String }
        type Mut { ping: Boolean }
        type Sub { onPing: Boolean }
      `
      const data = parseSchema(sdl)
      expect(data.hasSchemaDefinition).toBe(true)
      expect(data.operationRoots).toEqual({
        query: 'Root',
        mutation: 'Mut',
        subscription: 'Sub',
      })
      expect(data.getCustomOperationRoots()).toEqual({
        query: 'Root',
        mutation: 'Mut',
        subscription: 'Sub',
      })
    })

    it('preserves omission of unreferenced default root types when schema definition is explicit', () => {
      const sdl = `
        schema {
          query: Root
        }
        type Root { hello: String }
        type Mutation { ignored: Boolean }
      `
      const data = parseSchema(sdl)
      expect(data.getCustomOperationRoots()).toEqual({ query: 'Root' })
    })

    it('omits custom roots when schema definition matches defaults with no shadowed types', () => {
      const sdl = `
        schema {
          query: Query
        }
        type Query { hello: String }
      `
      const data = parseSchema(sdl)
      expect(data.getCustomOperationRoots()).toBeUndefined()
    })

    it('supports extend schema without an explicit schema definition', () => {
      const sdl = `
        type Query { hello: String }
        type Mut { ok: Boolean }
        extend schema { mutation: Mut }
      `
      const data = parseSchema(sdl)
      expect(data.getCustomOperationRoots()).toEqual({
        query: 'Query',
        mutation: 'Mut',
      })
    })

    it('throws when extend schema duplicates an implicit default root type', () => {
      const sdl = `
        type Query { hello: String }
        type Root { hi: String }
        extend schema { query: Root }
      `
      expect(() => parseSchema(sdl)).toThrow('Duplicate operation type "query" in schema extension')
    })

    it('captures default values on field arguments and input object fields', () => {
      const sdl = `
        input FindInput {
          id: ID! = "default-id"
          limit: Int = 10
          required: String!
        }

        type Query {
          find(input: FindInput! = { id: "x", required: "y" }, flag: Boolean! = true): String
        }
      `
      const data = parseSchema(sdl)
      const findArgs = data.typeObjects.Query!.fields[0]!.args
      expect(findArgs).toEqual([
        {
          name: 'input',
          type: 'FindInput!',
          defaultValue: '{ id: "x", required: "y" }',
          description: undefined,
          deprecationReason: undefined,
        },
        {
          name: 'flag',
          type: 'Boolean!',
          defaultValue: 'true',
          description: undefined,
          deprecationReason: undefined,
        },
      ])

      const inputFields = data.inputObjects.FindInput!.args
      expect(inputFields[0]!.defaultValue).toBe('"default-id"')
      expect(inputFields[1]!.defaultValue).toBe('10')
      expect(inputFields[2]!.defaultValue).toBeUndefined()
    })

    it('captures @specifiedBy on scalars and @oneOf on input objects', () => {
      const sdl = `
        """An RFC 3986 URL"""
        scalar URL @specifiedBy(url: "https://tools.ietf.org/html/rfc3986")
        scalar DateTime
        extend scalar DateTime @specifiedBy(url: "https://scalars.graphql.org/andimarek/date-time")

        input UserByInput @oneOf {
          id: ID
          email: String
        }

        type Query {
          url: URL
          now: DateTime
          user(by: UserByInput!): String
        }
      `
      const data = parseSchema(sdl)
      expect(data.scalarTypes.URL!.specifiedByUrl).toBe('https://tools.ietf.org/html/rfc3986')
      expect(data.scalarTypes.DateTime!.specifiedByUrl).toBe('https://scalars.graphql.org/andimarek/date-time')
      expect(data.inputObjects.UserByInput!.oneOf).toBe(true)
    })
  })
}
