import { Context, Effect, Schema } from "effect"
import { Tool } from "effect/ai"

/** Tool-call failure shape returned to the model. */
export const ToolError = Schema.Struct({
  _tag: Schema.String,
  message: Schema.String,
})

/** Any tagged error that owns its message: the SDK errors, `InvalidCursor`. */
export interface TaggedFailure {
  readonly _tag: string
  readonly message: string
}

/** Plain list envelope for small, unpaged results; MCP rejects a bare array as structured output. */
export const ListResult = <S extends Schema.Constraint>(item: S) =>
  Schema.Struct({ items: Schema.Array(item) })

/** A delete echoes the id it removed: a void success encodes to no text content, which MCP rejects. */
export const DeletedResource = Schema.Struct({ id: Schema.Number })

/** MCP safety hints for `Tool.annotateMerge`; `openWorld` defaults to false, as Effect's does. */
export const hints = (annotations: {
  readonly readonly: boolean
  readonly destructive: boolean
  readonly openWorld?: boolean
}) =>
  Context.empty().pipe(
    Context.add(Tool.Readonly, annotations.readonly),
    Context.add(Tool.Destructive, annotations.destructive),
    Context.add(Tool.OpenWorld, annotations.openWorld ?? false),
  )

export const readonlyHints = hints({ readonly: true, destructive: false })
export const writeHints = hints({ readonly: false, destructive: false })
export const destructiveHints = hints({ readonly: false, destructive: true })

/** Run an operation, surfacing its typed failure as the tool-error shape. */
export const handle = <A, E extends TaggedFailure, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.mapError((error) => ({ _tag: error._tag, message: error.message })))

/** Run a void delete, echoing `{ id }` as its result. */
export const handleDelete = <E extends TaggedFailure, R>(
  effect: Effect.Effect<void, E, R>,
  id: number,
) => handle(Effect.as(effect, { id }))

/** Run a list operation, wrapping the (optionally projected) rows as `{ items }`. */
export const handleList: {
  <A, E extends TaggedFailure, R>(
    effect: Effect.Effect<ReadonlyArray<A>, E, R>,
  ): Effect.Effect<{ items: ReadonlyArray<A> }, TaggedFailure, R>
  <A, B, E extends TaggedFailure, R>(
    effect: Effect.Effect<ReadonlyArray<A>, E, R>,
    project: (item: A) => B,
  ): Effect.Effect<{ items: ReadonlyArray<B> }, TaggedFailure, R>
} = <A, E extends TaggedFailure, R>(
  effect: Effect.Effect<ReadonlyArray<A>, E, R>,
  project?: (item: A) => unknown,
) =>
  handle(effect).pipe(
    Effect.map((items) => ({
      items: project === undefined ? items : items.map((item) => project(item)),
    })),
  )
