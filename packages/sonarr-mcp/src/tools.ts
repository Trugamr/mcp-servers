import {
  DiskSpace,
  Episode,
  Health,
  QualityProfile,
  Series,
  Sonarr,
  type SonarrError,
  type SonarrService,
  SystemStatus,
  Tag,
} from "@trugamr/sonarr/effect"
import { isPast, parseISO } from "date-fns"
import { Context, Effect, Order, Predicate, Schema, Struct } from "effect"
import { Tool, Toolkit } from "effect/ai"
import * as Base64Url from "effect/encoding/Base64Url"

/** Tool-call failure shape returned to the model when a Sonarr call fails. */
const ToolError = Schema.Struct({
  _tag: Schema.String,
  message: Schema.String,
})

/**
 * Success schema for a list tool. MCP structured content must be a JSON object,
 * never a bare array, so list results are wrapped as `{ items }`.
 */
const ListResult = <S extends Schema.Constraint>(item: S) =>
  Schema.Struct({ items: Schema.Array(item) })

/**
 * Success shape for deletes: the affected id. A tool result must serialize to MCP
 * content, and a void success encodes to no text, which the transport rejects —
 * so a delete echoes the id it removed instead of returning nothing.
 */
const DeletedResource = Schema.Struct({ id: Schema.Number })

/**
 * Surface a typed `SonarrError` as a JSON-serializable tool error. The message
 * is owned by the error itself, so this stays tag-agnostic as error types grow.
 */
const toToolError = (error: SonarrError) => ({ _tag: error._tag, message: error.message })

// MCP safety hints, applied per tool via `annotateContext`. `OpenWorld` is always
// false — every call reaches one configured Sonarr instance, nothing beyond it.
const hints = (annotations: { readonly readonly: boolean; readonly destructive: boolean }) =>
  Context.empty().pipe(
    Context.add(Tool.Readonly, annotations.readonly),
    Context.add(Tool.Destructive, annotations.destructive),
    Context.add(Tool.OpenWorld, false),
  )
const readonlyHints = hints({ readonly: true, destructive: false })
const writeHints = hints({ readonly: false, destructive: false })
const destructiveHints = hints({ readonly: false, destructive: true })

// Structured query surface for the list tools: filter / sort / paginate, applied
// client-side because Sonarr's `/series` and `/episode` return flat arrays with no
// query support. Explicit per-field operators keep the inputSchema free of `anyOf`.
const DEFAULT_PAGE_SIZE = 20
const MAX_PAGE_SIZE = 100
const SortOrder = Schema.Literals(["asc", "desc"])

/** Equality + set membership operators over a value type. */
const EqualityOperators = <S extends Schema.Constraint>(s: S) =>
  Schema.Struct({
    eq: Schema.optional(s),
    ne: Schema.optional(s),
    in: Schema.optional(Schema.Array(s)),
    nin: Schema.optional(Schema.Array(s)),
  })
/** Ordered operators = equality/set + range comparisons (numbers, ISO-date strings). */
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
/** Operators for a text field. `contains` is a case-insensitive substring match. */
const TextOperators = Schema.Struct({
  eq: Schema.optional(Schema.String),
  ne: Schema.optional(Schema.String),
  contains: Schema.optional(Schema.String),
  in: Schema.optional(Schema.Array(Schema.String)),
  nin: Schema.optional(Schema.Array(Schema.String)),
})
/** Boolean operator. */
const BooleanOperator = Schema.Struct({ eq: Schema.optional(Schema.Boolean) })
/**
 * Single-value scope filter — only `eq`. For relationship-scope fields (e.g.
 * `series.id`, `season.number`) that map to Sonarr query params, which accept one
 * value with no ranges or set membership.
 */
const ScopeOperator = <S extends Schema.Constraint>(s: S) => Schema.Struct({ eq: s })

