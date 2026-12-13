import type { SchemaData } from './parse'
import type { GenerateConfig } from './schema'

function escapeJsdoc(text: string): string {
  return text.replaceAll('*/', '*\\/')
}

/**
 * Generate JSDoc comment lines from optional description, deprecation reason, and extra tags.
 * Returns empty array when none are present.
 */
function jsdoc(
  description: string | undefined,
  deprecationReason: string | undefined,
  indent = '',
  extraTags: string[] = [],
): string[] {
  const safeDescription = description !== undefined
    ? escapeJsdoc(description)
    : undefined
  const tags: string[] = extraTags.map(escapeJsdoc)
  if (deprecationReason !== undefined) {
    tags.push(deprecationReason
      ? `@deprecated ${escapeJsdoc(deprecationReason)}`
      : '@deprecated')
  }

  if (!safeDescription && tags.length === 0) {
    return []
  }

  if (!safeDescription && tags.length === 1 && !tags[0]!.includes('\n')) {
    return [`${indent}/** ${tags[0]} */`]
  }

  if (safeDescription && tags.length === 0 && !safeDescription.includes('\n')) {
    return [`${indent}/** ${safeDescription} */`]
  }

  const out = [`${indent}/**`]
  if (safeDescription) {
    for (const line of safeDescription.split('\n')) {
      out.push(`${indent} * ${line}`)
    }
  }
  for (const tag of tags) {
    for (const line of tag.split('\n')) {
      out.push(`${indent} * ${line}`)
    }
  }
  out.push(`${indent} */`)
  return out
}

function formatInputField(
  field: {
    name: string
    type: string
    defaultValue?: string
    description?: string
    deprecationReason?: string
  },
  nameMap: Map<string, string>,
  helper: (name: string) => string,
  indent: string,
): string[] {
  const extraTags = field.defaultValue !== undefined
    ? [`@default ${field.defaultValue}`]
    : []
  const doc = jsdoc(field.description, field.deprecationReason, indent, extraTags)
  const typeArg = modifierToTypeStr(field.type, nameMap)
  const inputType = field.defaultValue !== undefined
    ? `${helper('Input')}<${typeArg}, true>`
    : `${helper('Input')}<${typeArg}>`
  return [...doc, `${indent}${field.name}: ${inputType}`]
}

function formatObjectField(
  field: {
    name: string
    res: string
    args: Array<{
      name: string
      type: string
      defaultValue?: string
      description?: string
      deprecationReason?: string
    }>
    description?: string
    deprecationReason?: string
  },
  nameMap: Map<string, string>,
  helper: (name: string) => string,
): string[] {
  const doc = jsdoc(field.description, field.deprecationReason, '  ')
  if (field.args.length > 0) {
    return [
      ...doc,
      `  ${field.name}: ${helper('Field')}<${modifierToTypeStr(field.res, nameMap)}, {`,
      ...field.args.flatMap(arg => formatInputField(arg, nameMap, helper, '    ')),
      `  }>`,
    ]
  }
  return [
    ...doc,
    `  ${field.name}: ${helper('Field')}<${modifierToTypeStr(field.res, nameMap)}>`,
  ]
}

const HELPER_PREFIX = '__Gazania_'

