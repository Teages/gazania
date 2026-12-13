import type { DefaultScalars, Input, ScalarOverrides } from './define'
import type { RelaxedOptional, RequireInputOrVariable } from './utils'

export type Argument = Record<string, unknown>

export type PrepareSelectionArgument<
  T extends Record<string, Input<any, any>>,
  Scalars extends ScalarOverrides = DefaultScalars,
> = RelaxedOptional<{
  [K in keyof T]: RequireInputOrVariable<T[K], Scalars>
}>