// Operator-object value types are derived from the schema builders, so the
// matchers can't drift from the schemas they validate against.
type EqualityOperatorsValue<A> = Schema.Schema.Type<
  ReturnType<typeof EqualityOperators<Schema.Codec<A>>>
>
type OrderedOperatorsValue<A> = Schema.Schema.Type<
  ReturnType<typeof OrderedOperators<Schema.Codec<A>>>
>
export type TextOperatorsValue = Schema.Schema.Type<typeof TextOperators>
type BooleanOperatorValue = Schema.Schema.Type<typeof BooleanOperator>

// Each matcher returns true when the value satisfies every present operator (an
// absent operator is a no-op), so a missing filter short-circuits to `true`.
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
// Apply text operators to a multi-valued field (e.g. genres) with set semantics:
// positive operators are existential (some value satisfies them), negatives are
// universal (no value violates them). An empty/absent field satisfies only the
// negative operators — it isn't excluded by `ne`/`nin`.
const matchTextArray = (
  field: ReadonlyArray<string> | undefined,
  operators?: TextOperatorsValue,
) => {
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

const clamp = (n: number, lo: number, hi: number) =>
  Math.min(Math.max(Math.trunc(Number.isFinite(n) ? n : lo), lo), hi)

/** Pagination input: `page[size]` (a hint, clamped) + `page[cursor]` (opaque). */
const PageInput = Schema.Struct({
  size: Schema.optional(Schema.Number),
  cursor: Schema.optional(Schema.String),
})
type PageInputValue = Schema.Schema.Type<typeof PageInput>

/** Result envelope, MCP cursor style: `nextCursor` is absent on the last page. */
const CursorPage = <S extends Schema.Constraint>(item: S) =>
  Schema.Struct({
    items: Schema.Array(item),
    nextCursor: Schema.optional(Schema.String),
    totalRecords: Schema.Number,
  })

// The opaque cursor is a base64url-encoded `{ offset }` JSON object. Clients must
// treat it as opaque; the offset is meaningful only against the same filter+sort,
// and a default sort keeps it stable across calls.
const Cursor = Schema.fromJsonString(
  Schema.Struct({ offset: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) }),
)
const encodeCursor = (offset: number) => Base64Url.encode(Schema.encodeSync(Cursor)({ offset }))
/** Decode a cursor to its offset; an invalid cursor fails as a tool error. */
const decodeCursor = (cursor?: string): Effect.Effect<number, { _tag: string; message: string }> =>
  Predicate.isNotUndefined(cursor)
    ? Effect.fromResult(Base64Url.decodeString(cursor)).pipe(
        Effect.flatMap(Schema.decodeEffect(Cursor)),
        Effect.map((decoded) => decoded.offset),
        Effect.mapError(() => ({
          _tag: "InvalidCursor",
          message: `Invalid pagination cursor: ${cursor}`,
        })),
      )
    : Effect.succeed(0)

/** Slice an already-filtered/sorted array at `offset` and project the page items. */
const pageByCursor = <A, B>(
  all: ReadonlyArray<A>,
  offset: number,
  size: number | undefined,
  project: (a: A) => B,
) => {
  const totalRecords = all.length
  const pageSize = clamp(size ?? DEFAULT_PAGE_SIZE, 1, MAX_PAGE_SIZE)
  const start = clamp(offset, 0, totalRecords)
  const slice = all.slice(start, start + pageSize)
  const next = start + slice.length
  return {
    items: slice.map(project),
    totalRecords,
    ...(next < totalRecords && { nextCursor: encodeCursor(next) }),
  }
}

// Lean list projection. Only the unbounded `seasons[]` block (per-season
// statistics, which grows with the library) is dropped; full detail is available
// through `get_series`. The fixed-size `statistics`/`ratings` blocks are kept —
// small and high-signal (completeness and quality). Derived from the SDK `Series`
// so field types track the source schema.
const SeriesSummary = Series.mapFields(
  Struct.pick([
    "id",
    "title",
    "year",
    "status",
    "monitored",
    "tvdbId",
    "qualityProfileId",
    "network",
    "genres",
    "seriesType",
    "path",
    "statistics",
    "ratings",
  ]),
)
type SeriesSummary = Schema.Schema.Type<typeof SeriesSummary>

