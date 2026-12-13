# Installation

## Install the package

::: code-group

```sh [npm]
npm install gazania graphql
```

```sh [pnpm]
pnpm add gazania graphql
```

```sh [yarn]
yarn add gazania graphql
```

```sh [bun]
bun add gazania graphql
```

:::

## Requirements

- **Node.js** >= 22.12.0
- **GraphQL** ^16.13.2 or ^17.0.0 (`graphql` peer dependency)
- **TypeScript** >= 7.1 (recommended for `.graphqls` schema files and persisted-query extraction), or ^5.0 / ^6.0 with `gazania generate`

Two features use the TypeScript 7.1 native compiler:

- **`.graphqls` schema files (recommended)** — typing GraphQL SDL files in place through Gazania's content mapper. Requires the project's TypeScript compiler and editor TS server to be `>= 7.1`.
- **Persisted-query extraction** — `gazania extract` and `gazania/extract`. Loads `typescript/sync`, or falls back to `@typescript/native/sync` when your project stays on TypeScript 6.x with `@typescript/native` >= 7.1 installed alongside it.

## Set up `.graphqls` schema loading (recommended)

On TypeScript >= 7.1, no schema codegen or `gazania.config.ts` is needed.

### 1. Register the content mapper in `tsconfig.json`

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

Because content mappers run an external process:

- Pass `--runExternalCode` when running `tsc` from the command line (e.g. `tsc --noEmit --runExternalCode`).
- In VS Code, trust the workspace and allow content mappers when prompted, using TypeScript >= 7.1.

### 2. Add or fetch your `.graphqls` schema

Put your GraphQL SDL in `src/schema.graphqls`, or pull it from a running endpoint with `gazania fetch`:

```sh
npx gazania fetch https://api.example.com/graphql -o src/schema.graphqls
```

::: tip Commit `.graphqls` files to git
A `.graphqls` file is standard GraphQL SDL — committing it gives you offline type checking, deterministic CI builds, and clean schema diffs in PRs.
:::

### 3. Create a shared typed builder

Import `Schema` directly from your `.graphqls` file and export a shared builder instance (for example from `src/gazania.ts`):

```ts
import type { Schema } from './schema.graphqls'
import { createGazania } from 'gazania'

export const gazania = createGazania<Schema>()
```

Need custom scalar mappings? Pass them directly as a type argument on `Schema` — no config file needed:

```ts
import type { Decimal } from 'decimal.js'
import type { Schema } from './schema.graphqls'
import { createGazania } from 'gazania'

export const gazania = createGazania<Schema<{
  DateTime: string
  Money: { input: string | number, output: Decimal }
}>>()
```

The `gazania` object gives you typed builders for GraphQL operations:

- `gazania.query()`: queries
- `gazania.mutation()`: mutations
- `gazania.subscription()`: subscriptions
- `gazania.fragment()`: named fragments
- `gazania.partial()`: reusable selection partials
- `gazania.section()`: unmasked reusable selection sections
- `gazania.enum()`: typed enum values

See [Schema Files](/guides/schema-files) for diagnostics, custom extensions, and limitations.

## Alternative: TypeScript 5/6 or pre-generated types

If your project runs TypeScript 5.x or 6.x (or you prefer pre-generated files for a very large schema), generate a TypeScript schema file with `gazania generate`:

```sh
npx gazania generate --schema https://api.example.com/graphql --output src/schema.ts
```

Or from a local file:

```sh
npx gazania generate --schema schema.graphql --output src/schema.ts
```

Then either pass the generated `Schema` type directly:

```ts
import type { Schema } from './schema'
import { createGazania } from 'gazania'

export const gazania = createGazania<Schema>()
```

Or, when generated from a URL, reference it via its registered URL:

```ts
import { createGazania } from 'gazania'

export const gazania = createGazania('https://api.example.com/graphql')
```

::: warning Do not commit generated `.ts` schema files
Add generated `.ts` output files to `.gitignore`. Unlike standard `.graphqls` SDL files, the internal format of generated `.ts` files is **not** a stability guarantee and may change in any Gazania release. Regenerate them in your build or CI pipeline.

```
# .gitignore
src/schema.ts
```
:::

See [Workflows](/get-started/workflows) for `gazania.config.ts` and programmatic codegen details.
