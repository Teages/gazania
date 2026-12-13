# Gazania CLI

The CLI fetches GraphQL schemas as SDL, generates TypeScript schema types, and extracts queries into a persisted-query manifest.

## Installation

The CLI is included with the `gazania` package:

```sh
npm install gazania
```

## Usage

```
gazania <command> [options]
```

## Commands

### `fetch`

Fetch a GraphQL schema and output it as SDL, ready to be used as a `.graphqls` file.

```
gazania fetch <source> [options]
```

The source can be a GraphQL endpoint URL, an introspection JSON file, or a local schema file. Output is standard SDL, with a trailing newline, so the result can be committed and imported by the `.graphqls` content mapper.

#### Options

| Option | Alias | Type | Description |
|---|---|---|---|
| `--output <path>` | `-o` | `string` | Output file path (default: stdout). Use `-` for explicit stdout |
| `--header <header>` | `-H` | `string` (repeatable) | HTTP header in `Name: Value` format (URL sources only) |
| `--method <method>` | | `'GET' \| 'POST'` | HTTP method (default: `POST`, URL sources only) |
| `--silent` | | `boolean` | Suppress progress output |
| `--help` | `-h` | | Show help |

#### Examples

**Fetch SDL from an endpoint:**

```sh
npx gazania fetch https://api.example.com/graphql -o src/schema.graphqls
```

**With authentication headers:**

```sh
npx gazania fetch https://api.example.com/graphql \
  -H "Authorization: Bearer $API_TOKEN" \
  -H "X-Environment: staging" \
  -o src/schema.graphqls
```

**Using GET:**

```sh
npx gazania fetch https://api.example.com/graphql --method GET -o src/schema.graphqls
```

**Convert an introspection JSON file:**

```sh
npx gazania fetch introspection.json -o src/schema.graphqls
```

**Print to stdout:**

```sh
npx gazania fetch https://api.example.com/graphql | head -20
```

::: info
`--header` and `--method` only apply to `http://` / `https://` sources; passing them with a local file is an error.
:::

### `generate`

Generate TypeScript type definitions from a GraphQL schema.

```
gazania generate [options]
```

::: tip When to use `generate`
On TypeScript >= 7.1 the `.graphqls` content mapper is the default schema loading mode and needs no codegen step or config file. Use `generate` when your project runs TypeScript 5.x/6.x, or when you deliberately want pre-generated `.ts` schema types on disk (for example to cache a very large schema). See [Schema Files](/guides/schema-files) and [Workflows](/get-started/workflows).
:::

#### Options

| Option | Alias | Type | Description |
|---|---|---|---|
| `--schema <source>` | `-s` | `string` | Schema source: URL or file path (overrides config) |
| `--output <path>` | `-o` | `string` | Output file path (overrides config) |
| `--config <path>` | `-c` | `string` | Path to config file |
| `--silent` | | `boolean` | Suppress output |
| `--help` | `-h` | | Show help |

#### Examples

**From a GraphQL URL:**

```sh
npx gazania generate --schema https://api.example.com/graphql --output src/schema.ts
```

**From a local GraphQL file:**

```sh
npx gazania generate --schema schema.graphql --output src/schema.ts
```

**From an introspection JSON file:**

```sh
npx gazania generate --schema introspection.json --output src/schema.ts
```

**Using a config file:**

```sh
npx gazania generate
```

**Using a specific config file:**

```sh
npx gazania generate --config gazania.config.a.ts
```

**Override config values:**

```sh
npx gazania generate --schema https://other-api.com/graphql
npx gazania generate --output src/other-schema.ts
```

### Global Options

| Option | Alias | Description |
|---|---|---|
| `--help` | `-h` | Show help |
| `--version` | `-v` | Show version |

---

### `extract`

Extract all Gazania GraphQL operations and produce a persisted query manifest.

```
gazania extract [options]
```

The command scans your source files, finds all Gazania builder chains that produce a `DocumentNode` using type-aware detection, evaluates them at analysis time, and outputs a JSON manifest with each operation's body and SHA-256 hash.

Extraction runs on the TypeScript 7.1+ native compiler. Install `typescript` >= 7.1, or keep TypeScript 6.x and add `@typescript/native` >= 7.1 — Gazania loads `typescript/sync` first and falls back to `@typescript/native/sync`. Framework files (`.vue`, `.astro`, `.mdx`, …) are extracted through TypeScript content mappers registered under `contentMappers` in `tsconfig.json`, for example `vize` for `.vue`; extensions claimed by a mapper are added to the default include pattern automatically.

Gazania uses type-aware detection to identify builder identifiers by type, supporting re-exported, aliased, and factory-created builders. The TypeScript config defaults to `tsconfig.json` in the config file's directory (or current directory).

Every `.graphqls` schema reachable through the program is discovered automatically and used for multi-schema validation by `schemaHash` — no `gazania.config.ts` and no `--schema` required. `--strict` needs at least one of `--schema`, config `schemas`, or an auto-discovered `.graphqls` schema.