const toSeriesSummary = (s: Series): SeriesSummary => ({
  id: s.id,
  title: s.title,
  year: s.year,
  status: s.status,
  monitored: s.monitored,
  tvdbId: s.tvdbId,
  qualityProfileId: s.qualityProfileId,
  seriesType: s.seriesType,
  ...(Predicate.isNotUndefined(s.network) && { network: s.network }),
  ...(Predicate.isNotUndefined(s.genres) && { genres: s.genres }),
  ...(Predicate.isNotUndefined(s.path) && { path: s.path }),
  ...(Predicate.isNotUndefined(s.statistics) && { statistics: s.statistics }),
  ...(Predicate.isNotUndefined(s.ratings) && { ratings: s.ratings }),
})

const seriesOrders: Record<"title" | "year" | "added", Order.Order<Series>> = {
  title: Order.mapInput(Order.String, (s: Series) => s.title.toLowerCase()),
  year: Order.mapInput(Order.Number, (s: Series) => s.year),
  added: Order.mapInput(Order.String, (s: Series) => s.added), // ISO 8601 sorts chronologically
}

const SeriesFilter = Schema.Struct({
  title: Schema.optional(
    TextOperators.annotate({ description: "Match the series title (text operators)." }),
  ),
  status: Schema.optional(
    EqualityOperators(Schema.String).annotate({
      description: "continuing | ended | upcoming | deleted",
    }),
  ),
  seriesType: Schema.optional(
    EqualityOperators(Schema.String).annotate({ description: "standard | daily | anime" }),
  ),
  monitored: Schema.optional(
    BooleanOperator.annotate({ description: "Whether the series is monitored." }),
  ),
  qualityProfileId: Schema.optional(
    EqualityOperators(Schema.Number).annotate({ description: "Quality profile id." }),
  ),
  network: Schema.optional(
    TextOperators.annotate({ description: "Match the network (text operators)." }),
  ),
  genres: Schema.optional(
    TextOperators.annotate({
      description:
        "Match genres (set semantics), e.g. contains 'drama', in ['Drama'], nin ['Anime'].",
    }),
  ),
  year: Schema.optional(
    OrderedOperators(Schema.Number).annotate({ description: "Release year (range ops)." }),
  ),
})
type SeriesFilterValue = Schema.Schema.Type<typeof SeriesFilter>
const SeriesSort = Schema.Array(
  Schema.Struct({
    field: Schema.Literals(["title", "year", "added"]),
    order: Schema.optional(SortOrder),
  }),
)
type SeriesSortValue = Schema.Schema.Type<typeof SeriesSort>

const matchesSeries = (s: Series, f: SeriesFilterValue = {}) =>
  matchText(s.title, f.title) &&
  matchEquality(s.status, f.status) &&
  matchEquality(s.seriesType, f.seriesType) &&
  matchBoolean(s.monitored, f.monitored) &&
  matchEquality(s.qualityProfileId, f.qualityProfileId) &&
  matchText(s.network, f.network) &&
  matchTextArray(s.genres, f.genres) &&
  matchOrdered(s.year, f.year)

const seriesOrder = (sort: SeriesSortValue = []) =>
  Order.combineAll(
    (sort.length ? sort : [{ field: "title" as const }]).map((s) =>
      s.order === "desc" ? Order.flip(seriesOrders[s.field]) : seriesOrders[s.field],
    ),
  )

// The SDK `Episode` carries no heavy nested blocks, so the episode list needs no
// `include` — the summary keeps `overview` (no get_episode tool to recover it).
const EpisodeSummary = Episode.mapFields(
  Struct.pick([
    "id",
    "seriesId",
    "seasonNumber",
    "episodeNumber",
    "title",
    "airDate",
    "hasFile",
    "monitored",
    "overview",
  ]),
)
type EpisodeSummary = Schema.Schema.Type<typeof EpisodeSummary>

