# Setup & Configuration

## Requirements

- Node.js >= 22.12.0
- `graphql` ^16.13.2 or ^17.0.0 (peer dependency)
- TypeScript >= 7.1 for `.graphqls` schema files (recommended) and for `gazania extract`
- TypeScript ^5.0 / ^6.0 also works for the builder and for `gazania generate`; extraction on TypeScript 6.x needs `@typescript/native` >= 7.1 installed alongside it

The `.graphqls` workflow types schema files through TypeScript's content mapper API, so it requires the project's compiler **and** editor TS server to be >= 7.1. If the project stays on TypeScript 5.x/6.x, use [`gazania generate`](#alternative-gazania-generate-typescript-56) instead.

## Install

```sh
pnpm add gazania graphql
```

## Recommended: `.graphqls` content mapper

With TypeScript >= 7.1 you never generate a schema file: the SDL file itself is the schema type. No `gazania.config.ts` is involved.

### 1. Register the mapper in `tsconfig.json`

```json
{
  "compilerOptions": {
    "moduleResolution": "bundler"
  },
  "include": ["src"],
  "contentMappers": [
    { "package": "gazania", "extensions": [".graphqls"] }
  ]
}
```

One entry covers every `.graphqls` file in the project, so adding another schema never touches this file again.

The mapper runs as an external process:

- Build from the CLI with `--runExternalCode`, e.g. `tsc --noEmit --runExternalCode`.
- In VS Code, trust the workspace, allow content mappers when prompted, and use TypeScript >= 7.1.

### 2. Add or fetch the schema

Write the SDL to `src/schema.graphqls`, or pull it from a source:

```sh
# From a GraphQL endpoint
npx gazania fetch https://api.example.com/graphql -o src/schema.graphqls

# With authentication headers (repeatable, URL sources only)
npx gazania fetch https://api.example.com/graphql \
  -H "Authorization: Bearer $API_TOKEN" \
  -o src/schema.graphqls

# From an introspection JSON or a local schema file
npx gazania fetch introspection.json -o src/schema.graphqls
```

`gazania fetch` prints SDL with `-o -` (or no `-o`) and accepts `--method GET|POST` for URL sources. Any other tool that emits standard GraphQL SDL works the same way.

> **Commit `.graphqls` files.** They are standard GraphQL SDL, not generated artifacts: committing them gives offline type checking, deterministic CI builds, and readable schema diffs in PRs.
>
> ```json
> // package.json
> {
>   "scripts": {
>     "schema:fetch": "gazania fetch https://api.example.com/graphql -o src/schema.graphqls",
>     "typecheck": "tsc --noEmit --runExternalCode"
>   }
> }
> ```

### 3. Create a typed builder

Import the schema type straight from the `.graphqls` file:

```ts
import type { Schema } from './schema.graphqls'
import { createGazania } from 'gazania'

export const gazania = createGazania<Schema>()
```

Because the import is type-only, nothing loads the file at runtime — no bundler plugin or SDL loader is needed. Enums are exported from the same module:

```ts
import type { Status } from './schema.graphqls'
```

Export the builder from a shared module (e.g. `src/gazania.ts`) so query files do not repeat the schema import.

### 4. Custom scalars

Custom scalars default to `unknown`. Override them on the schema type — this is the only place scalars are configured in `.graphqls` mode. The content mapper accepts **no** tsconfig `options`, so there is no `options.scalars` entry; `contentMappers` stays exactly one line.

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

A single type applies to both input and output positions. Use `{ input, output }` when variables/arguments and results differ.

### 5. Multiple schemas

Keep one `.graphqls` file per schema and one builder per schema:

```ts
// src/gazania/shop.ts
import type { Schema as ShopSchema } from '../shop.graphqls'
import { createGazania } from 'gazania'

export const shop = createGazania<ShopSchema>()
```

```ts
// src/gazania/blog.ts
import type { Schema as BlogSchema } from '../blog.graphqls'
import { createGazania } from 'gazania'

export const blog = createGazania<BlogSchema>()
```

All schemas can be typed in one `tsc --noEmit --runExternalCode` run, and `gazania extract` validates each operation against the schema its builder is typed with.

## Alternative: `gazania generate` (TypeScript 5/6)

Use this when the project runs TypeScript 5.x/6.x, or when you prefer pre-generated types on disk for a very large schema.

### One-off CLI

```sh
# From a URL
npx gazania generate --schema https://api.example.com/graphql --output src/schema.ts

# From a local file
npx gazania generate --schema schema.graphql --output src/schema.ts

# From an introspection JSON
npx gazania generate --schema introspection.json --output src/schema.ts
```

Then pass the generated type:

```ts
import type { Schema } from './schema'
import { createGazania } from 'gazania'

export const gazania = createGazania<Schema>()
```

### Config file

Create `gazania.config.ts` (or `gazania.config.js`) in the project root:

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

Then run without arguments:

```sh
npx gazania generate
```

#### Authenticated endpoints

```ts
import { defineConfig } from 'gazania/config'

export default defineConfig({
  schemas: [
    {
      schema: {
        url: 'https://api.example.com/graphql',
        headers: { Authorization: `Bearer ${process.env.API_TOKEN}` },
      },
      output: 'src/schema.ts',
    },
  ],
})
```

#### Custom scalar mappings

Custom scalars default to `unknown`. Override them with the codegen `scalars` option (or in TypeScript via `Schema<{ ... }>`, which works identically for generated files):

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
        BigInt: { input: 'string | number', output: 'string' },
      },
    },
  ],
})
```

#### Schema source formats

| Source | Example |
|---|---|
| URL | `'https://api.example.com/graphql'` |
| Local file | `'./schema.graphql'` or `'./schema.graphqls'` |
| URL with headers | `{ url: 'https://...', headers: { Authorization: 'Bearer ...' } }` |
| SDL string | `{ sdl: 'type Query { hello: String }' }` |
| Introspection JSON string | `{ json: '{ "data": { "__schema": ... } }' }` |
| Custom getter | `() => fetchSchemaSDL()` |

#### Multiple schemas in one config

```ts
import { defineConfig } from 'gazania/config'

export default defineConfig({
  schemas: [
    { schema: 'https://api-a.example.com/graphql', output: 'src/schema-a.ts' },
    { schema: 'https://api-b.example.com/graphql', output: 'src/schema-b.ts' },
  ],
})
```

### URL-based builder initialization

A generated file registers itself by URL via module augmentation, so the builder can reference the schema by URL without importing the type:

```ts
import { createGazania } from 'gazania'

const gazania = createGazania('https://api.example.com/graphql')
```

The bare `createGazania()` overload returns an untyped builder and gives no field checking — pass a schema type or a registered URL instead.

> **NEVER commit generated `.ts` schema files.** Add them to `.gitignore` and regenerate in the build or CI pipeline. Unlike standard `.graphqls` SDL files, the generated format is not a stability guarantee and may change in any Gazania release without a semver major bump.
>
> ```
> # .gitignore
> src/schema.ts
> ```

### Programmatic codegen API

Use `gazania/codegen` in build scripts instead of the CLI:

```ts
import { writeFile } from 'node:fs/promises'
import { generate } from 'gazania/codegen'

const sdl = `type Query { hello: String }`

const code = generate({
  source: sdl,
  scalars: { DateTime: 'string' },
})
await writeFile('src/schema.ts', code)
```

`generate()` accepts a `source` (SDL string, introspection JSON string, or `GraphQLSchema`), plus optional `scalars`, `url`, and `sourceHash`.
