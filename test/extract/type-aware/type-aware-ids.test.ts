import { resolve } from 'node:path'
import { cwd } from 'node:process'
import { afterAll, describe, expect, it } from 'vitest'
import { nodeFileSystem } from '../../../src/cli/extract-node'
import { collectBuilderNamesForFile } from '../../../src/extract/analyze/type-aware-ids'
import { loadCompiler } from '../../../src/extract/compiler'
import { createTestingSystem } from '../../utils/vfs'

const driver = await loadCompiler()
const projectRoot = resolve(cwd())

afterAll(() => {
  driver.disposeServer()
})

function collectFromCode(dir: string, code: string) {
  const files: Record<string, string> = {
    [`${dir}/test.ts`]: code,
    [`${dir}/tsconfig.json`]: JSON.stringify({
      compilerOptions: {
        target: 'esnext',
        module: 'esnext',
        moduleResolution: 'bundler',
        paths: {
          gazania: [`${projectRoot}/src/index.ts`],
        },
      },
      files: ['test.ts'],
    }),
  }
  const system = createTestingSystem(files)
  const parsed = driver.parseTSConfig(`${dir}/tsconfig.json`, system)
  const program = driver.createTypeCheckerProgram(parsed, system)
  try {
    return collectBuilderNamesForFile(program, `${dir}/test.ts`)
  }
  finally {
    program.dispose()
  }
}

describe('collectBuilderNamesByType', () => {
  it('detects direct gazania import', () => {
    const result = collectFromCode('/vfs/type-aware', `import { gazania } from 'gazania'\n`)
    expect(result.builderNames).toEqual(['gazania'])
    expect(result.namespace).toBeUndefined()
  })

  it('detects aliased import', () => {
    const result = collectFromCode('/vfs/type-aware', `import { gazania as g } from 'gazania'\n`)
    expect(result.builderNames).toEqual(['g'])
  })

  it('detects variable from createGazania()', () => {
    const result = collectFromCode('/vfs/type-aware', `import { createGazania } from 'gazania'\nconst g = createGazania()\n`)
    expect(result.builderNames).toContain('g')
  })

  it('detects builder initializer even when variable has an explicit type annotation', () => {
    const result = collectFromCode(
      '/vfs/type-aware',
      `import { gazania } from 'gazania'\nconst client: { query: typeof gazania.query } = gazania\n`,
    )
    expect(result.builderNames).toContain('client')
  })

  it('detects namespace import', () => {
    const result = collectFromCode('/vfs/type-aware', `import * as ns from 'gazania'\n`)
    expect(result.namespace).toBe('ns')
    expect(result.builderNames).toEqual([])
  })

  it('ignores non-gazania variables', () => {
    const result = collectFromCode('/vfs/type-aware', `const notGazania = { query: () => {} }\n`)
    expect(result.builderNames).toEqual([])
    expect(result.namespace).toBeUndefined()
  })

  it('ignores non-gazania imports', () => {
    const result = collectFromCode('/vfs/type-aware', `import { something } from 'other'\n`)
    expect(result.builderNames).toEqual([])
    expect(result.namespace).toBeUndefined()
  })

  it('detects factory call with aliased import', () => {
    const result = collectFromCode('/vfs/type-aware', `import { createGazania as init } from 'gazania'\nconst g = init()\n`)
    expect(result.builderNames).toContain('g')
  })

  it('only detects gazania names from mixed imports', () => {
    const result = collectFromCode(
      '/vfs/type-aware',
      `import { gazania, something } from 'gazania'\nimport { other } from 'other-lib'\n`,
    )
    expect(result.builderNames).toEqual(['gazania'])
    expect(result.namespace).toBeUndefined()
  })

  it('detects re-exported gazania import', () => {
    const dir = '/vfs/type-aware'
    const system = createTestingSystem({
      [`${dir}/utils.ts`]: `export { gazania } from 'gazania'\n`,
      [`${dir}/test.ts`]: `import { gazania } from './utils'\n`,
      [`${dir}/tsconfig.json`]: JSON.stringify({
        compilerOptions: {
          target: 'esnext',
          module: 'esnext',
          moduleResolution: 'bundler',
          paths: {
            gazania: [`${projectRoot}/src/index.ts`],
          },
        },
        files: ['test.ts', 'utils.ts'],
      }),
    })

    const parsed = driver.parseTSConfig(`${dir}/tsconfig.json`, system)
    const program = driver.createTypeCheckerProgram(parsed, system)
    try {
      const result = collectBuilderNamesForFile(program, `${dir}/test.ts`)
      expect(result.builderNames).toEqual(['gazania'])
    }
    finally {
      program.dispose()
    }
  })
})

describe('collectBuilderNamesForFile (integration)', () => {
  it('returns empty for missing file in virtual project', () => {
    const system = createTestingSystem({
      '/vfs/tsconfig.json': JSON.stringify({
        compilerOptions: {
          target: 'esnext',
          module: 'esnext',
          moduleResolution: 'bundler',
          strict: true,
        },
        files: ['/vfs/a.ts'],
      }),
      '/vfs/a.ts': 'export const x = 1',
    })
    const parsed = driver.parseTSConfig('/vfs/tsconfig.json', system)
    const program = driver.createTypeCheckerProgram(parsed, system)
    try {
      const result = collectBuilderNamesForFile(program, '/nonexistent/file.ts')
      expect(result.builderNames).toEqual([])
      expect(result.namespace).toBeUndefined()
    }
    finally {
      program.dispose()
    }
  })

  it('returns empty for missing file against repo tsconfig', { timeout: 30_000 }, () => {
    const parsed = driver.parseTSConfig('tsconfig.node.json', nodeFileSystem)
    const program = driver.createTypeCheckerProgram(parsed, nodeFileSystem)
    try {
      const result = collectBuilderNamesForFile(program, '/nonexistent/file.ts')
      expect(result.builderNames).toEqual([])
      expect(result.namespace).toBeUndefined()
    }
    finally {
      program.dispose()
    }
  })
})
