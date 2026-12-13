# Persisted Queries

Persisted queries (also known as trusted documents or query allowlists) are a security and performance technique where GraphQL operations are pre-registered with the server. Instead of sending the full query string, clients send a short hash identifier. The server looks up the operation from its allowlist.

Gazania includes a CLI command to extract all your query definitions and export them as a manifest file that can be uploaded to your server's allowlist.

## The `gazania extract` command

The `extract` command scans your source files, finds all Gazania builder calls using type-aware detection, evaluates them at analysis time, and writes a JSON manifest containing each operation's body and hash.

```sh
npx gazania extract
```

Gazania defaults to `tsconfig.json` in the config file's directory (or current directory) for type-aware detection to identify builder identifiers by type (including re-exported, aliased, and factory-created builders).

By default this scans `src/` and outputs the manifest to stdout. Use `--output <path>` to write to a file.

Extraction runs on the TypeScript 7.1+ native compiler. Install `typescript` >= 7.1, or keep TypeScript 6.x and add `@typescript/native` >= 7.1 — Gazania loads `typescript/sync` first and falls back to `@typescript/native/sync`.

## Manifest format

```json
{
  "operations": {
    "FetchAnime": {
      "body": "query FetchAnime($id: Int = 127549) {\n  Media(id: $id, type: ANIME) {\n    id\n    title {\n      romaji\n      english\n      native\n    }\n  }\n}",
      "hash": "sha256:a1b2c3d4...",
      "schemaHash": "sha256:7e7fb6abcc9a9c11e539e685ca95af09cca0b764a4e50c9a0ecedc020115dd56",
      "locs": [
        {
          "file": "src/queries/FetchAnime.ts",
          "start": { "line": 10, "column": 1, "offset": 245 },
          "end": { "line": 15, "column": 2, "offset": 412 }
        }
      ]
    },
    "CreateUser": {
      "body": "mutation CreateUser($input: CreateUserInput!) { ... }",
      "hash": "sha256:e5f6a7b8...",
      "schemaHash": "sha256:7e7fb6abcc9a9c11e539e685ca95af09cca0b764a4e50c9a0ecedc020115dd56",
      "locs": [
        {
          "file": "src/queries/CreateUser.ts",
          "start": { "line": 20, "column": 1, "offset": 600 },
          "end": { "line": 25, "column": 2, "offset": 820 }
        }
      ]
    }
  },
  "fragments": {
    "UserFields": {
      "body": "fragment UserFields on User {\n  id\n  name\n  email\n}",
      "hash": "sha256:c9d0e1f2...",
      "schemaHash": "sha256:7e7fb6abcc9a9c11e539e685ca95af09cca0b764a4e50c9a0ecedc020115dd56",
      "locs": [
        {
          "file": "src/fragments/UserFields.ts",
          "fragmentMode": "fragment",
          "start": { "line": 3, "column": 14, "offset": 88 },
          "end": { "line": 3, "column": 52, "offset": 126 }
        }
      ]
    }
  }
}
```

Each entry includes:

| Field | Description |
|---|---|
| `body` | Printed GraphQL operation or fragment |
| `hash` | Body hash in `algorithm:hex` format |
| `locs` | Array of source locations where this document was defined |
| `schemaHash` | Schema identity hash from the builder's schema type (present when the builder is typed with a `.graphqls` schema or a generated `Schema`) |

Each item in `locs` includes a `file` path (relative to the project root when using the CLI), plus `start` and `end` positions. Each position contains `line` (1-based), `column` (1-based), and `offset` (0-based character offset from file start). Fragment entries also include `fragmentMode`: `'fragment'`, `'partial'`, or `'section'`.

When the same operation or fragment name appears in multiple files with an identical body and `schemaHash`, all definitions are collected in `locs`. If the bodies differ, extraction fails with an error.

Operations (queries, mutations, subscriptions) go into `operations`. Named fragments, partials, and sections go into `fragments`.

## Partials and sections

The extractor understands `gazania.partial()` and `gazania.section()` builders and includes their generated fragments in the manifest.

**Same-file** partials and sections are resolved automatically.

**Cross-file** partials and sections — where a partial defined in one file is imported and spread into a query in another file — are resolved via TypeScript module resolution. Files are processed in dependency order so that evaluated partials and sections are available when the importer files are evaluated.

### tsconfig

Gazania defaults to `tsconfig.json` in the config file's directory (or current directory). Your tsconfig must include all source files that contain partials, sections, or operations you want to extract. A minimal example:

```json
{
  "compilerOptions": {
    "moduleResolution": "bundler"
  },
  "include": ["src"]
}
```

If your project already has a `tsconfig.json`, you can point directly to it.

## Options