const toEpisodeSummary = (episode: Episode): EpisodeSummary => ({
  id: episode.id,
  seriesId: episode.seriesId,
  seasonNumber: episode.seasonNumber,
  episodeNumber: episode.episodeNumber,
  hasFile: episode.hasFile,
  monitored: episode.monitored,
  ...(Predicate.isNotUndefined(episode.title) && { title: episode.title }),
  ...(Predicate.isNotUndefined(episode.airDate) && { airDate: episode.airDate }),
  ...(Predicate.isNotUndefined(episode.overview) && { overview: episode.overview }),
})

const EpisodeFilter = Schema.Struct({
  "series.id": ScopeOperator(Schema.Number).annotate({
    description: "Series whose episodes to fetch (required; sent to Sonarr as seriesId).",
  }),
  "season.number": Schema.optional(
    ScopeOperator(Schema.Number).annotate({
      description: "Restrict to one season (sent to Sonarr as seasonNumber).",
    }),
  ),
  title: Schema.optional(
    TextOperators.annotate({ description: "Match the episode title (text operators)." }),
  ),
  monitored: Schema.optional(
    BooleanOperator.annotate({ description: "Whether the episode is monitored." }),
  ),
  hasFile: Schema.optional(BooleanOperator.annotate({ description: "Whether a file is present." })),
  missing: Schema.optional(
    Schema.Boolean.annotate({ description: "Convenience: monitored and without a file." }),
  ),
  airDate: Schema.optional(
    OrderedOperators(Schema.String).annotate({
      description: "Air date (UTC ISO) range operators.",
    }),
  ),
  hasAired: Schema.optional(
    Schema.Boolean.annotate({ description: "Convenience: air date is in the past." }),
  ),
})
type EpisodeFilterValue = Schema.Schema.Type<typeof EpisodeFilter>
const EpisodeSort = Schema.Array(
  Schema.Struct({
    field: Schema.Literals(["episode", "airDate"]),
    order: Schema.optional(SortOrder),
  }),
)
type EpisodeSortValue = Schema.Schema.Type<typeof EpisodeSort>

const episodeAired = (episode: Episode) =>
  Predicate.isNotNullish(episode.airDateUtc) && isPast(parseISO(episode.airDateUtc))

// `series.id`/`season.number` scope the Sonarr fetch, so they're applied
// server-side, not here — this narrows the fetched episodes by the remaining fields.
const matchesEpisode = (episode: Episode, f: EpisodeFilterValue) =>
  matchText(episode.title, f.title) &&
  matchBoolean(episode.monitored, f.monitored) &&
  matchBoolean(episode.hasFile, f.hasFile) &&
  (Predicate.isUndefined(f.missing) || f.missing === (episode.monitored && !episode.hasFile)) &&
  matchOrdered(episode.airDateUtc, f.airDate) &&
  (Predicate.isUndefined(f.hasAired) || f.hasAired === episodeAired(episode))

const byEpisodeNumber: Order.Order<Episode> = Order.combine(
  Order.mapInput(Order.Number, (episode: Episode) => episode.seasonNumber),
  Order.mapInput(Order.Number, (episode: Episode) => episode.episodeNumber),
)
// Sort by UTC air date, nulls last regardless of direction.
const byAirDate =
  (order: "asc" | "desc"): Order.Order<Episode> =>
  (x, y) => {
    const ax = x.airDateUtc
    const ay = y.airDateUtc
    if (Predicate.isNullish(ax) || Predicate.isNullish(ay)) {
      // false (present) sorts before true (absent), so nulls land last.
      return Order.Boolean(Predicate.isNullish(ax), Predicate.isNullish(ay))
    }
    return order === "asc" ? Order.String(ax, ay) : Order.String(ay, ax)
  }

