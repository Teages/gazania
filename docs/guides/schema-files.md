# Schema Files (`.graphqls`)

The `.graphqls` content mapper is the default way to load a schema in Gazania. Give your GraphQL SDL a `.graphqls` extension, import it as a type, and TypeScript produces the schema types from the file itself. There is no codegen step, no `gazania.config.ts`, and no generated TypeScript file to keep in sync.

This is powered by TypeScript's content mapper API, so it needs **TypeScript >= 7.1**. On TypeScript 5.x or 6.x, use [`gazania generate`](/get-started/workflows) instead.

## Setup

Register the mapper in your `tsconfig.json`:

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

This one entry covers every `.graphqls` file in the program. Adding another schema later does not require touching `tsconfig.json`.

The mapper runs an external process, so:

- Build from the command line with `--runExternalCode` (for example `tsc -p tsconfig.json --runExternalCode`).
- In VS Code, trust the workspace and allow content mappers when prompted, and make sure the workspace is using a TypeScript version >= 7.1.

## Add a schema

If you already maintain GraphQL SDL (for example in a shared schema package or a monorepo), drop it in as `src/schema.graphqls` and skip this section.

If your schema lives at a remote endpoint or as introspection JSON, pull it once with `gazania fetch`, which always writes standard SDL:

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

Any tool that produces standard GraphQL SDL (such as `rover graph introspect`) works identically. See the [CLI reference](/reference/cli#fetch) for `--method`, multi-value `-H`, and stdout output.

::: tip Commit `.graphqls` files to git
A `.graphqls` file is standard GraphQL SDL — committing it gives you offline type checking, deterministic CI builds, and reviewable schema diffs in PRs. Refresh it with a `schema:fetch` script whenever the upstream schema changes.
:::

## Create a shared typed builder

Import the `Schema` type from the `.graphqls` file and export one builder instance from a shared module (for example `src/gazania.ts`):

```ts
import type { Schema } from './schema.graphqls'
import { createGazania } from 'gazania'

export const gazania = createGazania<Schema>()
```

Then import `gazania` wherever you write operations:

```ts
import { gazania } from './gazania'

const GetUser = gazania.query('GetUser')
  .vars({ id: 'ID!' })
  .select(($, vars) => $.select([
    {
      user: $ => $.args({ id: vars.id }).select(['id', 'name', 'status']),
    }
  ]))
```

Everything else works as with a generated schema file: selections are checked against the SDL, results and variables are inferred from it, and enums are exported from the same module:

```ts
import type { Status } from './schema.graphqls'
```

Because the import is type-only, nothing loads the file at runtime — no bundler plugin or `.graphqls` loader is needed.

## Custom scalars

Custom scalars default to `unknown`. Override them in TypeScript by parameterizing `Schema` with a scalar map — no tsconfig option, no config file:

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

- Values are real TypeScript types, including imported ones such as `Decimal`, so autocomplete and type errors work in inputs and on result fields.
- A single type applies to both input and output positions. Use `{ input, output }` when variables/arguments and query results differ.
- Overrides are scoped to the `Schema` type they are attached to. Another `.graphqls` file can map the same scalar name differently (see [Multiple Schemas](/guides/multiple-schemas)).

::: warning Content mapper options are rejected
The mapper accepts no tsconfig `options`. Adding `options.scalars` (or any other key) produces a diagnostic telling you to use `Schema<{ ... }>` instead. Scalar mappings live in TypeScript, not in `tsconfig.json`.
:::

## Automatic discovery in `gazania extract`

`gazania extract` loads your `tsconfig.json`, so every `.graphqls` schema reachable through the program is discovered automatically — Gazania reports them as `schemaFiles` in the extraction result and validates each operation against the schema matching its `schemaHash`. You do not need `gazania.config.ts` or `--schema` for a `.graphqls` project:

```sh
npx gazania extract --output dist/manifest.json
```

Validation source priority is `--schema` > `gazania.config.ts` `schemas` > auto-discovered `.graphqls` files. See [Persisted Queries](/guides/persisted-queries).

## Diagnostics

The schema is parsed on every program update, so mistakes surface directly on the `.graphqls` file:

- GraphQL syntax errors report at their offset in the file.
- GraphQL operations and fragments are rejected — `.graphqls` files hold schema definitions only; write operations with the builder API.
- Duplicate types and other codegen errors become `gazania` diagnostics.

## Mixing with other content mappers

TypeScript dispatches content mappers by file extension and matches the longest registered extension, and it refuses to run two mappers registered for the same extension. `.graphqls` stays out of the way of mappers that claim `.graphql`, `.vue`, `.mdx`, and so on.

If you want a different extension, use any unique one:

```json
{ "contentMappers": [{ "package": "gazania", "extensions": [".schema.graphql"] }] }
```

## Limitations

- **TypeScript >= 7.1 only.** Older compilers ignore `contentMappers`, and `import type { Schema } from './schema.graphqls'` fails to resolve. Use [`gazania generate`](/get-started/workflows) there.
- **One schema per file.** The whole SDL must live in the imported file; splitting a schema across several `.graphqls` files is not supported. Use one `.graphqls` file per schema.
- **Compiler work over build caching.** The schema types are rebuilt by the compiler instead of being read from a generated file. That is usually a win, but on very large schemas pre-generated types may still be faster to check.

## `transformSchema`

The mapper is also published as a module for tests and tooling:

```ts
import { transformSchema } from 'gazania/content-mapper'

const { text, diagnostics, mappings } = transformSchema('type Query { hello: String }')
```

`transformSchema(content)` takes the SDL text as its only argument and returns the virtual TypeScript module (`text`), diagnostics for the original file, and the span mappings between them.
