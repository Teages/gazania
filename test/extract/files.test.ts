import { describe, expect, it } from 'vitest'
import { processFileStatic } from '../../src/extract/analyze/pipeline'
import { offsetToLineColumn } from '../../src/extract/files'
import { parseSource } from '../../src/extract/parse'

describe('offsetToLineColumn', () => {
  it('returns line 2, column 1 for offset after newline', () => {
    expect(offsetToLineColumn('hello\nworld', 6)).toEqual({ line: 2, column: 1, offset: 6 })
  })

  it('returns line 1, column 1 for offset 0', () => {
    expect(offsetToLineColumn('abc', 0)).toEqual({ line: 1, column: 1, offset: 0 })
  })

  it('returns line 1, column 4 for end of string', () => {
    expect(offsetToLineColumn('abc', 3)).toEqual({ line: 1, column: 4, offset: 3 })
  })

  it('handles multiple newlines', () => {
    expect(offsetToLineColumn('a\nb\nc', 2)).toEqual({ line: 2, column: 1, offset: 2 })
  })
})

describe('mapped block without spanMapper', () => {
  it('reports file-level location (line 1, column 1) instead of misleading virtual offsets', () => {
    const virtualCode = '\n\n\n\nimport { gazania } from \'gazania\'\nconst q = gazania.query(\'Q\').select($ => $.select([\'id\']))\n'
    const ast = parseSource(virtualCode, { filePath: 'App.vue', jsx: true })
    const result = processFileStatic(
      [
        {
          code: virtualCode,
          ast,
          isMapped: true,
          originalCode: '<script>...</script>',
        },
      ],
      '/src/App.vue',
      new Map(),
      ['gazania'],
      undefined,
    )
    expect(result.documents).toHaveLength(1)
    expect(result.documents[0]!.loc.start).toEqual({ line: 1, column: 1, offset: 0 })
    expect(result.documents[0]!.loc.end).toEqual({ line: 1, column: 1, offset: 0 })
  })
})