export function printSchema(schemaData: SchemaData, options: Pick<GenerateConfig, 'scalars' | 'url' | 'sourceHash'> = {}): string {
  const lines: string[] = []
  const push = (...strs: string[]) => lines.push(...strs)

  const helpers = new Set<string>()
  const helper = (name: string): string => {
    helpers.add(name)
    return `${HELPER_PREFIX}${name}`
  }
  const nameMap = new Map<string, string>()

  // Build name map
  for (const name of Object.keys(schemaData.scalarTypes)) {
    nameMap.set(name, `Scalar_${name}`)
  }
  for (const name of Object.keys(schemaData.enumTypes)) {
    nameMap.set(name, `Enum_${name}`)
  }
  for (const name of Object.keys(schemaData.inputObjects)) {
    nameMap.set(name, `Input_${name}`)
  }
  for (const name of Object.keys(schemaData.typeObjects)) {
    nameMap.set(name, `Type_${name}`)
  }
  for (const name of Object.keys(schemaData.interfaceObjects)) {
    nameMap.set(name, `Interface_${name}`)
  }
  for (const name of Object.keys(schemaData.unions)) {
    nameMap.set(name, `Union_${name}`)
  }

  // Scalars
  for (const [name, { input, output, description, specifiedByUrl }] of Object.entries(schemaData.scalarTypes)) {
    const extraTags = specifiedByUrl
      ? [`@see ${specifiedByUrl}`]
      : []
    push(...jsdoc(description, undefined, '', extraTags))
    push(`type ${nameMap.get(name)} = ${helper('ScalarType')}<'${name}', ${output}, ${input}>`)
  }
  if (Object.keys(schemaData.scalarTypes).length) {
    push('')
  }

  // Enums
  for (const [name, { description, values }] of Object.entries(schemaData.enumTypes)) {
    push(...jsdoc(description, undefined))
    push(
      `export type ${name} =`,
      ...values.flatMap((v) => {
        const doc = jsdoc(v.description, v.deprecationReason, '  ')
        return [...doc, `  | '${v.name}'`]
      }),
      `type ${nameMap.get(name)} = ${helper('EnumType')}<'${name}', ${name}>`,
      '',
    )
  }

  // Input objects
  for (const [name, { description, args, oneOf }] of Object.entries(schemaData.inputObjects)) {
    const extraTags = oneOf
      ? ['@oneOf Exactly one field must be provided with a non-null value.']
      : []
    push(...jsdoc(description, undefined, '', extraTags))
    const closing = oneOf
      ? `}, true>`
      : `}>`
    push(
      `type ${nameMap.get(name)} = ${helper('InputObjectType')}<'${name}', {`,
      ...args.flatMap(field => formatInputField(field, nameMap, helper, '  ')),
      closing,
      '',
    )
  }

  // Object types
  for (const [name, { description, fields }] of Object.entries(schemaData.typeObjects)) {
    push(...jsdoc(description, undefined))
    push(`type ${nameMap.get(name)} = ${helper('ObjectType')}<'${name}', {`)
    for (const field of fields) {
      push(...formatObjectField(field, nameMap, helper))
    }
    push(`}>`, '')
  }

  // Interface types
  for (const [name, { description, fields }] of Object.entries(schemaData.interfaceObjects)) {
    const inheritedInterfaces = new Set<string>([name])
    const collectInherited = (ifaceName: string) => {
      for (const [n, { impl }] of Object.entries(schemaData.interfaceObjects)) {
        if (impl.includes(ifaceName) && !inheritedInterfaces.has(n)) {
          inheritedInterfaces.add(n)
          collectInherited(n)
        }
      }
    }
    collectInherited(name)

    const entities = new Set<string>()
    for (const [typeName, { impl }] of Object.entries(schemaData.typeObjects)) {
      if (impl.some(i => inheritedInterfaces.has(i))) {
        entities.add(typeName)
      }
    }

    push(
      ...jsdoc(description, undefined),
      `type ${nameMap.get(name)} = ${helper('InterfaceType')}<'${name}', {`,
      ...fields.flatMap(field => formatObjectField(field, nameMap, helper)),
      `}, {`,
      ...Array.from(entities).map(k => `  ${k}: ${nameMap.get(k)}`),
      `}>`,
      '',
    )
  }

  // Union types
  for (const [name, { description, types }] of Object.entries(schemaData.unions)) {
    const inheritedUnions = new Set<string>([name])
    const collectUnions = (members: string[]) => {
      for (const member of members) {
        const child = schemaData.unions[member]
        if (child && !inheritedUnions.has(member)) {
          inheritedUnions.add(member)
          collectUnions(child.types)
        }
      }
    }
    collectUnions(types)

    const entities = new Set<string>()
    for (const uname of inheritedUnions) {
      for (const member of schemaData.unions[uname]!.types) {
        if (member in schemaData.typeObjects) {
          entities.add(member)
        }
      }
    }

    push(
      ...jsdoc(description, undefined),
      `type ${nameMap.get(name)} = ${helper('UnionType')}<'${name}', {`,
      ...Array.from(entities).map(k => `  ${k}: ${nameMap.get(k)}`),
      `}>`,
      '',
    )
  }

  // Schema declaration
  const scalarNames = Object.keys(schemaData.scalarTypes)
  const scalarConstraint = scalarNames.length > 0
    ? `{ ${scalarNames.map(n => `${n}?: unknown`).join(', ')} }`
    : helper('ScalarOverrides')
  const defaultScalars = helper('DefaultScalars')
  const customRoots = schemaData.getCustomOperationRoots()
  const hashArg = options.sourceHash
    ? `'${options.sourceHash}'`
    : 'string'
  const rootsArg = customRoots
    ? (() => {
        const rootEntries = (['query', 'mutation', 'subscription'] as const)
          .filter(op => customRoots[op] !== undefined)
          .map(op => `${op}: '${customRoots[op]}'`)
        return rootEntries.length > 0
          ? `{ ${rootEntries.join(', ')} }`
          : '{}'
      })()
    : helper('DefaultSchemaRoots')

  push(
    `export type Schema<Scalars extends ${scalarConstraint} = ${defaultScalars}> = ${helper('DefineSchema')}<{`,
    ...Array.from(nameMap.entries()).map(([n, tn]) => `  ${n}: ${tn}`),
    `}, ${hashArg}, ${rootsArg}, Scalars>`,
    '',
  )

  // Module augmentation for URL sources
  if (options.url) {
    push(
      `declare module 'gazania' {`,
      `  interface Schemas {`,
      `    '${options.url}': Schema`,
      `  }`,
      `}`,
      '',
    )
  }

  // Prepend imports
  lines.unshift(
    `import type { ${[...helpers].sort().map(h => `${h} as ${HELPER_PREFIX}${h}`).join(', ')} } from 'gazania'`,
    '',
  )

  return lines.join('\n')
}

