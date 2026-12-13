# Workflows

How to load GraphQL schemas and configure Gazania in your project.

## Choosing a schema workflow

| Workflow | Requirements | Best for |
|---|---|---|
| **`.graphqls` content mapper (recommended)** | TypeScript >= 7.1 | Zero-config setup, instant feedback on schema edits, multiple schemas with per-schema TS scalar types |
| **CLI code generation (`gazania generate`)** | TypeScript >= 5.0 | TypeScript 5.x/6.x projects, or caching pre-generated types for very large schemas |

---

## `.graphqls` content mapper (recommended)

With TypeScript >= 7.1, Gazania types `.graphqls` SDL files directly in the compiler — no `gazania.config.ts` and no generated TypeScript files.

### 1. Register the mapper once in `tsconfig.json`

```json
{
  "compilerOptions": {
    "target": "esnext",
    "module": "esnext",
    "moduleResolution": "bundler",
    "strict": true
  },
  "include": ["src"],
  "contentMappers": [
    { "package": "gazania", "extensions": [".graphqls"] }
  ]
}
```

This single entry covers every `.graphqls` file in your project — you do not need to touch `tsconfig.json` when adding more schemas.

### 2. Get your `.graphqls` schema

If you already maintain a GraphQL SDL file (for example in a monorepo or shared schema package), import it directly.

If your schema lives at a remote GraphQL endpoint or an introspection JSON file, pull it as SDL with `gazania fetch`:

```sh
# From an endpoint
npx gazania fetch https://api.example.com/graphql -o src/schema.graphqls

# With authentication headers
npx gazania fetch https://api.example.com/graphql \
  -H "Authorization: Bearer $API_TOKEN" \
  -o src/schema.graphqls

# From an introspection JSON file
npx gazania fetch introspection.json -o src/schema.graphqls
```

Any tool that produces standard GraphQL SDL (such as `rover graph introspect`) works identically. Add a `schema:fetch` script to `package.json` whenever you want to refresh the local file:

```json
{
  "scripts": {
    "schema:fetch": "gazania fetch https://api.example.com/graphql -o src/schema.graphqls",
    "typecheck": "tsc --noEmit --runExternalCode"
  }
}
```

### 3. Export a typed builder (and custom scalars)

Create a small shared module (e.g. `src/gazania.ts`) so query files do not repeat schema imports:

```ts
import type { Schema } from './schema.graphqls'
import { createGazania } from 'gazania'

export const gazania = createGazania<Schema>()
```

Custom scalars default to `unknown`. Override them directly on `Schema<{ ... }>` using real TypeScript types:

```ts
import type { Decimal } from 'decimal.js'
import type { Schema } from './schema.graphqls'
import { createGazania } from 'gazania'

export const gazania = createGazania<Schema<{
  DateTime: string
  JSON: Record<string, unknown>
  Money: { input: string | number, output: Decimal }
}>>()
```

When a scalar maps to a single type, it applies to both input and output positions. Use `{ input, output }` when input variables/arguments and query results differ.

### 4. Write queries and extract persisted queries

Import your shared `gazania` instance anywhere in your app:

```ts
import { gazania } from './gazania'

export const getUser = gazania.query('GetUser')
  .vars({ id: 'Int!' })
  .select(($, vars) => $.select([
    {
      user: $ => $.args({ id: vars.id }).select(['id', 'name']),
    }
  ]))
```

When you run `npx gazania extract`, Gazania automatically discovers every `.graphqls` schema referenced by your TypeScript program and validates operations against the matching schema — still with no `gazania.config.ts`. See [Persisted Queries](/guides/persisted-queries) and [Schema Files](/guides/schema-files).

---

## Code generation (`gazania generate`)

Use `gazania generate` when targeting TypeScript 5.x/6.x, or when you want pre-generated `.ts` schema files on disk.

### One-off CLI commands

```sh
# From a GraphQL endpoint
npx gazania generate --schema https://api.example.com/graphql --output src/schema.ts

# From a local SDL file
npx gazania generate --schema schema.graphql --output src/schema.ts

# From introspection JSON
npx gazania generate --schema introspection.json --output src/schema.ts
```

### Configuration file (`gazania.config.ts`)

For repeated codegen runs, create a `gazania.config.ts` (or `gazania.config.js`) file in your project root:

```ts
import { defineConfig } from 'gazania/config'

export default defineConfig({
  schemas: [
    {
      schema: 'https://api.example.com/graphql',
      output: 'src/schema.ts',
    },
  ],
})
```

Then run:

```sh
npx gazania generate
```

### Custom scalar mappings in codegen

Custom scalars default to `unknown`. You can override them either in TypeScript via `Schema<{ ... }>` (recommended — works identically on generated files) or in `gazania.config.ts` with `scalars`:

```ts
import { defineConfig } from 'gazania/config'

export default defineConfig({
  schemas: [
    {
      schema: 'https://api.example.com/graphql',
      output: 'src/schema.ts',
      scalars: {
        DateTime: 'string',
        JSON: 'Record<string, unknown>',
        BigInt: {
          input: 'string',
          output: 'string',
        },
      },
    },
  ],
})
```

### Schema source options

The `schema` field in `gazania.config.ts` supports multiple formats:

| Source | Example |
|---|---|
| URL | `'https://api.example.com/graphql'` |
| Local file | `'./schema.graphql'` or `'./schema.graphqls'` |
| URL with options | `{ url: 'https://...', headers: { Authorization: 'Bearer ...' } }` |
| SDL string | `{ sdl: 'type Query { hello: String }' }` |
| JSON string | `{ json: '{ "data": { "__schema": ... } }' }` |
| Custom getter | `() => fetchSchemaSDL()` |

### URL with custom headers

```ts
import { defineConfig } from 'gazania/config'

export default defineConfig({
  schemas: [
    {
      schema: {
        url: 'https://api.example.com/graphql',
        headers: {
          Authorization: `Bearer ${process.env.API_TOKEN}`,
        },
      },
      output: 'src/schema.ts',
    },
  ],
})
```

### Programmatic codegen API

You can also invoke the codegen API in build scripts:

```ts
import { writeFile } from 'node:fs/promises'
import { generate } from 'gazania/codegen'

const sdl = `type Query { hello: String }`

const code = generate({
  source: sdl,
  scalars: {
    DateTime: 'string',
  },
})

await writeFile('src/schema.ts', code)
```

`generate()` accepts a `GenerateConfig` object with a `source` field (SDL string, introspection JSON string, or `GraphQLSchema` object), plus optional `scalars`, `url`, and `sourceHash` fields.

::: warning Do not commit generated `.ts` schema files
Add generated `.ts` files to `.gitignore` and regenerate them in your build or CI pipeline. The format of generated `.ts` files is **not** a stability guarantee and may change in any Gazania release. Only the runtime API (`gazania.query()`, `createGazania`, `ResultOf`, etc.) follows semver.

```
# .gitignore
src/schema.ts
```
:::
