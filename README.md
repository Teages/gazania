# Gazania

Gazania lets you write GraphQL operations as TypeScript code with full type inference, autocompletion, and compile-time error checking.

[![npm version][npm-version-src]][npm-version-href]
[![npm downloads][npm-downloads-src]][npm-downloads-href]

## Quick Start

Install:

```sh
pnpm add gazania
```

Enable Gazania's `.graphqls` content mapper in `tsconfig.json` (TypeScript >= 7.1):

```json
{
  "contentMappers": [
    { "package": "gazania", "extensions": [".graphqls"] }
  ]
}
```

If your schema lives at a remote GraphQL endpoint, fetch it once as SDL:

```sh
npx gazania fetch https://api.example.com/graphql -o src/schema.graphqls
```

Import the schema type directly from the `.graphqls` file and build typed queries — no codegen step or config file required:

```ts
import type { ResultOf } from 'gazania'
import type { Schema } from './schema.graphqls'
import { createGazania } from 'gazania'

const gazania = createGazania<Schema>()

const userQuery = gazania.query('GetUser')
  .vars({ id: 'Int!' })
  .select(($, vars) => $.select([
    {
      user: $ => $.args({ id: vars.id }).select([
        'id',
        'name',
        'email',
      ]),
    }
  ]))

type Result = ResultOf<typeof userQuery>
// { user: { id: number, name: string, email: string } }
```

On TypeScript 5.x or 6.x, use `npx gazania generate --schema https://api.example.com/graphql --output src/schema.ts` instead. See [Workflows](https://gazania.teages.dev/get-started/workflows).

📖 **Full documentation**: [gazania.teages.dev](https://gazania.teages.dev/)

## License

Published under [MIT License](./LICENSE).

<!-- Badges -->

[npm-version-src]: https://img.shields.io/npm/v/gazania?style=flat&color=blue
[npm-version-href]: https://npmjs.com/package/gazania
[npm-downloads-src]: https://img.shields.io/npm/dm/gazania?style=flat&color=blue
[npm-downloads-href]: https://npmjs.com/package/gazania
