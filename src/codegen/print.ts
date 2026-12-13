import type { SchemaData } from './parse'
import type { GenerateConfig } from './schema'

/**
 * Generate JSDoc comment lines from optional description and deprecation reason.
 * Returns empty array when neither is present.
 */
function jsdoc(description: string | undefined, deprecationReason: string | undefined, indent = ''): string[] {
  if (!description && deprecationReason === undefined) {
    return []
  }

  if (description && deprecationReason !== undefined) {
    return [
      `${indent}/**`,
      `${indent} * ${description}`,
      deprecationReason
        ? `${indent} * @deprecated ${deprecationReason}`
        : `${indent} * @deprecated`,
      `${indent} */`,
    ]
  }

  if (deprecationReason !== undefined) {
    return deprecationReason
      ? [`${indent}/** @deprecated ${deprecationReason} */`]
      : [`${indent}/** @deprecated */`]
  }

  if (!description!.includes('\n')) {
    return [`${indent}/** ${description} */`]
  }
  const out = [`${indent}/**`]
  for (const line of description!.split('\n')) {
    out.push(`${indent} * ${line}`)
  }
  out.push(`${indent} */`)
  return out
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
  for (const [name, { input, output }] of Object.entries(schemaData.scalarTypes)) {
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
  for (const [name, { description, args }] of Object.entries(schemaData.inputObjects)) {
    push(...jsdoc(description, undefined))
    push(
      `type ${nameMap.get(name)} = ${helper('InputObjectType')}<'${name}', {`,
      ...args.flatMap((field) => {
        const doc = jsdoc(field.description, field.deprecationReason, '  ')
        return [...doc, `  ${field.name}: ${helper('Input')}<${modifierToTypeStr(field.type, nameMap)}>`]
      }),
      `}>`,
      '',
    )
  }

  // Object types
  for (const [name, { description, fields }] of Object.entries(schemaData.typeObjects)) {
    push(...jsdoc(description, undefined))
    push(`type ${nameMap.get(name)} = ${helper('ObjectType')}<'${name}', {`)
    for (const { name: fieldName, res, args, description: fieldDesc, deprecationReason } of fields) {
      const doc = jsdoc(fieldDesc, deprecationReason, '  ')
      if (Object.keys(args).length > 0) {
        push(
          ...doc,
          `  ${fieldName}: ${helper('Field')}<${modifierToTypeStr(res, nameMap)}, {`,
          ...Object.entries(args).map(
            ([key, val]) => `    ${key}: ${helper('Input')}<${modifierToTypeStr(val, nameMap)}>`,
          ),
          `  }>`,
        )
      }
      else {
        push(...doc)
        push(`  ${fieldName}: ${helper('Field')}<${modifierToTypeStr(res, nameMap)}>`)
      }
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
      ...fields.flatMap(({ name: fn, res, description: fieldDesc, deprecationReason }) => [
        ...jsdoc(fieldDesc, deprecationReason, '  '),
        `  ${fn}: ${helper('Field')}<${modifierToTypeStr(res, nameMap)}>`,
      ]),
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
  const customRoots = schemaData.getCustomOperationRoots()
  if (customRoots) {
    const hashArg = options.sourceHash
      ? `'${options.sourceHash}'`
      : 'string'
    const rootEntries = (['query', 'mutation', 'subscription'] as const)
      .filter(op => customRoots[op] !== undefined)
      .map(op => `${op}: '${customRoots[op]}'`)
    const rootsArg = rootEntries.length > 0
      ? `{ ${rootEntries.join(', ')} }`
      : '{}'
    push(
      `export type Schema = ${helper('DefineSchema')}<{`,
      ...Array.from(nameMap.entries()).map(([n, tn]) => `  ${n}: ${tn}`),
      `}, ${hashArg}, ${rootsArg}>`,
      '',
    )
  }
  else if (options.sourceHash) {
    push(
      `export type Schema = ${helper('DefineSchema')}<{`,
      ...Array.from(nameMap.entries()).map(([n, tn]) => `  ${n}: ${tn}`),
      `}, '${options.sourceHash}'>`,
      '',
    )
  }
  else {
    push(
      `export type Schema = ${helper('DefineSchema')}<{`,
      ...Array.from(nameMap.entries()).map(([n, tn]) => `  ${n}: ${tn}`),
      `}>`,
      '',
    )
  }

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

    it('generates DefineSchema export', () => {
      const data = parseSchema(SIMPLE_SDL)
      const code = printSchema(data)
      expect(code).toContain('export type Schema = __Gazania_DefineSchema<{')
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
      expect(code).toContain(`}, 'sha256:abc123'>`)
    })

    it('does not output hash when sourceHash is not provided', async () => {
      const { parseSchema } = await import('./parse')
      const data = parseSchema(SIMPLE_SDL)
      const code = printSchema(data)
      expect(code).not.toContain(`, 'sha256:`)
      expect(code).toMatch(/__Gazania_DefineSchema<\{[^>]*\}>/)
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
      expect(code).toContain(`}, string, { query: 'Root', mutation: 'Mut' }>`)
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
      expect(code).toContain(`}, 'sha256:deadbeef', { query: 'Root' }>`)
    })
  })
}
