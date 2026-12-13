# Gazania API

API reference for the `gazania` package.

## `createGazania`

Creates a typed GraphQL query builder from a schema definition.

### Signatures

```ts
function createGazania<T extends DefineSchema<any, any, any, any> = never>(): [T] extends [never] ? UnknownSchema : TypedGazania<T>
function createGazania<T extends DefineSchema<any, any, any, any>>(schema: T): TypedGazania<T>
function createGazania<T extends keyof Schemas>(url: T): TypedGazania<Schemas[T]>
function createGazania<T extends string>(url: T): UnknownSchema
```

### Parameters

| Parameter | Type | Description |
|---|---|---|
| *(type argument)* | `DefineSchema<any, any, any, any>` | A schema type, passed as `createGazania<Schema>()` (recommended) |
| `schema` | `DefineSchema<any, any, any, any>` | A schema value, passed as `createGazania({} as Schema)` (supported) |
| `url` | `string` | A registered schema URL, for schemas generated from a URL |

### Returns

A `Gazania` object with typed builder methods.

### Usage

Recommended — pass the schema type argument. It works with `Schema` imported from a `.graphqls` file (TypeScript >= 7.1, no config file) or from a `gazania generate` output file, and it accepts scalar overrides:

```ts
import type { Schema } from './schema.graphqls'
import { createGazania } from 'gazania'

const gazania = createGazania<Schema>()
```

```ts
// Custom scalars are overridden on the Schema type, in TypeScript only
import type { Decimal } from 'decimal.js'
import type { Schema } from './schema.graphqls'

const gazania = createGazania<Schema<{
  DateTime: string
  Money: { input: string | number, output: Decimal }
}>>()
```

Supported — pass the schema as a value when you already have one in hand:

```ts
import type { Schema } from './schema'
import { createGazania } from 'gazania'

const gazania = createGazania({} as Schema)
```

URL form — for schema files generated from a URL, which register themselves in the `Schemas` interface:

```ts
import { createGazania } from 'gazania'

const gazania = createGazania('https://api.example.com/graphql')
```

Without a schema the builder is untyped (`UnknownSchema`):

```ts
const gazania = createGazania()
```

## `Gazania`

The builder object returned by `createGazania`. Provides methods for creating GraphQL operations.

### `gazania.query(name?)`

Creates a query operation builder.

| Parameter | Type | Default | Description |
|---|---|---|---|
| `name` | `string` | `undefined` | Operation name |

