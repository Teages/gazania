import type { DefaultSchemaRoots, DefineSchema, EnumType, Field, Input, InputObjectType, ObjectType, ResultOf, ScalarType, TypedGazania, UnknownSchema, VariablesOf } from '../../src'
import type { SchemaRequire } from '../../src/types/utils'
import { describe, expectTypeOf, test } from 'vitest'
import { createGazania, readFragment } from '../../src'

interface Decimal {
  readonly __brand: 'Decimal'
}

type Status = 'ACTIVE' | 'INACTIVE'

type Scalar_String = ScalarType<'String', string, string>
type Scalar_ID = ScalarType<'ID', string, string | number>
type Scalar_DateTime = ScalarType<'DateTime', unknown, unknown>
type Scalar_Money = ScalarType<'Money', unknown, unknown>
type Scalar_JSON = ScalarType<'JSON', unknown, unknown>
type Enum_Status = EnumType<'Status', Status>

type Input_Filter = InputObjectType<'Filter', {
  after: Input<Scalar_DateTime | null>
  minAmount: Input<Scalar_Money>
  status: Input<Enum_Status | null>
}>

type Input_Lookup = InputObjectType<'Lookup', {
  id: Input<Scalar_ID | null>
  at: Input<Scalar_DateTime | null>
}, true>

type Type_Order = ObjectType<'Order', {
  id: Field<Scalar_ID>
  createdAt: Field<Scalar_DateTime>
  updatedAt: Field<Scalar_DateTime | null>
  total: Field<Scalar_Money>
  meta: Field<Scalar_JSON | null>
  status: Field<Enum_Status>
}>

type Type_Query = ObjectType<'Query', {
  order: Field<Type_Order | null, {
    id: Input<Scalar_ID>
    filter: Input<Input_Filter | null>
    lookup: Input<Input_Lookup | null>
  }>
}>

type BaseSchema<
  Scalars extends {
    String?: unknown
    ID?: unknown
    DateTime?: unknown
    Money?: unknown
    JSON?: unknown
  } = Record<never, never>,
> = DefineSchema<{
  String: Scalar_String
  ID: Scalar_ID
  DateTime: Scalar_DateTime
  Money: Scalar_Money
  JSON: Scalar_JSON
  Status: Enum_Status
  Filter: Input_Filter
  Lookup: Input_Lookup
  Order: Type_Order
  Query: Type_Query
}, 'sha256:test', DefaultSchemaRoots, Scalars>

