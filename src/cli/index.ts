#!/usr/bin/env node
import type { SkippedExtractionCategory } from '../extract/manifest'
import { argv, exit, cwd as getCwd, stderr, stdout } from 'node:process'
import { parseArgs } from 'node:util'
import { runExtract } from './extract'
import { runFetch } from './fetch'
import { runGenerate } from './generate'

const HELP_MAIN = `\
Usage: gazania <command> [options]

CLI tool for Gazania GraphQL schemas and persisted queries

Commands:
  fetch       Fetch a GraphQL schema and output it as SDL (.graphqls)
  generate    Generate TypeScript type definitions from a GraphQL schema
  extract     Extract GraphQL operations and produce a persisted query manifest

Options:
  -h, --help     Show help
  -v, --version  Show version
`

const HELP_FETCH = `\
Usage: gazania fetch <source> [options]

Fetch a GraphQL schema and output it as SDL (.graphqls)

Arguments:
  <source>               GraphQL endpoint URL, introspection JSON file, or local schema file

Options:
  -o, --output <path>    Output file path (default: stdout). Use '-' for explicit stdout.
  -H, --header <header>  HTTP header in "Name: Value" format (repeatable, URL sources only)
  --method <method>      HTTP method: POST or GET (default: POST, URL sources only)
  --silent               Suppress progress output
  -h, --help             Show help
`

const HELP_GENERATE = `\
Usage: gazania generate [options]

Generate TypeScript type definitions from a GraphQL schema

Options:
  -s, --schema <source>  Schema source: URL or file path (overrides config)
  -o, --output <path>    Output file path (overrides config)
  -c, --config <path>    Path to config file
  --silent               Suppress output
  -h, --help             Show help
`

const HELP_EXTRACT = `\
Usage: gazania extract [options]

Extract GraphQL operations and produce a persisted query manifest

Options:
  -d, --dir <path>       Directory to scan (required, or set extract.dir in config)
  -o, --output <path>    Output manifest file path (default: stdout). Use '-' for explicit stdout.
  -c, --config <path>    Path to config file
  --include <glob>       File glob pattern to include (default: **/*.{ts,tsx,js,jsx} + tsconfig contentMappers)
  --algorithm <alg>      Hash algorithm (default: sha256)
  --tsconfig <path>      Path to tsconfig.json (default: tsconfig.json)
  --silent               Suppress output
  --ignore-unresolved    Ignore unresolved reference errors
  --ignore-analysis      Ignore static analysis failures
  --ignore-circular      Ignore circular fragment reference errors
  --ignore-all           Ignore all extraction errors
  --no-emit              Suppress manifest output (useful for validation)
  -s, --schema <path>    Schema file path, URL, or SDL string for query validation
  --strict               Treat validation warnings (deprecated fields) as errors
  -h, --help             Show help
`

const [, , command, ...rest] = argv

if (!command || command === '-h' || command === '--help') {
  stdout.write(HELP_MAIN)
  exit(0)
}

if (command === '-v' || command === '--version') {
  stdout.write(`${__CLI_VERSION__}\n`)
  exit(0)
}

if (command === 'fetch') {
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      output: { type: 'string', short: 'o' },
      header: { type: 'string', short: 'H', multiple: true },
      method: { type: 'string' },
      silent: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
    strict: true,
  })

  if (values.help) {
    stdout.write(HELP_FETCH)
    exit(0)
  }

  if (positionals.length !== 1) {
    stderr.write(
      positionals.length === 0
        ? `Missing schema source.\n\n${HELP_FETCH}`
        : `Unexpected extra argument(s): ${positionals.slice(1).join(', ')}\n\n${HELP_FETCH}`,
    )
    exit(1)
  }
  const [source] = positionals

  try {
    await runFetch({
      source,
      output: values.output ?? null,
      headers: values.header,
      method: values.method,
      silent: values.silent ?? false,
    })
  }
  catch (err) {
    stderr.write(`${err instanceof Error
      ? err.message
      : String(err)}\n`)
    exit(1)
  }
}
else if (command === 'generate') {
  const { values } = parseArgs({
    args: rest,
    options: {
      schema: { type: 'string', short: 's' },
      output: { type: 'string', short: 'o' },
      config: { type: 'string', short: 'c' },
      silent: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
    strict: true,
  })

  if (values.help) {
    stdout.write(HELP_GENERATE)
    exit(0)
  }

  try {
    await runGenerate({
      schema: values.schema,
      output: values.output,
      config: values.config,
      silent: values.silent ?? false,
    })
  }
  catch (err) {
    stderr.write(`${err instanceof Error
      ? err.message
      : String(err)}\n`)
    exit(1)
  }
}
else if (command === 'extract') {
  const { values } = parseArgs({
    args: rest,
    options: {
      'dir': { type: 'string', short: 'd' },
      'output': { type: 'string', short: 'o' },
      'config': { type: 'string', short: 'c' },
      'include': { type: 'string' },
      'algorithm': { type: 'string' },
      'tsconfig': { type: 'string' },
      'silent': { type: 'boolean' },
      'ignore-unresolved': { type: 'boolean' },
      'ignore-analysis': { type: 'boolean' },
      'ignore-circular': { type: 'boolean' },
      'ignore-all': { type: 'boolean' },
      'no-emit': { type: 'boolean' },
      'schema': { type: 'string', short: 's' },
      'strict': { type: 'boolean' },
      'help': { type: 'boolean', short: 'h' },
    },
    strict: true,
  })

  if (values.help) {
    stdout.write(HELP_EXTRACT)
    exit(0)
  }

  try {
    const ignoreCategories: SkippedExtractionCategory[] = []
    if (values['ignore-unresolved'] || values['ignore-all']) {
      ignoreCategories.push('unresolved')
    }
    if (values['ignore-analysis'] || values['ignore-all']) {
      ignoreCategories.push('analysis')
    }
    if (values['ignore-circular'] || values['ignore-all']) {
      ignoreCategories.push('circular')
    }

    await runExtract({
      dir: values.dir,
      output: values.output ?? undefined,
      noEmit: values['no-emit'] || undefined,
      include: values.include,
      algorithm: values.algorithm,
      silent: values.silent ?? false,
      cwd: getCwd(),
      tsconfig: values.tsconfig,
      config: values.config,
      ignoreCategories: ignoreCategories.length > 0
        ? ignoreCategories
        : undefined,
      schema: values.schema,
      strict: values.strict || undefined,
    })
  }
  catch (err) {
    stderr.write(`${err instanceof Error
      ? err.message
      : String(err)}\n`)
    exit(1)
  }
}
else {
  stderr.write(`Unknown command: ${command}\n\n${HELP_MAIN}`)
  exit(1)
}