const episodeFieldOrder = (
  field: "episode" | "airDate",
  order: "asc" | "desc",
): Order.Order<Episode> =>
  field === "airDate"
    ? byAirDate(order)
    : order === "desc"
      ? Order.flip(byEpisodeNumber)
      : byEpisodeNumber

const episodeOrder = (sort: EpisodeSortValue = []) =>
  Order.combineAll(
    (sort.length ? sort : [{ field: "episode" as const }]).map((s) =>
      episodeFieldOrder(s.field, s.order ?? "asc"),
    ),
  )

const GetSystemStatus = Tool.make("get_system_status", {
  description:
    "Get the Sonarr instance status — version, runtime, OS, database, and authentication info.",
  success: SystemStatus,
  failure: ToolError,
}).annotateMerge(readonlyHints)

const ListSeries = Tool.make("list_series", {
  description:
    "List series as lean summaries (including statistics and ratings); filter, sort, " +
    "and paginate (opaque cursor). Call get_series for the full per-season breakdown (seasons[]).",
  parameters: Schema.Struct({
    filter: Schema.optional(SeriesFilter),
    sort: Schema.optional(SeriesSort),
    page: Schema.optional(PageInput),
  }),
  success: CursorPage(SeriesSummary),
  failure: ToolError,
}).annotateMerge(readonlyHints)

const GetSeries = Tool.make("get_series", {
  description: "Get a single series by its Sonarr id.",
  parameters: Schema.Struct({ seriesId: Schema.Number }),
  success: Series,
  failure: ToolError,
}).annotateMerge(readonlyHints)

const ListEpisodes = Tool.make("list_episodes", {
  description:
    "List episodes for a series (optionally one season) as lean summaries; filter, sort, " +
    "and paginate (opaque cursor). filter['series.id'] is required and scopes the Sonarr " +
    "fetch (with optional filter['season.number']); the remaining filters narrow the " +
    "fetched episodes client-side.",
  parameters: Schema.Struct({
    filter: EpisodeFilter,
    sort: Schema.optional(EpisodeSort),
    page: Schema.optional(PageInput),
  }),
  success: CursorPage(EpisodeSummary),
  failure: ToolError,
}).annotateMerge(readonlyHints)

const ListQualityProfiles = Tool.make("list_quality_profiles", {
  description: "List Sonarr quality profiles.",
  success: ListResult(QualityProfile),
  failure: ToolError,
}).annotateMerge(readonlyHints)

const ListTags = Tool.make("list_tags", {
  description: "List Sonarr tags.",
  success: ListResult(Tag),
  failure: ToolError,
}).annotateMerge(readonlyHints)

const CreateTag = Tool.make("create_tag", {
  description: "Create a tag with the given label.",
  parameters: Schema.Struct({ label: Schema.String }),
  success: Tag,
  failure: ToolError,
}).annotateMerge(writeHints)

const DeleteTag = Tool.make("delete_tag", {
  description: "Delete a tag by its id.",
  parameters: Schema.Struct({ tagId: Schema.Number }),
  success: DeletedResource,
  failure: ToolError,
}).annotateMerge(destructiveHints)

const ListHealth = Tool.make("list_health", {
  description: "List active Sonarr health-check messages.",
  success: ListResult(Health),
  failure: ToolError,
}).annotateMerge(readonlyHints)

const ListDiskSpace = Tool.make("list_disk_space", {
  description: "List free and total disk space for Sonarr-visible mounts.",
  success: ListResult(DiskSpace),
  failure: ToolError,
}).annotateMerge(readonlyHints)

export const SonarrToolkit = Toolkit.make(
  GetSystemStatus,
  ListSeries,
  GetSeries,
  ListEpisodes,
  ListQualityProfiles,
  ListTags,
  CreateTag,
  DeleteTag,
  ListHealth,
  ListDiskSpace,
)

// Handlers in isolation: call the Sonarr client and map `SonarrError` to the
// tool-error shape. Exported so unit tests can drive them directly.

