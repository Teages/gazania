# Installation

## Install the package

::: code-group

```sh [npm]
npm install gazania
```

```sh [pnpm]
pnpm install gazania
```

```sh [yarn]
yarn add gazania
```

```sh [bun]
bun install gazania
```

:::

## Requirements

- **Node.js** >= 22.12.0
- **GraphQL** ^16.13.2 or ^17.0.0 (`graphql` peer dependency)
- **TypeScript** ^5.0, ^6.0, or >= 7.1

The core builder and codegen work on TypeScript ^5.0, ^6.0, and >= 7.1. Two features need the TypeScript 7.1 native compiler:

- **Persisted-query extraction** — the `gazania extract` CLI and the `gazania/extract` API.
- **`.graphqls` schema files** — typing a schema in place through Gazania's content mapper.

Both load the native sync client API from `typescript/sync`. If your project stays on TypeScript 6.x, install `@typescript/native` >= 7.1 next to it instead: Gazania falls back to `@typescript/native/sync` and runs the native compiler alongside your TypeScript 6 toolchain.

## Generate schema types

Gazania needs TypeScript types generated from your GraphQL schema. Use the CLI:

```sh
npx gazania generate --schema https://api.example.com/graphql --output src/schema.ts
```

Or from a local schema file:

```sh
npx gazania generate --schema schema.graphql --output src/schema.ts
```

This writes a TypeScript file with all the type definitions from your schema. See [Workflows](/get-started/workflows) for more on schema generation and configuration.

::: warning Do not commit the generated schema file
Add the output file to `.gitignore`. The format of generated schema files is **not** a stability guarantee — it may change in any Gazania release without a major version bump. Regenerate as part of your build or CI pipeline.

```
# .gitignore
src/schema.ts
```
:::

## Basic setup

The generated schema file registers itself via module augmentation. After generating types, use the schema URL with `createGazania`:

```ts
import { createGazania } from 'gazania'

const gazania = createGazania('https://api.example.com/graphql')
```

The `gazania` object gives you typed builders for GraphQL operations:

- `gazania.query()`: queries
- `gazania.mutation()`: mutations
- `gazania.subscription()`: subscriptions
- `gazania.fragment()`: named fragments
- `gazania.partial()`: reusable selection partials
- `gazania.enum()`: typed enum values

### Passing schema types directly

If you prefer not to use named schema registration, you can pass the schema type directly:

```ts
import type { Schema } from './schema'
import { createGazania } from 'gazania'

const gazania = createGazania({} as Schema)
```

### Skipping generation entirely

On TypeScript 7.1+, schema types can also be produced on the fly from a `.graphqls` file, skipping the generate step. See [Schema Files](/guides/schema-files).
