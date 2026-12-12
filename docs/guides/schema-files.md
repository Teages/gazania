# Schema Files (`.graphqls`)

Instead of generating a TypeScript schema file, Gazania can type your GraphQL schema in place. Give the SDL a `.graphqls` extension, import it as a type, and TypeScript produces the schema types on the fly.

This is powered by TypeScript's content mapper API, so it needs **TypeScript >= 7.1**.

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

The mapper runs an external process, so:

- Build from the command line with `--runExternalCode` (for example `tsc -p tsconfig.json --runExternalCode`).
- In VS Code, trust the workspace and allow content mappers when prompted, and make sure the workspace is using a TypeScript version >= 7.1.

## Usage

Put the schema in `src/schema.graphqls`:

```graphql
type Query {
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
```

Then import the schema type from it:

```ts
import type { Schema } from './schema.graphqls'
import { createGazania } from 'gazania'

const gazania = createGazania({} as Schema)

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

Custom scalars default to `unknown`. Override them on the mapper entry, exactly like the codegen `scalars` option:

```json
{
  "contentMappers": [
    {
      "package": "gazania",
      "extensions": [".graphqls"],
      "options": {
        "scalars": {
          "DateTime": "string",
          "JSON": { "input": "unknown", "output": "unknown" }
        }
      }
    }
  ]
}
```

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

- **TypeScript >= 7.1 only.** Older compilers ignore `contentMappers`, and `import type { Schema } from './schema.graphqls'` fails to resolve. Keep using [`gazania generate`](/get-started/workflows) for those.
- **One schema per file.** The whole SDL must live in the imported file; splitting a schema across several `.graphqls` files is not supported.
- **Compiler work over build caching.** The schema types are rebuilt by the compiler instead of being read from a generated file. That is usually a win, but on very large schemas a generated file may still be faster to check.

The mapper is also published as a module for tests and tooling:

```ts
import { transformSchema } from 'gazania/content-mapper'

const { text, diagnostics } = transformSchema('type Query { hello: String }')
```
