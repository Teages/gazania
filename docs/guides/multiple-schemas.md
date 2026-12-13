# Multiple schemas

Gazania supports multiple GraphQL schemas in one project. With the `.graphqls` content mapper this needs no config file and no `tsconfig.json` changes beyond the one mapper entry.

## With `.graphqls` schema files (recommended)

Register the mapper once (see [Schema Files](/guides/schema-files)):

```json
{
  "contentMappers": [
    { "package": "gazania", "extensions": [".graphqls"] }
  ]
}
```

Then keep one schema per file:

```
src/
  shop.graphqls
  blog.graphqls
  gazania/
    shop.ts
    blog.ts
```

Import each `Schema` type and create one builder per schema:

```ts
// src/gazania/shop.ts
import type { Schema as ShopSchema } from '../shop.graphqls'
import { createGazania } from 'gazania'

export const shop = createGazania<ShopSchema<{ DateTime: string }>>()
```

```ts
// src/gazania/blog.ts
import type { Schema as BlogSchema } from '../blog.graphqls'
import { createGazania } from 'gazania'

export const blog = createGazania<BlogSchema<{ DateTime: number }>>()
```

Each instance is typed only for its own schema, so a field from the wrong schema is a compile error (the imports below assume a file in `src/queries/`):

```ts
import { blog } from '../gazania/blog'
import { shop } from '../gazania/shop'

const products = shop.query('GetProducts')
  .select($ => $.select([
    {
      products: $ => $.select(['id', 'title', 'price'])
    }
  ]))

const posts = blog.query('GetPosts')
  .select($ => $.select([
    {
      posts: $ => $.select(['id', 'title', 'publishedAt'])
    }
  ]))
```

Scalar overrides are per schema: `shop` sees `DateTime` as `string` and `blog` sees it as `number`, even though both schemas declare the same scalar name. Use `import type { Schema as ShopSchema }` (an alias) so two `Schema` imports can coexist in one file:

```ts
import type { Schema as BlogSchema } from './blog.graphqls'
import type { Schema as ShopSchema } from './shop.graphqls'
import { createGazania } from 'gazania'

const shop = createGazania<ShopSchema>()
const blog = createGazania<BlogSchema>()
```

### Validation in `gazania extract`

No `gazania.config.ts` is required. `gazania extract` loads your `tsconfig.json`, discovers every `.graphqls` schema in the program, and matches each operation to its schema by `schemaHash`:

```sh
npx gazania extract --output dist/manifest.json
```

Operations typed with a schema that is no longer in the program are reported as unmatched, with a hint to check the builder's `.graphqls` import.

To validate against one schema instead of all discovered ones, pass `--schema`:

```sh
npx gazania extract --schema ./blog.graphqls --no-emit
```

Use `--strict` to treat deprecated-field warnings as errors.

---

## With `gazania generate` (TypeScript 5/6)

On TypeScript 5.x or 6.x — or when you want pre-generated `.ts` schema files on disk — generate one file per schema with a `gazania.config.ts`:

```ts
// gazania.config.ts
import { defineConfig } from 'gazania/config'

export default defineConfig({
  schemas: [
    {
      schema: 'https://api-a.example.com/graphql',
      output: 'src/schema-a.ts',
    },
    {
      schema: 'https://api-b.example.com/graphql',
      output: 'src/schema-b.ts',
    },
  ],
})
```

Then run once:

```sh
npx gazania generate
```

### Using CLI flags

Run the generate command for each schema:

```sh
npx gazania generate --schema https://api-a.example.com/graphql --output src/schema-a.ts
npx gazania generate --schema https://api-b.example.com/graphql --output src/schema-b.ts
```

### Using multiple schemas

Each generated schema file registers itself by URL via module augmentation. Create a separate `createGazania` instance for each:

```ts
import { createGazania } from 'gazania'

const apiA = createGazania('https://api-a.example.com/graphql')
const apiB = createGazania('https://api-b.example.com/graphql')

// Each instance is typed for its own schema
const usersQuery = apiA.query('GetUsers')
  .select($ => $.select([
    {
      users: $ => $.select(['id', 'name']),
    }
  ]))

const productsQuery = apiB.query('GetProducts')
  .select($ => $.select([
    {
      products: $ => $.select(['id', 'title', 'price']),
    }
  ]))
```

### Passing schema types directly

Generated files also export a `Schema` type that accepts scalar overrides, so `createGazania<Schema>()` works the same way as with `.graphqls`:

```ts
import type { Schema as SchemaA } from './schema-a'
import type { Schema as SchemaB } from './schema-b'
import { createGazania } from 'gazania'

const apiA = createGazania<SchemaA<{ DateTime: string }>>()
const apiB = createGazania<SchemaB<{ DateTime: number }>>()
```

### Named schema registration

Each generated schema file from a URL source includes a module augmentation that registers the schema by its URL:

```ts
// Automatically included in schema-a.ts (generated)
declare module 'gazania' {
  interface Schemas {
    'https://api-a.example.com/graphql': SchemaA
  }
}

// Automatically included in schema-b.ts (generated)
declare module 'gazania' {
  interface Schemas {
    'https://api-b.example.com/graphql': SchemaB
  }
}
```

### Extraction with generated schemas

Run `gazania generate` before `gazania extract` so the generated types exist. Each generated file embeds a unique `schemaHash` in the `DefineSchema` type; Gazania matches each operation to the correct schema by that hash and validates it automatically. When passing `--schema`, use a single schema instead:

```sh
npx gazania extract --schema ./schemas/blog.graphql --no-emit
```

If operations cannot be matched to a configured schema (for example, after a schema change without regenerating types), the CLI prints a warning listing the unmatched operations. Re-run `gazania generate` to refresh schema hashes.

::: tip
Prefer `.graphqls` files whenever your compiler is TypeScript >= 7.1: the same multi-schema validation works without a config file, generated files, or a regeneration step.
:::
