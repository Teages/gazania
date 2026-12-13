# Introduction

Gazania is a TypeScript library for writing GraphQL queries with type safety. Your editor knows your schema, so you get autocompletion and type checking on queries, mutations, and selections.

## Why Gazania?

GraphQL queries in TypeScript projects are usually untyped strings. If you rename a field or misspell an argument, you only find out at runtime. Gazania lets you write queries as TypeScript code, so the compiler catches those mistakes.

What you get:

- Query results and variables are typed based on your schema and selections
- If a selection doesn't match the schema, TypeScript tells you
- Autocompletion for field names, arguments, and types in your editor

## How it works

Two steps — with zero code generation on TypeScript 7.1+:

1. Register Gazania's `.graphqls` content mapper in `tsconfig.json` and point it at your schema file (or pull one from an endpoint with `npx gazania fetch`).

2. Import `Schema` directly from `./schema.graphqls` and pass it to `createGazania<Schema>()`. The returned builder gives you typed methods for building operations.

```ts
import type { ResultOf, VariablesOf } from 'gazania'
import type { Schema } from './schema.graphqls'
import { createGazania } from 'gazania'

// Create a typed builder directly from your .graphqls schema
const gazania = createGazania<Schema>()

// Build a query with full type inference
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

// Types are automatically inferred
type Result = ResultOf<typeof userQuery>
// { user: { id: number, name: string, email: string } }

type Variables = VariablesOf<typeof userQuery>
// { id: number }
```

Using TypeScript 5.x or 6.x? Gazania also ships a CLI code generator (`gazania generate`) with identical type safety. See [Workflows](/get-started/workflows).

## Measured production trade-offs

Gazania targets clients that need a GraphQL `DocumentNode`. It ships a compact builder expression and constructs the AST without a GraphQL parser. The comparison suite verifies that Gazania and `graphql-tag` produce the same printed document before measuring them.

On a cold cache — the cost paid once for each distinct static operation during page or module startup — Gazania constructs the tested documents about 5–8x faster than `graphql-tag` parses them. A startup model with 100 definitions still measured Gazania about 2x faster when 75% of the `graphql-tag` definitions were duplicates and hit its cache. These are startup construction results, not per-request latency; both libraries normally reuse the resulting document after initialization.

Gazania removes code generation from the development loop. On TypeScript 7.1+, `.graphqls` schema files are typed in place by the compiler, and editing either the schema or a query updates its inferred result and variable types in the same TypeScript pass — without a generator or watch process. On TypeScript 5/6, only schema types are generated separately when the schema changes.

Bundle size has a real fixed-versus-variable trade-off. The table below repeats the same mid-size query shape with unique operation names and reports total browser bundles (esbuild, ESM, minified, min / gzip):

| DocumentNode path | 1 operation | 10 operations | 50 operations |
| --- | ---: | ---: | ---: |
| Gazania compact builder → AST | 9,419 B / 3,144 B | 11,337 B / 3,193 B | 19,897 B / 3,365 B |
| `graphql-tag` source + runtime parser | 36,585 B / 9,631 B | 38,350 B / 9,676 B | 46,230 B / 9,834 B |
| client-preset default document map | 1,611 B / 445 B | 15,492 B / 674 B | 77,294 B / 1,547 B |
| client-preset optimized direct AST | 1,173 B / 293 B | 11,434 B / 432 B | 57,074 B / 949 B |

For one or a few operations, a directly imported precompiled AST is the smaller bundle. As the operation count grows, Gazania's fixed runtime is amortized and its raw JavaScript becomes smaller because it does not embed the full AST for every operation; precompiled ASTs remain highly gzip-compressible, so their transferred gzip size can still be lower. The `graphql-tag` runtime path pays both for source strings and for shipping a parser.

Tree-shaking or the client-preset optimizer removes unused documents, but every document used by a route still carries its AST. String-only document modes are a different trade-off and are excluded here because they do not provide a client-side `DocumentNode`.

Run the comparisons with `BENCH_COMPARE=1 pnpm vitest bench --run bench/compare/runtime-compare.bench.ts` (cold construction and cache model) and `node bench/compare/size-compare.mjs` (bundle scaling).

## Next steps

- [Installation](/get-started/installation): Set up Gazania in your project
- [Writing queries](/get-started/writing-queries): Learn the query builder API
- [Workflows](/get-started/workflows): `.graphqls` schema files, fetching SDL, and TS 5/6 codegen