/** Run a Sonarr operation, surfacing its `SonarrError` as the tool-error shape. */
const handle = <A>(effect: Effect.Effect<A, SonarrError>) =>
  effect.pipe(Effect.mapError(toToolError))

/**
 * Run a Sonarr list operation, wrapping the array as `{ items }` so the tool's
 * structured output is a JSON object — MCP rejects a bare array there.
 */
const handleList = <A>(effect: Effect.Effect<ReadonlyArray<A>, SonarrError>) =>
  handle(effect).pipe(Effect.map((items) => ({ items })))

export interface SeriesListArguments {
  readonly filter?: SeriesFilterValue | undefined
  readonly sort?: SeriesSortValue | undefined
  readonly page?: PageInputValue | undefined
}

export interface EpisodeListArguments {
  readonly filter: EpisodeFilterValue
  readonly sort?: EpisodeSortValue | undefined
  readonly page?: PageInputValue | undefined
}

export const getSystemStatus = (sonarr: SonarrService) => handle(sonarr.system.getStatus)

export const listSeries = (sonarr: SonarrService, p: SeriesListArguments = {}) =>
  decodeCursor(p.page?.cursor).pipe(
    Effect.flatMap((offset) =>
      handle(sonarr.series.list).pipe(
        Effect.map((all) => {
          const filtered = all.filter((s) => matchesSeries(s, p.filter))
          const sorted = filtered.toSorted(seriesOrder(p.sort))
          return pageByCursor(sorted, offset, p.page?.size, toSeriesSummary)
        }),
      ),
    ),
  )

export const getSeries = (sonarr: SonarrService, seriesId: number) =>
  handle(sonarr.series.get(seriesId))

export const listEpisodes = (sonarr: SonarrService, p: EpisodeListArguments) =>
  decodeCursor(p.page?.cursor).pipe(
    Effect.flatMap((offset) =>
      handle(
        sonarr.episode.list({
          seriesId: p.filter["series.id"].eq,
          seasonNumber: p.filter["season.number"]?.eq,
        }),
      ).pipe(
        Effect.map((all) => {
          const filtered = all.filter((episode) => matchesEpisode(episode, p.filter))
          const sorted = filtered.toSorted(episodeOrder(p.sort))
          return pageByCursor(sorted, offset, p.page?.size, toEpisodeSummary)
        }),
      ),
    ),
  )

export const listQualityProfiles = (sonarr: SonarrService) => handleList(sonarr.qualityProfile.list)

export const listTags = (sonarr: SonarrService) => handleList(sonarr.tag.list)

export const createTag = (sonarr: SonarrService, label: string) => handle(sonarr.tag.create(label))

export const deleteTag = (sonarr: SonarrService, id: number) =>
  handle(sonarr.tag.delete(id).pipe(Effect.as({ id })))

export const listHealth = (sonarr: SonarrService) => handleList(sonarr.health.list)

export const listDiskSpace = (sonarr: SonarrService) => handleList(sonarr.diskSpace.list)

/** Toolkit handlers, reading the Sonarr client from context. */
export const SonarrToolkitLive = SonarrToolkit.toLayer(
  Effect.gen(function* () {
    const sonarr = yield* Sonarr
    return {
      get_system_status: () => getSystemStatus(sonarr),
      list_series: (parameters) => listSeries(sonarr, parameters),
      get_series: ({ seriesId }) => getSeries(sonarr, seriesId),
      list_episodes: (parameters) => listEpisodes(sonarr, parameters),
      list_quality_profiles: () => listQualityProfiles(sonarr),
      list_tags: () => listTags(sonarr),
      create_tag: ({ label }) => createTag(sonarr, label),
      delete_tag: ({ tagId }) => deleteTag(sonarr, tagId),
      list_health: () => listHealth(sonarr),
      list_disk_space: () => listDiskSpace(sonarr),
    }
  }),
)
