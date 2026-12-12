import { Data, Effect, Order, Predicate, Schema } from "effect"
import * as Base64Url from "effect/encoding/Base64Url"

// Explicit per-field operator objects (not a generic union) keep each tool's
// inputSchema free of `anyOf`, which some MCP clients render poorly.

const EqualityOperators = <S extends Schema.Constraint>(s: S) =>
  Schema.Struct({
    eq: Schema.optional(s),
    ne: Schema.optional(s),
    in: Schema.optional(Schema.Array(s)),
    nin: Schema.optional(Schema.Array(s)),
  })
const OrderedOperators = <S extends Schema.Constraint>(s: S) =>
  Schema.Struct({
    eq: Schema.optional(s),
    ne: Schema.optional(s),
    in: Schema.optional(Schema.Array(s)),
    nin: Schema.optional(Schema.Array(s)),
    gte: Schema.optional(s),
    lte: Schema.optional(s),
    gt: Schema.optional(s),
    lt: Schema.optional(s),
  })
/** `contains` is a case-insensitive substring match. */
const TextOperators = Schema.Struct({
  eq: Schema.optional(Schema.String),
  ne: Schema.optional(Schema.String),
  contains: Schema.optional(Schema.String),
  in: Schema.optional(Schema.Array(Schema.String)),
  nin: Schema.optional(Schema.Array(Schema.String)),
})
const BooleanOperator = Schema.Struct({ eq: Schema.optional(Schema.Boolean) })

type EqualityOperatorsValue<A> = Schema.Schema.Type<
  ReturnType<typeof EqualityOperators<Schema.Codec<A>>>
>
type OrderedOperatorsValue<A> = Schema.Schema.Type<
  ReturnType<typeof OrderedOperators<Schema.Codec<A>>>
>
export type TextOperatorsValue = Schema.Schema.Type<typeof TextOperators>
type BooleanOperatorValue = Schema.Schema.Type<typeof BooleanOperator>

// Each matcher is true when the value satisfies every present operator; an absent
// operator object matches everything.
const matchEquality = <T>(value: T, operators?: EqualityOperatorsValue<T>) =>
  !operators ||
  ((Predicate.isUndefined(operators.eq) || value === operators.eq) &&
    (Predicate.isUndefined(operators.ne) || value !== operators.ne) &&
    (Predicate.isUndefined(operators.in) || operators.in.includes(value)) &&
    (Predicate.isUndefined(operators.nin) || !operators.nin.includes(value)))
// A null/absent value fails any present ordered constraint.
const matchOrdered = <T extends string | number>(
  value: T | null | undefined,
  operators?: OrderedOperatorsValue<T>,
) =>
  !operators ||
  (Predicate.isNotNullish(value) &&
    matchEquality(value, operators) &&
    (Predicate.isUndefined(operators.gte) || value >= operators.gte) &&
    (Predicate.isUndefined(operators.lte) || value <= operators.lte) &&
    (Predicate.isUndefined(operators.gt) || value > operators.gt) &&
    (Predicate.isUndefined(operators.lt) || value < operators.lt))
const matchText = (value: string | null | undefined, operators?: TextOperatorsValue) => {
  const text = value ?? ""
  return (
    !operators ||
    ((Predicate.isUndefined(operators.eq) || text === operators.eq) &&
      (Predicate.isUndefined(operators.ne) || text !== operators.ne) &&
      (Predicate.isUndefined(operators.contains) ||
        text.toLowerCase().includes(operators.contains.toLowerCase())) &&
      (Predicate.isUndefined(operators.in) || operators.in.includes(text)) &&
      (Predicate.isUndefined(operators.nin) || !operators.nin.includes(text)))
  )
}
// Set semantics for a multi-valued field: positive operators are existential (some
// value satisfies them), negatives universal (no value violates them), so an empty
// field passes `ne`/`nin` and fails the rest.
const matchTextSet = (field: ReadonlyArray<string> | undefined, operators?: TextOperatorsValue) => {
  const values = field ?? []
  const containsLower = operators?.contains?.toLowerCase()
  return (
    !operators ||
    ((Predicate.isUndefined(operators.eq) || values.includes(operators.eq)) &&
      (Predicate.isUndefined(operators.ne) || !values.includes(operators.ne)) &&
      (Predicate.isUndefined(containsLower) ||
        values.some((value) => value.toLowerCase().includes(containsLower))) &&
      (Predicate.isUndefined(operators.in) ||
        operators.in.some((value) => values.includes(value))) &&
      (Predicate.isUndefined(operators.nin) ||
        !operators.nin.some((value) => values.includes(value))))
  )
}
const matchBoolean = (value: boolean, operators?: BooleanOperatorValue) =>
  !operators || Predicate.isUndefined(operators.eq) || value === operators.eq

