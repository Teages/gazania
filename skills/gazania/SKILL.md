---
name: gazania
description: "Gazania — a TypeScript GraphQL query builder. Applies when: writing graphql queries/mutations/subscriptions with gazania."
applyTo: "**/*.ts,**/*.tsx,**/*.vue,**/*.svelte,**/*.graphqls,gazania.config.ts,gazania.config.js"
---

# Gazania Skill

Gazania lets you write GraphQL operations as TypeScript code with full type inference, autocompletion, and compile-time error checking.

## Quick start

### Installation

```sh
pnpm add gazania graphql
```

`schema.graphqls` files map to typed modules through TypeScript content mappers, which need TypeScript >= 7.1. On TypeScript 5.x/6.x, generate a `.ts` schema file instead (see the fallback below).

### Register the `.graphqls` content mapper (TypeScript >= 7.1)

```json
{
  "contentMappers": [
    { "package": "gazania", "extensions": [".graphqls"] }
  ]
}
```

The mapper runs as an external process, so build with `tsc --noEmit --runExternalCode`.

### Add the schema

Put your GraphQL SDL in `src/schema.graphqls`, or fetch it from a running endpoint:

```sh
npx gazania fetch https://api.example.com/graphql -o src/schema.graphqls
```

Commit `.graphqls` files — they are standard SDL, so type checking works offline and schema diffs stay reviewable.

### Create the typed builder

```ts
import type { Schema } from './schema.graphqls'
import { createGazania } from 'gazania'

const gazania = createGazania<Schema>()
```

No codegen step and no `gazania.config.ts` are needed. Custom scalars default to `unknown`; override them on the schema type instead of in config:

```ts
import type { Schema } from './schema.graphqls'
import { createGazania } from 'gazania'

const gazania = createGazania<Schema<{
  DateTime: string
  Money: { input: string | number, output: string }
}>>()
```

**TypeScript 5.x/6.x fallback** — generate a schema file, then type the builder with the generated `Schema` (or, when generated from a URL, with that URL):

```sh
npx gazania generate --schema https://api.example.com/graphql --output src/schema.ts
```

```ts
import type { Schema } from './schema'
import { createGazania } from 'gazania'

const gazania = createGazania<Schema>()
// or: createGazania('https://api.example.com/graphql')
```

### Examples

#### Basic query

```ts
import type { Schema } from './schema.graphqls'
import { createGazania } from 'gazania'

const gazania = createGazania<Schema>()

const GetHelloQuery = gazania.query('GetHello')
  .select($ => $.select(['hello']))
```

```graphql
query GetHello {
  hello
}
```

#### With variables and arguments

```ts
const FindAdminQuery = gazania.query('FindAdmin')
  .vars({ name: 'String!' })
  .select(($, vars) => $.select([
    {
      users: $ => $.args({
        name: vars.name,
        first: 1,
        role: gazania.enum('ADMIN')
      })
        .select(['id', 'name', 'email']),
    }
  ]))
```

```graphql
query FindAdmin($name: String!) {
  users(name: $name, first: 1, role: ADMIN) {
    id
    name
    email
  }
}
```

### Directives

```ts
const WithDirectiveQuery = gazania.query('WithDirective')
  .vars({ includeEmail: 'Boolean!' })
  .directives(vars => [
    [
      '@cache',
      { disable: vars.includeEmail }
    ],
  ])
  .select(($, vars) => $.select([
    {
      users: $ => $.args({ first: 1 })
        .select([
          'id',
          'name',
          {
            email: $ => $.directives([
              '@include',
              { if: vars.includeEmail }
            ]),
          }
        ]),
    }
  ]))
```

```graphql
query WithDirective($includeEmail: Boolean!) @cache(disable: $includeEmail) {
  users(first: 1) {
    id
    name
    email @include(if: $includeEmail)
  }
}
```

### Splitting / Reuse Query

```ts
const UserBasicInfo_UserFragment = gazania.partial('UserBasicInfo_User')
  .on('User')
  .select($ => $.select(['id', 'name', 'email']))

const UserBasicInfoQuery = gazania.query('UserBasicInfo')
  .select(($, vars) => $.select([
    {
      users: $ => $.args({ first: 1 })
        .select([
          ...UserBasicInfo_UserFragment(vars)
        ]),
    }
  ]))
```

```graphql
query UserBasicInfo {
  users(first: 1) {
    ...UserBasicInfo_User
  }
}

fragment UserBasicInfo_User on User {
  id
  name
  email
}
```

## References

Consult these files for detailed patterns before generating code:

- [Setup & configuration](references/setup.md) — install, `.graphqls` content mapper, `gazania fetch`, `Schema<Scalars>` custom scalars, multi-schema, TypeScript 5/6 codegen with `gazania.config.ts`
- [Building queries](references/building-queries.md) — selections, variables, arguments, aliases, directives, mutations, subscriptions
- [Fragments & partials](references/fragments-and-partials.md) — named fragments, reusable partials, fragment masking
- [Typed documents](references/typed-documents.md) — `ResultOf`, `VariablesOf`, `TypedDocumentNode`, client integration
- [Persisted queries](references/persisted-queries.md) — `gazania extract`, manifest generation, persisted query workflows

## Rules

Always follow these rules when writing Gazania code:

- In `.select([...])`, use this shape only: zero or more literal field strings, then at most one object as the final element
- Non-final elements in `.select([...])` must be literal selections (for example `'id'`, `'name'`, `'__typename'`)
- Put all nested field callbacks in the single final object when object-style selection is needed
- Initialize with `createGazania<Schema>()` from a `.graphqls` file (`import type { Schema } from './schema.graphqls'`); use `createGazania<Schema<{ ... }>>()` to map custom scalars
- Variable types use GraphQL type strings (e.g. `'Int!'`), not TypeScript types
- Add `!` for non-nullable fields (e.g. `'String!'`), otherwise the result type includes `null | undefined`
- Use `ResultOf` / `VariablesOf` to extract types (e.g. `type User = ResultOf<typeof userQuery>`) — never write them manually
- For fragment masking: type props with `FragmentOf<typeof partial>` and access data via `readFragment()`
- Builder from a generated schema (TypeScript 5/6): `createGazania<Schema>()` with `import type { Schema } from './schema'`, or `createGazania('https://api.example.com/graphql')` when the generated file is registered by URL
- Config file should be named `gazania.config.ts` (Node.js >= 22.6) or `gazania.config.js` — only needed for `gazania generate`, not for `.graphqls`
- **NEVER** use external variables or functions inside selection builders, the query **MUST BE** standalone and statically analyzable
- Commit `.graphqls` SDL files to git — they are standard GraphQL SDL and give offline type checking and reviewable schema diffs
- **NEVER** commit generated `.ts` schema files from `gazania generate` — add them to `.gitignore` and regenerate in CI/build. Their format is not a stability guarantee and may change in any Gazania release