Returns: [`OperationBuilderWithoutVars`](#operationbuilderwithoutvars)

### `gazania.mutation(name?)`

Creates a mutation operation builder.

| Parameter | Type | Default | Description |
|---|---|---|---|
| `name` | `string` | `undefined` | Operation name |

Returns: [`OperationBuilderWithoutVars`](#operationbuilderwithoutvars)

### `gazania.subscription(name?)`

Creates a subscription operation builder.

| Parameter | Type | Default | Description |
|---|---|---|---|
| `name` | `string` | `undefined` | Operation name |

Returns: [`OperationBuilderWithoutVars`](#operationbuilderwithoutvars)

### `gazania.fragment(name)`

Creates a fragment builder.

| Parameter | Type | Description |
|---|---|---|
| `name` | `string` | Fragment name |

Returns: [`FragmentBuilder`](#fragmentbuilder)

### `gazania.partial(name)`

Creates a partial (reusable selection) builder.

| Parameter | Type | Description |
|---|---|---|
| `name` | `string` | Partial name |

Returns: [`PartialBuilder`](#partialbuilder)

### `gazania.section(name)`

Creates a section builder. Sections behave like partials at runtime, but their result types are transparent instead of masked.

| Parameter | Type | Description |
|---|---|---|
| `name` | `string` | Section name |

Returns: [`SectionBuilder`](#sectionbuilder)

### `gazania.enum(value)`

Creates a typed enum value for use in arguments.

| Parameter | Type | Description |
|---|---|---|
| `value` | `string` | Enum value |

Returns: `EnumPackage<T>` — A callable that returns the enum value.

---

## OperationBuilderWithoutVars

Builder for operations that haven't declared variables yet.

### `.vars(definitions)`

Declares variables for the operation.

| Parameter | Type | Description |
|---|---|---|
| `definitions` | `VariableDefinitions` | Object mapping variable names to GraphQL type strings |

Returns: [`OperationBuilderWithVars`](#operationbuilderwithvars)

```ts
gazania.query('Test')
  .vars({ id: 'Int!', name: 'String = "default"' })
```

### `.directives(fn)`

Adds operation-level directives.

| Parameter | Type | Description |
|---|---|---|
| `fn` | `() => DirectiveInput[]` | Function returning directive tuples |

Returns: `OperationBuilderWithoutVars`

```ts
gazania.query('Test')
  .directives(() => [
    [
      '@cached',
      { ttl: 60 }
    ]
  ])
```

### `.select(callback)`

Executes the selection and builds the document.

| Parameter | Type | Description |
|---|---|---|
| `callback` | `($: RootDollar) => FieldDollar` | Selection callback |

Returns: `DocumentNode` (typed as `TypedDocumentNode`)

```ts
gazania.query('Test')
  .select($ => $.select(['id', 'name']))
```

---

## OperationBuilderWithVars

Builder for operations that have declared variables.

### `.directives(fn)`

Adds operation-level directives with access to variables.

| Parameter | Type | Description |
|---|---|---|
| `fn` | `(vars) => DirectiveInput[]` | Function receiving variables and returning directive tuples |

Returns: `OperationBuilderWithVars`

### `.select(callback)`

Executes the selection with access to variables.

| Parameter | Type | Description |
|---|---|---|
| `callback` | `($: RootDollar, vars) => FieldDollar` | Selection callback with variables |

Returns: `DocumentNode` (typed as `TypedDocumentNode`)

```ts
gazania.query('Test')
  .vars({ id: 'Int!' })
  .select(($, vars) => $.select([
    {
      user: $ => $.args({ id: vars.id }).select(['name']),
    }
  ]))
```

---

## FragmentBuilder

Builder for named GraphQL fragments.

### `.on(typeName)`

Specifies the type condition for the fragment.

| Parameter | Type | Description |
|---|---|---|
| `typeName` | `string` | The GraphQL type name |

Returns: `FragmentBuilderOnType`

### FragmentBuilderOnType

#### `.vars(definitions)`

Declares variables for the fragment.

Returns: `FragmentBuilderOnTypeWithVar`

#### `.directives(fn)`

Adds directives to the fragment definition.

| Parameter | Type | Description |
|---|---|---|
| `fn` | `() => DirectiveInput[]` | Function returning directive tuples |

Returns: `FragmentBuilderOnType`

```ts
gazania.fragment('UserFields')
  .on('User')
  .directives(() => [
    [
      '@deprecated',
      { reason: 'use NewFields' }
    ]
  ])
  .select($ => $.select(['id', 'name', 'email']))
```

#### `.select(callback)`

Builds the fragment document.

Returns: `DocumentNode`

```ts
gazania.fragment('UserFields')
  .on('User')
  .select($ => $.select(['id', 'name', 'email']))
```

### FragmentBuilderOnTypeWithVar

#### `.directives(fn)`

Adds directives to the fragment definition with access to variable proxies.

| Parameter | Type | Description |
|---|---|---|
| `fn` | `(vars) => DirectiveInput[]` | Function receiving variables and returning directive tuples |

Returns: `FragmentBuilderOnTypeWithVar`

#### `.select(callback)`

Builds the fragment document with variable access.

Returns: `DocumentNode`

---

## PartialBuilder

Builder for reusable selection partials.

### `.on(typeName)`

Specifies the type condition.

| Parameter | Type | Description |
|---|---|---|
| `typeName` | `string` | The GraphQL type name |

Returns: `PartialBuilderOnType`

### PartialBuilderOnType

#### `.vars(definitions)`

Declares variables for the partial.

Returns: `PartialBuilderOnTypeWithVar`

#### `.directives(fn)`

Adds directives to the fragment **definition** (not the spread site).

| Parameter | Type | Description |
|---|---|---|
| `fn` | `() => DirectiveInput[]` | Function returning directive tuples |

Returns: `PartialBuilderOnType`

```ts
const userPartial = gazania.partial('UserFields')
  .on('User')
  .directives(() => [
    [
      '@deprecated',
      { reason: 'use newPartial' }
    ]
  ])
  .select($ => $.select(['id', 'name']))
```

#### `.select(callback)`

Builds the partial package.

Returns: `PartialPackage` — A function that can be spread into selections.

```ts
const userPartial = gazania.partial('UserFields')
  .on('User')
  .select($ => $.select(['id', 'name']))

// Usage in a query
gazania.query('GetUser')
  .select($ => $.select([
    {
      user: $ => $.select([
        ...userPartial({})
      ]),
    }
  ]))
```

### PartialBuilderOnTypeWithVar

#### `.directives(fn)`

Adds directives to the fragment definition with access to variable proxies.

| Parameter | Type | Description |
|---|---|---|
| `fn` | `(vars) => DirectiveInput[]` | Function receiving variables and returning directive tuples |

Returns: `PartialBuilderOnTypeWithVar`

#### `.select(callback)`

Builds the partial package with variable access.

Returns: `PartialPackage`

---

## SectionBuilder

Builder for reusable selection sections.

### `.on(typeName)`

Specifies the type condition.

| Parameter | Type | Description |
|---|---|---|
| `typeName` | `string` | The GraphQL type name |

Returns: `SectionBuilderOnType`

### SectionBuilderOnType

#### `.vars(definitions)`

Declares variables for the section.

Returns: `SectionBuilderOnTypeWithVar`

#### `.directives(fn)`

Adds directives to the fragment definition (not the spread site).

| Parameter | Type | Description |
|---|---|---|
| `fn` | `() => DirectiveInput[]` | Function returning directive tuples |

Returns: `SectionBuilderOnType`

#### `.select(callback)`

Builds the section package.

Returns: `SectionPackage` — A function that can be spread into selections.

```ts
gazania.section('UserFields')
  .on('User')
  .select($ => $.select(['id', 'name']))
```

### SectionBuilderOnTypeWithVar

#### `.directives(fn)`

Adds directives to the fragment definition with access to variable proxies.

| Parameter | Type | Description |
|---|---|---|
| `fn` | `(vars) => DirectiveInput[]` | Function receiving variables and returning directive tuples |

Returns: `SectionBuilderOnTypeWithVar`

#### `.select(callback)`

Builds the section package with variable access.

Returns: `SectionPackage`

---

## FieldDollar

The dollar object available in field selection callbacks.

### `.args(arguments)`

Sets field arguments.

| Parameter | Type | Description |
|---|---|---|
| `arguments` | `ArgumentMap` | Object of argument key-value pairs |

Returns: `FieldDollar`

### `.select(selection)`

Sets the nested field selection.

| Parameter | Type | Description |
|---|---|---|
| `selection` | `SelectionInput` | Array of field selections |

Returns: `FieldDollar`

### `.directives(...directives)`

Adds one or more directives to the field.

| Parameter | Type | Description |
|---|---|---|
| `directives` | `DirectiveInput[]` | Directive tuples |

Returns: `FieldDollar`

### `.enum(value)`

Creates a typed enum value (convenience method).

| Parameter | Type | Description |
|---|---|---|
| `value` | `string` | Enum value |

Returns: `EnumPackage<T>`

---

## Type utilities

### `ResultOf<T>`

Extracts the result type from a `TypedDocumentNode`.

```ts
type Result = ResultOf<typeof myQuery>
```

### `VariablesOf<T>`

Extracts the variables type from a `TypedDocumentNode`.

```ts
type Variables = VariablesOf<typeof myQuery>
```

### `TypedDocumentNode<TResult, TVars>`

A `DocumentNode` that carries result and variable type information. Compatible with GraphQL clients that support typed documents.

---

## Types

### `DirectiveInput`

A directive is specified as a tuple:

```ts
type DirectiveInput = [name: string, args?: Record<string, unknown>]
```

### `VariableDefinitions`

Variable definitions are specified as an object mapping variable names to GraphQL type strings:

```ts
type VariableDefinitions = Record<string, string>
```

### `SelectionInput`

An array of field selections:

```ts
type SelectionInput = Array<string | SelectionObject>
```

### `SelectionObject`

An object mapping field names to selection values:

```ts
interface SelectionObject {
  [key: string]: true | ((dollar: FieldDollar) => FieldDollar)
}
```

### `Schemas`

Module augmentation interface for registering named schemas. `gazania generate` emits this augmentation in schema files generated from a URL source; `.graphqls` schemas and local-file generated schemas are passed to `createGazania` as a type argument instead.

```ts
declare module 'gazania' {
  interface Schemas {
    'https://api.example.com/graphql': MySchema
  }
}
```

### `DefineSchema<Namespace, SchemaHash, Roots, Scalars>`

The type that represents a GraphQL schema in the TypeScript type system. It is produced by the `.graphqls` content mapper and by `gazania generate`, so both schema loading modes expose identical types.

- **`Namespace`** — Maps GraphQL type names to their TypeScript representations.
- **`SchemaHash`** — A schema identity string (defaults to `string`). It lets Gazania distinguish operations from different schemas in projects that use multiple schemas, and drives multi-schema validation in `gazania extract`.
- **`Roots`** — Maps the `query`/`mutation`/`subscription` operations to their root type names (defaults to `Query`, `Mutation`, `Subscription`).
- **`Scalars`** — Per-schema custom scalar overrides (defaults to no overrides).

`Schema` is declared generically over the scalar map, so overrides are applied at the builder:

```ts
export type Schema<
  Scalars extends { DateTime?: unknown } = DefaultScalars,
> = DefineSchema<{
  Query: Type_Query
  User: Type_User
  // ...
}, 'sha256:...', DefaultSchemaRoots, Scalars>
```

```ts
import type { Schema } from './schema.graphqls'
import { createGazania } from 'gazania'

const gazania = createGazania<Schema<{ DateTime: string }>>()
```

---

## Extract API

Use the extract API for programmatic access to static query extraction. Import it from `gazania/extract`.

```ts
import { extract } from 'gazania/extract'
```

Extraction runs on the TypeScript 7.1+ native compiler: the driver loads `typescript/sync`, or `@typescript/native/sync` in the TypeScript 6 compatibility setup where `typescript` stays on 6.x. Non-JS/TS sources (`.vue`, `.astro`, `.mdx`, `.graphqls`, …) are handled through the `contentMappers` registered in your `tsconfig.json`.

### `extract(options)`

Scans source files for Gazania operations and returns a persisted query manifest.

```ts
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { extract } from 'gazania/extract'
import { nodeFileSystem } from 'gazania/extract/node'

const hash = (body: string) => `sha256:${createHash('sha256').update(body).digest('hex')}`

const { manifest, skipped } = await extract({
  dir: resolve('src'),
  tsconfig: resolve('tsconfig.json'),
  hash,
  fs: nodeFileSystem,
  basePath: resolve('.'),
})
```

`fs` is required: the extraction core is environment-agnostic, so every file operation goes through the filesystem you inject. `nodeFileSystem` from `gazania/extract/node` covers Node.js; other runtimes pass an in-memory implementation of `ExtractFS`.

If a Gazania call cannot be statically evaluated, `extract()` throws an `ExtractionError`. You can suppress specific failure types by passing `ignoreCategories`:

```ts
const { manifest, skipped } = await extract({
  dir: resolve('src'),
  tsconfig: resolve('tsconfig.json'),
  hash,
  fs: nodeFileSystem,
  ignoreCategories: ['unresolved', 'circular'],
})
```

### `ExtractionError`

Thrown when Gazania detects calls that it cannot statically evaluate.

```ts
try {
  await extract({
    dir: resolve('src'),
    tsconfig: resolve('tsconfig.json'),
    hash,
    fs: nodeFileSystem
  })
}
catch (err) {
  if (err instanceof ExtractionError) {
    for (const entry of err.skipped) {
      console.error(`${entry.file}:${entry.line}: ${entry.reason}`)
    }
  }
}
```

| Property | Type | Description |
|---|---|---|
| `skipped` | `SkippedExtraction[]` | Calls that failed extraction |

### `validateManifest(manifest, schema)`

Validates all operations in an extracted manifest against a GraphQL schema. For each operation, transitive fragment dependencies are resolved and merged into a single document so that fragment spreads are satisfied during validation.

```ts
import { validateManifest } from 'gazania/extract'
import { buildASTSchema, parse } from 'graphql'

const schema = buildASTSchema(parse(sdlString))
const { errors, warnings } = validateManifest(manifest, schema)

for (const e of errors) {
  console.error(`${e.loc.file}:${e.loc.start.line} ${e.message}`)
}
```

Returns `{ errors: ValidationError[], warnings: ValidationWarning[] }`.

- **Errors** — produced by GraphQL spec compliance rules (`specifiedRules`). These indicate queries that will fail at runtime (unknown fields, missing arguments, type mismatches, etc.).
- **Warnings** — produced by `NoDeprecatedCustomRule`. These indicate usage of deprecated fields.

### `validateManifestBySchema(manifest, schemasByHash)`

Validates operations in a multi-schema project. Operations and fragments are grouped by their `schemaHash` and validated against the matching schema from the provided map.

```ts
import { validateManifestBySchema } from 'gazania/extract'
import { buildASTSchema, parse } from 'graphql'

const schemasByHash = new Map([
  [
    'sha256:abc...',
    buildASTSchema(parse(blogSdl))
  ],
  [
    'sha256:def...',
    buildASTSchema(parse(shopSdl))
  ],
])

const { errors, warnings, unmatched } = validateManifestBySchema(manifest, schemasByHash)
```

Returns `{ errors: ValidationError[], warnings: ValidationWarning[], unmatched: { name: string, loc: SourceLoc }[] }`.

- **`unmatched`** — operations or fragments whose `schemaHash` does not match any schema in the map, or entries with no `schemaHash` when typed schemas are expected.

The CLI uses this automatically when a config file defines schemas, or when `.graphqls` schemas are auto-discovered through the content mapper, and `gazania extract` runs without `--schema`.

### Types

#### `ValidationError`

| Property | Type | Description |
|---|---|---|
| `loc` | `SourceLoc` | Source location of the invalid operation |
| `message` | `string` | Validation error message |

#### `ValidationWarning`

| Property | Type | Description |
|---|---|---|
| `loc` | `SourceLoc` | Source location of the operation using a deprecated field |
| `message` | `string` | Deprecation warning message |

### Types

#### `ExtractOptions`

| Property | Type | Default | Description |
|---|---|---|---|
| `dir` | `string` | — | **(required)** Absolute path to directory to scan for source files |
| `include` | `string` *(optional)* | `'**/*.{ts,tsx,js,jsx}'` plus the extensions declared under `contentMappers` in `tsconfig` | Glob pattern for files to include |
| `hash` | `HashFn` | — | **(required)** Hash function for computing operation identifiers |
| `tsconfig` | `string` | — | **(required)** Path to `tsconfig.json`, used for cross-file resolution, type-aware detection, and `contentMappers` discovery |
| `ignoreCategories` | `SkippedExtractionCategory[]` *(optional)* | `[]` | Categories of failures to suppress |
| `basePath` | `string` *(optional)* | `dir` | Base directory for relativizing `locs[].file` and `SkippedExtraction.file` paths in the result |
| `logger` | `ExtractLogger` *(optional)* | — | Logger for extraction diagnostics (`debug`, `warn`, `error`) |
| `fs` | `ExtractFS` | — | **(required)** Synchronous file-system interface for all file operations during extraction |

#### `ExtractFS`

Minimal synchronous file-system interface. The core ships no filesystem of its own — `nodeFileSystem` from `gazania/extract/node` implements it for Node.js. All methods must be synchronous, because the native compiler's sync API is synchronous; for async environments, preload files into memory before calling `extract()`.

| Method | Required | Description |
|---|---|---|
| `readFile(path: string): string \| undefined` | Yes | Read file contents. Returns `undefined` when the file does not exist |
| `readDirectory(path, extensions?, excludes?, includes?, depth?): string[]` | Yes | Recursively list files in a directory. Should exclude `node_modules` and `.git` |
| `fileExists(path: string): boolean` | No | Check if a file exists. Falls back to `readFile(path) !== undefined` if not provided |

```ts
import { extract } from 'gazania/extract'

// Use with a virtual file system
const vfs: Map<string, string> = new Map([
  ['/project/src/operations/GetUser.ts', '...'],
  ['/project/tsconfig.json', '{"compilerOptions":{"target":"esnext","module":"esnext","moduleResolution":"bundler"}}'],
])

await extract({
  dir: '/project/src',
  tsconfig: '/project/tsconfig.json',
  hash,
  fs: {
    readFile: path => vfs.get(path),
    fileExists: path => vfs.has(path),
    readDirectory: (dir, extensions) =>
      [
        ...vfs.keys()
      ].filter(k => k.startsWith(dir) && (!extensions || extensions.some(e => k.endsWith(e)))),
  },
})
```

#### `ExtractSystem`

The filesystem shape the compiler driver consumes: `ExtractFS` plus optional path and directory helpers. `nodeFileSystem` from `gazania/extract/node` implements the full interface.

| Member | Required | Description |
|---|---|---|
| `resolvePath(path: string): string` | No | Resolve a path to an absolute path |
| `getCurrentDirectory(): string` | No | Current working directory used for relative path resolution |
| `directoryExists(path: string): boolean` | No | Check whether a directory exists |
| `getDirectories(path: string): string[]` | No | List subdirectories of a path |

#### `ExtractResult`

| Property | Type | Description |
|---|---|---|
| `manifest` | `ExtractManifest` | The extracted manifest containing operations and fragments |
| `skipped` | `SkippedExtraction[]` | Gazania calls that were detected but not extracted |
| `schemaFiles` | `string[]` *(optional)* | Schema files (for example `.graphqls`) loaded into the TypeScript program through Gazania's content mapper |

#### `ManifestEntry`

| Property | Type | Description |
|---|---|---|
| `body` | `string` | The GraphQL operation or fragment body |
| `hash` | `string` | Body hash in `algorithm:hex` format |
| `locs` | `SourceLoc[]` | Source locations where this document was defined |
| `schemaHash` | `string` *(optional)* | Schema identity hash from the builder's schema type (`.graphqls` content mapper or generated `Schema`) |

#### `ManifestFragmentEntry`

Extends `ManifestEntry` with fragment-specific location metadata.

| Property | Type | Description |
|---|---|---|
| `locs` | `FragmentSourceLoc[]` | Source locations, each with a `fragmentMode` |

#### `FragmentSourceLoc`

Extends `SourceLoc` with:

| Property | Type | Description |
|---|---|---|
| `fragmentMode` | `'fragment' \| 'partial' \| 'section'` | How the fragment was created |

#### `SourceLoc`

| Property | Type | Description |
|---|---|---|
| `file` | `string` | Path to the source file (relative to `basePath` when set) |
| `start` | `SourceLocation` | Start position of the operation |
| `end` | `SourceLocation` | End position of the operation |

#### `SourceLocation`

| Property | Type | Description |
|---|---|---|
| `line` | `number` | 1-based line number |
| `column` | `number` | 1-based column number |
| `offset` | `number` | 0-based character offset from the start of the file |

#### `SkippedExtraction`

| Property | Type | Description |
|---|---|---|
| `file` | `string` | Path to the file with the skipped call (relative to `basePath` when set) |
| `line` | `number` | 1-based line number |
| `reason` | `string` | Error message from the failed evaluation |
| `category` | `SkippedExtractionCategory` | Failure category |

#### `SkippedExtractionCategory`

```ts
type SkippedExtractionCategory = 'unresolved' | 'analysis' | 'circular'
```

- **`unresolved`** — A referenced partial, section, or variable could not be found.
- **`analysis`** — The builder chain could not be statically evaluated. This often happens when it depends on runtime values.
- **`circular`** — Circular reference detected between partials or sections.