/**
 * Convert a GraphQL modifier string to a TypeScript type string using the name map.
 * e.g. '[User!]!' → 'Type_User[]'
 *      '[User]!'  → '(Type_User | null)[]'
 *      'User'     → 'Type_User | null'
 *      'String!'  → 'Scalar_String'
 */
function modifierToTypeStr(modifier: string, nameMap: Map<string, string>): string {
  return _modifierToTypeHelper(modifier, false, nameMap)
}

function _modifierToTypeHelper(modifier: string, nonNull: boolean, nameMap: Map<string, string>): string {
  if (modifier.endsWith('!')) {
    return _modifierToTypeHelper(modifier.slice(0, -1), true, nameMap)
  }
  if (modifier.startsWith('[') && modifier.endsWith(']')) {
    const inner = _modifierToTypeHelper(modifier.slice(1, -1), false, nameMap)
    const elementType = inner.includes(' | ')
      ? `(${inner})`
      : inner
    return nonNull
      ? `${elementType}[]`
      : `${elementType}[] | null`
  }
  // Base type
  const tsName = nameMap.get(modifier) ?? modifier
  return nonNull
    ? tsName
    : `${tsName} | null`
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

  describe('printSchema', async () => {
    const { parseSchema } = await import('./parse')

    it('generates DefineSchema export with optional Scalars generic', () => {
      const data = parseSchema(SIMPLE_SDL)
      const code = printSchema(data)
      expect(code).toContain('export type Schema<Scalars extends { Int?: unknown, Float?: unknown, String?: unknown, Boolean?: unknown, ID?: unknown } = __Gazania_DefaultScalars> = __Gazania_DefineSchema<{')
      expect(code).toContain('}, string, __Gazania_DefaultSchemaRoots, Scalars>')
    })

    it('generates enum union types', () => {
      const data = parseSchema(SCHEMA_WITH_ENUM)
      const code = printSchema(data)
      expect(code).toContain(`export type MediaType =`)
      expect(code).toContain(`| 'ANIME'`)
      expect(code).toContain(`| 'MANGA'`)
    })

    it('aliases imported helpers so enum names like Field do not collide', () => {
      const sdl = `
        enum Field { A }
        enum Input { B }
        enum DefineSchema { C }
        type Query { field(input: Input): Field, schema: DefineSchema }
      `
      const data = parseSchema(sdl)
      const code = printSchema(data)
      expect(code).toContain('DefineSchema as __Gazania_DefineSchema')
      expect(code).toContain('Field as __Gazania_Field')
      expect(code).toContain('Input as __Gazania_Input')
      expect(code).toContain('export type Field =')
      expect(code).toContain(`type Enum_Field = __Gazania_EnumType<'Field', Field>`)
    })

    it('imports from gazania', () => {
      const data = parseSchema(SIMPLE_SDL)
      const code = printSchema(data)
      expect(code).toContain(`from 'gazania'`)
    })

    it('adds module augmentation for URL source', () => {
      const data = parseSchema(SIMPLE_SDL)
      const url = 'https://api.example.com/graphql'
      const code = printSchema(data, { url })
      expect(code).toContain(`declare module 'gazania'`)
      expect(code).toContain(`'${url}': Schema`)
    })

    it('does not add module augmentation without URL', () => {
      const data = parseSchema(SIMPLE_SDL)
      const code = printSchema(data)
      expect(code).not.toContain(`declare module 'gazania'`)
    })

    it('outputs hash as second type argument to DefineSchema', async () => {
      const { parseSchema } = await import('./parse')
      const data = parseSchema(SIMPLE_SDL)
      const code = printSchema(data, { sourceHash: 'sha256:abc123' })
      expect(code).toContain(`__Gazania_DefineSchema<{`)
      expect(code).toContain(`}, 'sha256:abc123', __Gazania_DefaultSchemaRoots, Scalars>`)
    })

    it('does not output hash when sourceHash is not provided', async () => {
      const { parseSchema } = await import('./parse')
      const data = parseSchema(SIMPLE_SDL)
      const code = printSchema(data)
      expect(code).not.toContain(`, 'sha256:`)
      expect(code).toContain(`}, string, __Gazania_DefaultSchemaRoots, Scalars>`)
    })

    it('emits custom operation root mapping as third DefineSchema type argument', () => {
      const sdl = `
        schema {
          query: Root
          mutation: Mut
        }
        type Root { hello: String }
        type Mut { ping: Boolean }
      `
      const data = parseSchema(sdl)
      const code = printSchema(data)
      expect(code).toContain(`}, string, { query: 'Root', mutation: 'Mut' }, Scalars>`)
      expect(code).toContain('Root: Type_Root')
      expect(code).toContain('Mut: Type_Mut')
    })

    it('emits both sourceHash and custom operation root mapping when both are present', () => {
      const sdl = `
        schema { query: Root }
        type Root { hello: String }
      `
      const data = parseSchema(sdl)
      const code = printSchema(data, { sourceHash: 'sha256:deadbeef' })
      expect(code).toContain(`}, 'sha256:deadbeef', { query: 'Root' }, Scalars>`)
    })

    it('marks arguments and input fields with default values as optional inputs with @default JSDoc', () => {
      const sdl = `
        input FindInput {
          id: ID! = "x"
          tag: String
        }
        interface Searchable {
          search(limit: Int! = 20): String
        }
        type Query {
          find(input: FindInput! = { id: "x" }, required: Int!): String
        }
      `
      const data = parseSchema(sdl)
      const code = printSchema(data)
      expect(code).toContain(`/** @default "x" */`)
      expect(code).toContain(`id: __Gazania_Input<Scalar_ID, true>`)
      expect(code).toContain(`tag: __Gazania_Input<Scalar_String | null>`)
      expect(code).toContain(`/** @default { id: "x" } */`)
      expect(code).toContain(`input: __Gazania_Input<Input_FindInput, true>`)
      expect(code).toContain(`required: __Gazania_Input<Scalar_Int>`)
      expect(code).toContain(`limit: __Gazania_Input<Scalar_Int, true>`)
    })

    it('escapes closing comment tokens (*/) inside generated JSDoc tags and descriptions', () => {
      const sdl = `
        """Matches globs like src/**/*.ts"""
        input GlobInput {
          mime: String! = "*/*"
        }
        type Query {
          glob(pattern: String! = "src/**/*.ts", cron: String! = "*/5 * * * *"): [String!]!
        }
      `
      const data = parseSchema(sdl)
      const code = printSchema(data)
      expect(code).toContain('/** Matches globs like src/**\\/*.ts */')
      expect(code).toContain('/** @default "*\\/*" */')
      expect(code).toContain('/** @default "src/**\\/*.ts" */')
      expect(code).toContain('/** @default "*\\/5 * * * *" */')
    })

    it('emits @see JSDoc for @specifiedBy scalars and models @oneOf input objects', () => {
      const sdl = `
        """RFC 3986 URL"""
        scalar URL @specifiedBy(url: "https://tools.ietf.org/html/rfc3986")
        scalar GlobSpec @specifiedBy(url: "https://example.com/*/spec")
        input UserByInput @oneOf {
          id: ID
          email: String
        }
        type Query {
          url: URL
          spec: GlobSpec
          user(by: UserByInput!): String
        }
      `
      const data = parseSchema(sdl)
      const code = printSchema(data)
      expect(code).toContain('* RFC 3986 URL')
      expect(code).toContain('* @see https://tools.ietf.org/html/rfc3986')
      expect(code).toContain('/** @see https://example.com/*\\/spec */')
      expect(code).toContain('/** @oneOf Exactly one field must be provided with a non-null value. */')
      expect(code).toContain(`type Input_UserByInput = __Gazania_InputObjectType<'UserByInput', {`)
      expect(code).toContain(`}, true>`)
    })
  })
}