describe('types/scalar-override', () => {
  test('createGazania supports zero-arg typed generic and preserves untyped zero-arg overload', () => {
    const untyped = createGazania()
    expectTypeOf(untyped).toEqualTypeOf<UnknownSchema>()

    const typed = createGazania<BaseSchema>()
    expectTypeOf(typed).toEqualTypeOf<TypedGazania<BaseSchema>>()

    const legacy = createGazania({} as BaseSchema)
    expectTypeOf(legacy).toEqualTypeOf<TypedGazania<BaseSchema>>()
  })

  test('overrides scalar outputs, variables, args, nested inputs, and @oneOf inputs', () => {
    type ShopSchema = BaseSchema<{
      DateTime: string
      Money: { input: string | number, output: Decimal }
      JSON: Record<string, unknown>
    }>

    const shop = createGazania<ShopSchema>()

    const _query = shop.query('GetOrder')
      .vars({
        id: 'ID!',
        filter: 'Filter',
        lookup: 'Lookup',
      })
      .select(($, vars) => $.select([
        {
          order: $ => $.args({
            id: vars.id,
            filter: {
              after: '2026-01-01',
              minAmount: 100,
              status: shop.enum('ACTIVE'),
            },
            lookup: vars.lookup,
          }).select([
            'id',
            'createdAt',
            'updatedAt',
            'total',
            'meta',
            'status',
            '__typename',
          ]),
        },
      ]))

    expectTypeOf<ResultOf<typeof _query>>().toEqualTypeOf<{
      order: {
        id: string
        createdAt: string
        updatedAt: string | null | undefined
        total: Decimal
        meta: Record<string, unknown> | null | undefined
        status: Status
        __typename: 'Order'
      } | null | undefined
    }>()

    expectTypeOf<VariablesOf<typeof _query>>().toEqualTypeOf<{
      readonly id: string | number
      readonly filter?: {
        after?: string | null | undefined
        minAmount: string | number
        status?: Status | null | undefined
      } | null | undefined
      readonly lookup?: ({ id: string | number, at?: never } | { at: string, id?: never }) | null | undefined
    }>()

    expectTypeOf<SchemaRequire<typeof shop, 'Money!'>>().toEqualTypeOf<string | number>()
    expectTypeOf<SchemaRequire<typeof shop, 'DateTime'>>().toEqualTypeOf<string | null | undefined>()
  })

  test('supports conflicting scalar overrides across multiple schemas', () => {
    const schemaA = createGazania<BaseSchema<{ DateTime: string }>>()
    const schemaB = createGazania<BaseSchema<{ DateTime: number }>>()

    const _docA = schemaA.query('A').select($ => $.select([
      {
        order: $ => $.args({ id: '1' }).select(['createdAt']),
      },
    ]))
    const _docB = schemaB.query('B').select($ => $.select([
      {
        order: $ => $.args({ id: '1' }).select(['createdAt']),
      },
    ]))

    expectTypeOf<ResultOf<typeof _docA>>().toEqualTypeOf<{ order: { createdAt: string } | null | undefined }>()
    expectTypeOf<ResultOf<typeof _docB>>().toEqualTypeOf<{ order: { createdAt: number } | null | undefined }>()
  })

  test('propagates scalar overrides into partials, sections, and fragments', () => {
    const shop = createGazania<BaseSchema<{
      DateTime: Date
      Money: { input: number, output: Decimal }
    }>>()

    const orderPartial = shop.partial('OrderFields')
      .on('Order')
      .select($ => $.select(['createdAt', 'total']))

    const orderSection = shop.section('OrderSection')
      .on('Order')
      .select($ => $.select(['createdAt', 'total']))

    const _orderFragment = shop.fragment('OrderFrag')
      .on('Order')
      .select($ => $.select(['createdAt', 'total']))

    const _q = shop.query('Q').select($ => $.select([
      {
        order: $ => $.args({ id: '1' }).select([
          ...orderPartial({}),
          ...orderSection({}),
        ]),
      },
    ]))

    type QResult = ResultOf<typeof _q>
    const unmasked = readFragment(orderPartial, (null as unknown as NonNullable<QResult['order']>))
    expectTypeOf(unmasked).toEqualTypeOf<{ createdAt: Date, total: Decimal }>()
    expectTypeOf<NonNullable<QResult['order']>['createdAt']>().toEqualTypeOf<Date>()
    expectTypeOf<NonNullable<QResult['order']>['total']>().toEqualTypeOf<Decimal>()
    expectTypeOf<ResultOf<typeof _orderFragment>>().toEqualTypeOf<{ createdAt: Date, total: Decimal }>()
  })

  test('overrides built-in scalars without breaking __typename or enums', () => {
    const g = createGazania<BaseSchema<{ ID: number, String: `s:${string}` }>>()

    const _doc = g.query('Q').select($ => $.select([
      {
        order: $ => $.args({ id: 42 }).select(['id', 'status', '__typename']),
      },
    ]))

    expectTypeOf<ResultOf<typeof _doc>>().toEqualTypeOf<{
      order: {
        id: number
        status: Status
        __typename: 'Order'
      } | null | undefined
    }>()
  })

  test('preserves branded primitives, classes with private fields, URL, and recursive JsonValue in ResultOf', () => {
    type UserId = string & { readonly __brand: 'UserId' }
    type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }
    class RealDecimal {
      private readonly digits: number[] = []
      toString(): string {
        return this.digits.join('')
      }
    }

    const g = createGazania<BaseSchema<{
      ID: UserId
      DateTime: URL
      Money: RealDecimal
      JSON: JsonValue
    }>>()

    const _doc = g.query('RichScalars').select($ => $.select([
      {
        order: $ => $.args({ id: 'u1' as UserId }).select([
          'id',
          'createdAt',
          'total',
          'meta',
        ]),
      },
    ]))

    type Order = NonNullable<ResultOf<typeof _doc>['order']>
    expectTypeOf<Order['id']>().toEqualTypeOf<UserId>()
    expectTypeOf<Order['createdAt']>().toEqualTypeOf<URL>()
    expectTypeOf<Order['total']>().toEqualTypeOf<RealDecimal>()
    expectTypeOf<Order['meta']>().toEqualTypeOf<JsonValue | null | undefined>()
  })

  test('rejects scalar override keys not present in the schema', () => {
    // @ts-expect-error UnknownScalar is not a scalar in BaseSchema
    type _Invalid = BaseSchema<{ UnknownScalar: string }>
    expectTypeOf<_Invalid>().toBeObject()
  })
})