/**
 * One filterable field of an item `A`: the schema it adds to the tool's `filter`
 * input, bound to the predicate that applies it. An absent value matches everything.
 */
export interface Field<A, S extends Schema.Top> {
  readonly schema: S
  matches(item: A, value: S["Type"] | undefined): boolean
}

const optionalField = <A, S extends Schema.Constraint>(
  schema: S,
  matches: (item: A, value: S["Type"] | undefined) => boolean,
): Field<A, Schema.optional<S>> => ({ schema: Schema.optional(schema), matches })

/** Text operators (`eq`, `ne`, `contains`, `in`, `nin`) over a string field. */
export const text = <A>(get: (item: A) => string | null | undefined, description: string) =>
  optionalField(TextOperators.annotate({ description }), (item: A, value) =>
    matchText(get(item), value),
  )

/** Text operators with set semantics over a multi-valued field (e.g. genres). */
export const textSet = <A>(
  get: (item: A) => ReadonlyArray<string> | undefined,
  description: string,
) =>
  optionalField(TextOperators.annotate({ description }), (item: A, value) =>
    matchTextSet(get(item), value),
  )

/** Equality and set membership (`eq`, `ne`, `in`, `nin`). */
export const equals = <V, A>(schema: Schema.Codec<V>, get: (item: A) => V, description: string) =>
  optionalField(EqualityOperators(schema).annotate({ description }), (item: A, value) =>
    matchEquality(get(item), value),
  )

/** Equality, set membership, and range (`gte`, `lte`, `gt`, `lt`); null fails any constraint. */
export const range = <V extends string | number, A>(
  schema: Schema.Codec<V>,
  get: (item: A) => V | null | undefined,
  description: string,
) =>
  optionalField(OrderedOperators(schema).annotate({ description }), (item: A, value) =>
    matchOrdered(get(item), value),
  )

/** A boolean field, matched with `{ eq }`. */
export const flag = <A>(get: (item: A) => boolean, description: string) =>
  optionalField(BooleanOperator.annotate({ description }), (item: A, value) =>
    matchBoolean(get(item), value),
  )

/** A bare-valued convenience filter (e.g. `missing: true`) tested by `test`. */
export const check = <V, A>(
  schema: Schema.Codec<V>,
  description: string,
  test: (item: A, value: V) => boolean,
) =>
  optionalField(schema.annotate({ description }), (item: A, value) =>
    Predicate.isUndefined(value) ? true : test(item, value),
  )

/**
 * An `{ eq }`-only field the handler sends upstream as a query parameter (e.g. a
 * series id) rather than matching here, so it never filters the fetched items.
 */
export const scope = <V, A>(schema: Schema.Codec<V>, description: string) =>
  optionalField(Schema.Struct({ eq: schema }).annotate({ description }), (_item: A) => true)

/** A required `scope` field: the upstream fetch can't run without it. */
export const requiredScope = <V, A>(
  schema: Schema.Codec<V>,
  description: string,
): Field<A, Schema.Struct<{ readonly eq: Schema.Codec<V> }>> => ({
  schema: Schema.Struct({ eq: schema }).annotate({ description }),
  matches: () => true,
})

export type Direction = "asc" | "desc"
const SortOrder = Schema.Literals(["asc", "desc"])

/** A sortable key: the item order for a direction. */
export type Sort<A> = (direction: Direction) => Order.Order<A>

/** Sort by `order`, flipped for `desc`. */
export const sortBy =
  <A>(order: Order.Order<A>): Sort<A> =>
  (direction) =>
    direction === "desc" ? Order.flip(order) : order

const DEFAULT_PAGE_SIZE = 20
const MAX_PAGE_SIZE = 100

/** Pagination input: `size` (a hint, clamped to 1..100) and an opaque `cursor`. */
export const PageInput = Schema.Struct({
  size: Schema.optional(Schema.Number),
  cursor: Schema.optional(Schema.String),
})

/** Result envelope, MCP cursor style: `nextCursor` is absent on the last page. */
export const CursorPage = <S extends Schema.Constraint>(item: S) =>
  Schema.Struct({
    items: Schema.Array(item),
    nextCursor: Schema.optional(Schema.String),
    totalRecords: Schema.Number,
  })

/** The `page.cursor` didn't decode, so the page it points at is unknown. */
export class InvalidCursor extends Data.TaggedError("InvalidCursor")<{ readonly cursor: string }> {
  get message() {
    return `Invalid pagination cursor: ${this.cursor}`
  }
}

