import type { Input, SchemaScalars } from './define'
import type { ModifierToType, RelaxedOptional, RequireInput } from './utils'

declare const VariableIdentitySymbol: unique symbol

export type AnyVariables = Record<string, Variable<string>>

export interface Variable<T extends string> {
  readonly [VariableIdentitySymbol]: () => T
}

declare const VariableDefResultSymbol: unique symbol

export interface VariableDefResult<T = unknown> {
  [VariableDefResultSymbol]?: () => T
}

export type VariablesDefinitionDollarPackage<T extends string>
  = ($: VariablesDefinitionDollar) => VariableDefResult<T>

export interface VariablesDefinitionDollar {
  <T extends string>(def: T): VariableDefResult<T>
}

export type VariablesDefinition<T extends string>
  = Record<string, T | VariablesDefinitionDollarPackage<T>>

export type PrepareVariables<T extends VariablesDefinition<string>> = {
  [K in keyof T]: UnpackDollar<T[K]> extends `${infer Type} = ${infer _Default}`
    ? Variable<Type>
    : Variable<UnpackDollar<T[K]>>
}

type UnpackDollar<T>
  = T extends (($: VariablesDefinitionDollar) => VariableDefResult<infer U extends string>)
    ? U
    : T

// GraphQL §5.8.5 (`IsTypeSubTypeOf`): variable types must satisfy the location's
// nullability and list nesting at every level (no scalar-to-list coercion for variables).
export type AcceptVariable<Modifier extends string>
  = | Variable<Modifier>
    | AcceptVariableSubTypes<Modifier>

type AcceptVariableSubTypes<Modifier extends string>
  = string extends Modifier
    ? never
    : Modifier extends `[${infer Inner}]!`
      ? WrapAcceptedList<Inner, true>
      : Modifier extends `[${infer Inner}]`
        ? WrapAcceptedList<Inner, false> | WrapAcceptedList<Inner, true>
        : Modifier extends `${string}!`
          ? never
          : Variable<`${Modifier}!`>

type ModifierStrings<T> = T extends Variable<infer M extends string> ? M : never

type DistributeListVariable<Inner extends string, ListNonNull extends boolean>
  = Inner extends any
    ? Variable<ListNonNull extends true ? `[${Inner}]!` : `[${Inner}]`>
    : never

type WrapAcceptedList<Inner extends string, ListNonNull extends boolean>
  = DistributeListVariable<ModifierStrings<AcceptVariable<Inner>>, ListNonNull>

export type RequireVariables<Schema, T extends VariablesDefinition<string>> = RelaxedOptional<{
  [K in keyof T]: UnpackDollar<T[K]> extends `${infer Modifier} = ${infer _Default}`
    ? RequireVariable<Schema, Modifier> extends never
      ? never
      : RequireVariable<Schema, Modifier> | undefined
    : RequireVariable<Schema, UnpackDollar<T[K]>>
}>

type RequireVariable<Schema, Modifier extends string>
  = RequireInput<Input<ModifierToType<Schema, Modifier>>, SchemaScalars<Schema>>