```
gazania extract [options]

Options:
  -d, --dir <path>       Directory to scan (default: src)
  -o, --output <path>    Output manifest file path, use - for stdout (default: stdout)
  --include <glob>       File glob pattern to include (default: **/*.{ts,tsx,js,jsx} + tsconfig contentMappers)
  --algorithm <alg>      Hash algorithm (default: sha256)
  --tsconfig <path>      Path to tsconfig.json (default: tsconfig.json)
  -c, --config <path>    Path to config file
  --silent               Suppress progress output (errors still shown)
  --ignore-unresolved    Skip unresolved reference errors
  --ignore-analysis      Skip analysis failure errors
  --ignore-circular      Skip circular reference errors
  --ignore-all           Skip all extraction errors
  --no-emit              Suppress manifest output (useful for validation)
  -s, --schema <path>    Schema for query validation (file path, URL, or SDL string)
  --strict               Treat validation warnings (deprecated fields) as errors
  -h, --help             Show help
```

### Examples

**Basic usage (outputs to stdout):**

```sh
npx gazania extract
```

**Write to a file:**

```sh
npx gazania extract --output dist/persisted-queries.json
```

**Scan the selected directory:**

```sh
npx gazania extract --dir app
```

**Use SHA-512 hashes:**

```sh
npx gazania extract --algorithm sha512
```

**Ignore all extraction errors:**

```sh
npx gazania extract --ignore-all
```

**Validation only (no output):**

```sh
npx gazania extract --no-emit
```

## Schema validation and discovery

`gazania extract` validates operations against a schema when it can find one. The sources are tried in this priority order:

1. `--schema` — validates every operation against that single schema.
2. `gazania.config.ts` `schemas` — validates each operation against the entry whose schema hash matches.
3. **Auto-discovered `.graphqls` schemas** — every `.graphqls` file loaded into the TypeScript program through Gazania's content mapper is discovered automatically and validated by `schemaHash`.

With the `.graphqls` content mapper you need neither `gazania.config.ts` nor `--schema`:

```ts
// src/gazania.ts
import type { Schema } from './schema.graphqls'
import { createGazania } from 'gazania'

export const gazania = createGazania<Schema>()
```

```sh
npx gazania extract --output dist/manifest.json
```

Because the schema is part of the program, extraction picks up schema changes on every run. If an operation's `schemaHash` matches none of the discovered schemas, the CLI warns about the unmatched operations and points at the builder's schema import.

## Typical workflow

### 1. Add extract to your build

Run `gazania extract` as part of your CI or build pipeline, after TypeScript compilation. With `.graphqls` schemas no `generate` script is needed — the manifest is built from the same source tree TypeScript already checks:

```json
{
  "scripts": {
    "typecheck": "tsc --noEmit --runExternalCode",
    "build": "tsc --noEmit --runExternalCode && gazania extract --output dist/manifest.json"
  }
}
```

On TypeScript 5.x/6.x (or when using pre-generated schema types), add `"generate": "gazania generate"` and run it before `gazania extract`.

### 2. Upload the manifest to your server

How you register the manifest depends on your GraphQL server. Most frameworks have a concept of a "trusted document store" or "persisted query allowlist". Provide the manifest as-is or transform it to your server's expected format.

For example, with Apollo Server's automatic persisted queries (APQ) or Envelop's `usePersistedOperations` plugin, you load the operations as a map of `{ hash: body }`.

### 3. Configure your client to send hashes

Instead of sending the full query string, your GraphQL client sends the hash. The exact configuration depends on your client library.

::: tip Choco, URQL, Apollo Client
Each client has a different mechanism for persisted queries. Consult your client's documentation for how to enable hash-based operation sending.
:::

## Behavior notes

- **Type-aware detection**: The extractor uses type-aware detection to identify Gazania builders by their type (via the `~isGazania` marker). This means re-exported, aliased, and factory-created builders (`import { g } from './utils'`, `const g = createGazania()`) are all detected correctly.
- **Static analysis only**: The extractor evaluates builders with static analysis. When a Gazania call cannot be statically evaluated (e.g., unresolved references, runtime-dependent values, circular partials), extraction fails by default. Use `--ignore-*` flags to suppress specific failure categories and allow extraction to continue.
- **Framework files via content mappers**: Non-JS/TS sources are extracted through TypeScript's `contentMappers`. Register a mapper in your `tsconfig.json` and Gazania scans mapper-produced modules at their original paths — for example `vize` for `.vue`, `@astrojs/ts-content-mapper` for `.astro`, and `mdx-content-mapper` for `.mdx`. Files with mapper extensions are included automatically, and manifest locations point back into the original file. This needs TypeScript >= 7.1, or TypeScript 6 with `@typescript/native` >= 7.1.
- **Anonymous operations**: Unnamed operations receive an auto-generated key based on the first 8 hex characters of their hash (e.g. `Anonymous_a1b2c3d4`).
- **Duplicate names**: If the same operation or fragment name is defined in multiple places with different bodies, extraction fails with an error. If the bodies (and `schemaHash`, when present) are identical, all source locations are merged into `locs`.
