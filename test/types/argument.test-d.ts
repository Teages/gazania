import type { PrepareSelectionArgument } from '../../src/types/argument'
import type { Input } from '../../src/types/define'
import type { AcceptVariable } from '../../src/types/variable'
import type { Scalar_String } from './schema'
import { describe, expectTypeOf, test } from 'vitest'

describe('types/argument', () => {
  test('PrepareSelectionArgument', () => {
    expectTypeOf<PrepareSelectionArgument<{
      name: Input<Scalar_String>
    }>>().toEqualTypeOf<{
      name: string | AcceptVariable<'String!'>
    }>()

    expectTypeOf<PrepareSelectionArgument<{
      name_0: Input<Scalar_String | null>
      name_1: Input<Scalar_String>
      name_2: Input<(Scalar_String | null)[] | null>
      name_3: Input<Scalar_String[] | null>
      name_4: Input<(Scalar_String | null)[]>
      name_5: Input<Scalar_String[]>
    }>>().toEqualTypeOf<{
      name_0?: string | null | undefined | AcceptVariable<'String'>
      name_1: string | AcceptVariable<'String!'>
      name_2?: (string | null | undefined)[] | string | null | undefined | AcceptVariable<'[String]'>
      name_3?: string[] | string | null | undefined | AcceptVariable<'[String!]'>
      name_4: (string | null | undefined)[] | string | AcceptVariable<'[String]!'>
      name_5: string[] | string | AcceptVariable<'[String!]!'>
    }>()
  })

  test('PrepareSelectionArgument makes non-null inputs with defaults optional while rejecting null', () => {
    expectTypeOf<PrepareSelectionArgument<{
      required: Input<Scalar_String>
      withDefault: Input<Scalar_String, true>
      nullableWithDefault: Input<Scalar_String | null, true>
      listWithDefault: Input<Scalar_String[], true>
      nestedListWithDefault: Input<Scalar_String[][], true>
    }>>().toEqualTypeOf<{
      required: string | AcceptVariable<'String!'>
      withDefault?: string | undefined | AcceptVariable<'String'>
      nullableWithDefault?: string | null | undefined | AcceptVariable<'String'>
      listWithDefault?: string[] | string | undefined | AcceptVariable<'[String!]'>
      nestedListWithDefault?: (string[] | string)[] | undefined | AcceptVariable<'[[String!]!]'>
    }>()

    // Non-null nested list with default (`[[String!]!]! = []`) must reject `[[String!]]!`
    type NestedListArg = PrepareSelectionArgument<{ rows: Input<Scalar_String[][], true> }>['rows']
    expectTypeOf<AcceptVariable<'[[String!]!]!'>>().toMatchTypeOf<NestedListArg>()
    expectTypeOf<AcceptVariable<'[[String!]!]'>>().toMatchTypeOf<NestedListArg>()
    expectTypeOf<AcceptVariable<'[[String!]]!'>>().not.toMatchTypeOf<NestedListArg>()
  })
})