#### Options

| Option | Alias | Type | Default | Description |
|---|---|---|---|---|
| `--dir <path>` | `-d` | `string` | `src` | Directory to scan |
| `--output <path>` | `-o` | `string` | stdout | Output file path. Use `-` for explicit stdout |
| `--include <glob>` | | `string` | `**/*.{ts,tsx,js,jsx}` + `contentMappers` extensions | File pattern to include |
| `--algorithm <alg>` | | `string` | `sha256` | Hash algorithm |
| `--config <path>` | `-c` | `string` | | Path to config file |
| `--tsconfig <path>` | | `string` | `tsconfig.json` | Path to TypeScript config file (default: tsconfig.json) |
| `--silent` | | `boolean` | `false` | Suppress progress output (errors still shown) |
| `--ignore-unresolved` | | `boolean` | `false` | Skip unresolved reference errors |
| `--ignore-analysis` | | `boolean` | `false` | Skip analysis failure errors |
| `--ignore-circular` | | `boolean` | `false` | Skip circular reference errors |
| `--ignore-all` | | `boolean` | `false` | Skip all extraction errors |
| `--no-emit` | | `boolean` | `false` | Suppress manifest output (useful for validation) |
| `--schema <path>` | `-s` | `string` | | Schema for query validation (file path, URL, or SDL string) |
| `--strict` | | `boolean` | `false` | Treat validation warnings (deprecated fields) as errors |
| `--help` | `-h` | | | Show help |

#### Examples

**Basic usage (stdout):**

```sh
npx gazania extract
```

**Write to a file:**

```sh
npx gazania extract --output dist/persisted-queries.json
```

**Scan a custom directory:**

```sh
npx gazania extract --dir app
```

**Explicit stdout:**

```sh
npx gazania extract --output -
```

**Use SHA-512 hashes:**

```sh
npx gazania extract --algorithm sha512
```

**Ignore unresolved references:**

```sh
npx gazania extract --ignore-unresolved
```

**Ignore all extraction errors:**

```sh
npx gazania extract --ignore-all
```

**Validation only (no output):**

```sh
npx gazania extract --no-emit
```

**Validate queries against a schema:**

```sh
npx gazania extract --schema schema.graphql --no-emit
```

**Strict validation (deprecated fields cause errors):**

```sh
npx gazania extract --schema schema.graphql --strict --no-emit
```

#### Manifest format

```json
{
  "operations": {
    "FetchAnime": {
      "body": "query FetchAnime($id: Int = 127549) { ... }",
      "hash": "sha256:a1b2c3d4...",
      "schemaHash": "sha256:7e7fb6abcc9a9c11e539e685ca95af09cca0b764a4e50c9a0ecedc020115dd56",
      "locs": [
        {
          "file": "src/queries/FetchAnime.ts",
          "start": { "line": 10, "column": 1, "offset": 245 },
          "end": { "line": 15, "column": 2, "offset": 412 }
        }
      ]
    }
  },
  "fragments": {
    "UserFields": {
      "body": "fragment UserFields on User { id name email }",
      "hash": "sha256:e5f6a7b8...",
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

File paths in `locs` are relative to the current working directory. When the same operation or fragment is defined in multiple places with an identical body, all locations are collected in `locs`. See [Persisted Queries](/guides/persisted-queries) for a full guide on using this manifest with your GraphQL server.

## Schema sources

The `--schema` option accepts:

| Source Type | Example |
|---|---|
| HTTP/HTTPS URL | `https://api.example.com/graphql` |
| Local `.graphqls` file | `schema.graphqls` or `./src/schema.graphqls` |
| Local `.graphql` / `.gql` file | `schema.graphql` or `./path/to/schema.gql` |
| Local `.json` file | `introspection.json` |

For more advanced schema sources (custom headers, inline SDL, getter functions), use a [config file](/reference/config-format).

## Config file discovery

When no `--config` is specified, the CLI looks for config files in the current directory:

1. `gazania.config.ts`
2. `gazania.config.js`

::: info TypeScript config
TypeScript config files (`.ts`) need Node.js 22.6+ with native TypeScript support. On older versions, use `gazania.config.js`, or pass `--experimental-strip-types` on Node.js 22.6--23.5.
:::

## Priority

When both config file values and CLI flags are provided:

1. CLI flags override config file values for `--schema`, `--output`, and `extract` options
2. If both `--schema` and `--output` are provided via CLI, no config file is loaded for `generate`
3. If only one is provided via CLI, a config file is still required for the missing value
4. For `generate`, `--schema` and `--output` flags cannot override a config file that defines **multiple** schemas in `schemas`. Run `gazania generate` without overrides, or pass both flags for each schema individually
5. For `extract`, when no `--schema` flag is given, operations are validated against schemas defined in the config file (matched by `schemaHash`). When neither `--schema` nor config `schemas` are provided, Gazania validates against the `.graphqls` schemas it auto-discovers in the TypeScript program through the `.graphqls` content mapper — still matched by `schemaHash`, with no config file needed