// A base64url-encoded `{ offset }` JSON object, opaque to clients. The offset is
// meaningful only against the same filter + sort, which the default sort keeps stable.
const Cursor = Schema.fromJsonString(
  Schema.Struct({ offset: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) }),
)
const encodeCursor = (offset: number) => Base64Url.encode(Schema.encodeSync(Cursor)({ offset }))
const decodeCursor = (cursor: string | undefined): Effect.Effect<number, InvalidCursor> =>
  Predicate.isUndefined(cursor)
    ? Effect.succeed(0)
    : Effect.fromResult(Base64Url.decodeString(cursor)).pipe(
        Effect.flatMap(Schema.decodeEffect(Cursor)),
        Effect.map((decoded) => decoded.offset),
        Effect.mapError(() => new InvalidCursor({ cursor })),
      )

const clamp = (n: number, low: number, high: number) =>
  Math.min(Math.max(Math.trunc(Number.isFinite(n) ? n : low), low), high)

// Object.keys / Object.fromEntries widen keys to `string`; these hand back `any` so the
// annotated bindings below carry the definition's key types instead of a cast.
const keysOf = (record: object): any => Object.keys(record)
const recordOf = (entries: Iterable<readonly [string, unknown]>): any => Object.fromEntries(entries)

type Fields<A> = Record<string, Field<A, Schema.Top>>
type FilterOf<F> = { readonly [K in keyof F]: F[K] extends Field<any, infer S> ? S : never }

/** The `{ filter, sort, page }` arguments a list tool receives. */
export interface ListArguments<Filter, Key extends string> {
  readonly filter?: Filter | undefined
  readonly sort?:
    | ReadonlyArray<{ readonly field: Key; readonly order?: Direction | undefined }>
    | undefined
  readonly page?: Schema.Schema.Type<typeof PageInput> | undefined
}

/**
 * A list tool's query surface over items `A`: the `filter` and `sort` input schemas,
 * and `run`, which pages a fetched list through them. Filtering, sorting, and
 * paging happen here because Servarr list endpoints return flat, unpaged arrays.
 *
 * - `defaultSort` applies when the caller passes no sort; leave it out to keep the
 *   upstream order (e.g. Radarr's own release ranking).
 * - `defaultDirection` is the direction of a sort entry with no `order` (`asc`).
 */
export const listQuery =
  <A>() =>
  <F extends Fields<A>, Key extends string>(definition: {
    readonly filter: F
    readonly sort: Record<Key, Sort<A>>
    readonly defaultSort?: ReadonlyArray<{
      readonly field: NoInfer<Key>
      readonly order?: Direction
    }>
    readonly defaultDirection?: Direction
  }) => {
    const fieldEntries = Object.entries(definition.filter)
    const filterFields: FilterOf<F> = recordOf(
      fieldEntries.map(([key, field]) => [key, field.schema]),
    )
    const filter = Schema.Struct(filterFields)
    const keys: Array<Key> = keysOf(definition.sort)
    const sort = Schema.Array(
      Schema.Struct({ field: Schema.Literals(keys), order: Schema.optional(SortOrder) }),
    )
    type Filter = Schema.Schema.Type<typeof filter>

    const order = (entries: NonNullable<ListArguments<Filter, Key>["sort"]>) =>
      Order.combineAll(
        entries.map((entry) =>
          definition.sort[entry.field](entry.order ?? definition.defaultDirection ?? "asc"),
        ),
      )

    const run = <E, R, B>(
      source: Effect.Effect<ReadonlyArray<A>, E, R>,
      parameters: ListArguments<Filter, Key>,
      project: (item: A) => B,
    ): Effect.Effect<
      { items: ReadonlyArray<B>; totalRecords: number; nextCursor?: string },
      E | InvalidCursor,
      R
    > =>
      Effect.gen(function* () {
        // Decode the cursor first, so an invalid one fails without fetching.
        const offset = yield* decodeCursor(parameters.page?.cursor)
        const all = yield* source
        const values: Record<string, unknown> = parameters.filter ?? {}
        const filtered = all.filter((item) =>
          fieldEntries.every(([key, field]) => field.matches(item, values[key])),
        )
        const entries = parameters.sort?.length ? parameters.sort : definition.defaultSort
        const sorted = entries?.length ? filtered.toSorted(order(entries)) : filtered

        const totalRecords = sorted.length
        const size = clamp(parameters.page?.size ?? DEFAULT_PAGE_SIZE, 1, MAX_PAGE_SIZE)
        const start = clamp(offset, 0, totalRecords)
        const slice = sorted.slice(start, start + size)
        const next = start + slice.length
        return {
          items: slice.map((item) => project(item)),
          totalRecords,
          ...(next < totalRecords && { nextCursor: encodeCursor(next) }),
        }
      })

    return { filter, sort, run }
  }
