import type { PackedEnum } from './enum'

export interface BaseType<Base extends string, Name extends string> {
  __base__?: () => Base
  __name__?: () => Name
}

export interface BaseScalar<
  Name extends string,
  Output,
  Input,
> extends BaseType<'BaseScalar', Name> {
  __define__?: (input: Input) => Output
}

export interface BaseObject<
  Name extends string,
  Fields extends Record<string, Field<any, any>>,
  Implements extends Record<string, BaseObject<string, any, any>>,
> extends BaseType<'BaseObject', Name> {
  __define__?: (Implements: Implements) => Fields
}

export interface SchemaRoots {
  query?: string
  mutation?: string
  subscription?: string
}

export interface DefaultSchemaRoots {
  query: 'Query'
  mutation: 'Mutation'
  subscription: 'Subscription'
}

export type DefaultScalars = Record<never, never>

export type ScalarOverrides = Record<string, any>

type IsAny<T> = 0 extends (1 & T) ? true : false

type IsScalarPair<T>
  = IsAny<T> extends true
    ? false
    : [T] extends [never]
        ? false
        : [T] extends [{ readonly input: any, readonly output: any }]
            ? [keyof T] extends ['input' | 'output']
                ? ['input' | 'output'] extends [keyof T]
                    ? true
                    : false
                : false
            : false

export type ScalarOverrideInput<T>
  = IsScalarPair<T> extends true
    ? T extends { readonly input: infer I } ? I : never
    : T

export type ScalarOverrideOutput<T>
  = IsScalarPair<T> extends true
    ? T extends { readonly output: infer O } ? O : never
    : T

export type ResolveScalarInput<
  Scalars extends ScalarOverrides,
  Name extends string,
  Fallback,
> = IsAny<Scalars> extends true
  ? Fallback
  : string extends keyof Scalars
    ? Fallback
    : Name extends keyof Scalars
      ? ScalarOverrideInput<Scalars[Name]>
      : Fallback

export type ResolveScalarOutput<
  Scalars extends ScalarOverrides,
  Name extends string,
  Fallback,
> = IsAny<Scalars> extends true
  ? Fallback
  : string extends keyof Scalars
    ? Fallback
    : Name extends keyof Scalars
      ? ScalarOverrideOutput<Scalars[Name]>
      : Fallback

export interface DefineSchema<
  Namespace extends Record<string, BaseType<any, any>>,
  SchemaHash extends string = string,
  Roots extends SchemaRoots = DefaultSchemaRoots,
  Scalars extends ScalarOverrides = DefaultScalars,
> {
  '__define__'?: () => Namespace
  '__roots__'?: () => Roots
  '__scalars__'?: () => Scalars
  readonly '~schemaHash'?: SchemaHash
}

export type SchemaScalars<Schema>
  = Schema extends DefineSchema<any, any, any, infer Scalars>
    ? Scalars
    : DefaultScalars

export interface Input<
  T,
  HasDefault extends boolean = false,
> {
  __define__?: () => T
  __hasDefault__?: () => HasDefault
}

export interface Field<
  T,
  Args extends Record<string, Input<any, any>> = Record<string, never>,
> {
  __define__?: (args: Args) => T
}

export interface ScalarType<
  Name extends string,
  Output,
  Input,
> extends BaseScalar<Name, Output, Input> {
  __type__?: () => 'Scalar'
}

export interface EnumType<
  Name extends string,
  Definition extends string,
> extends BaseScalar<Name, Definition, PackedEnum<Definition>> {
  __type__?: () => 'Enum'
}

export interface ObjectType<
  Name extends string,
  Fields extends Record<string, Field<any, any>>,
> extends BaseObject<Name, Fields, Record<string, never>> {
  __type__?: () => 'Type'
}

export interface UnionType<
  Name extends string,
  Implements extends Record<string, BaseObject<any, any, any>>,
> extends BaseObject<Name, Record<string, never>, Implements> {
  __type__?: () => 'Union'
}

export interface InterfaceType<
  Name extends string,
  Fields extends Record<string, Field<any, any>>,
  Implements extends Record<string, BaseObject<any, any, any>>,
> extends BaseObject<Name, Fields, Implements> {
  __type__?: () => 'Interface'
}

export interface InputObjectType<
  Name extends string,
  Fields extends Record<string, Input<any, any>>,
  OneOf extends boolean = false,
> extends BaseType<'InputObject', Name> {
  __define__?: (fields: Fields) => void
  __oneOf__?: () => OneOf
}
