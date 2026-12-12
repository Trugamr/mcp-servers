import {
  DiskSpace,
  Episode,
  Health,
  QualityProfile,
  Series,
  Sonarr,
  type SonarrService,
  SystemStatus,
  Tag,
} from "@trugamr/sonarr/effect"
import {
  check,
  CursorPage,
  DeletedResource,
  equals,
  flag,
  handle,
  handleList,
  hints,
  ListResult,
  listQuery,
  PageInput,
  range,
  requiredScope,
  scope,
  type Sort,
  sortBy,
  text,
  textSet,
  ToolError,
} from "@trugamr/mcp-kit"
import { isPast, parseISO } from "date-fns"
import { Effect, Order, Predicate, Schema, Struct } from "effect"
import { Tool, Toolkit } from "effect/ai"

export type { TextOperatorsValue } from "@trugamr/mcp-kit"

// Every call reaches the one configured Sonarr instance, so no tool is open-world.
const readonlyHints = hints({ readonly: true, destructive: false })
const writeHints = hints({ readonly: false, destructive: false })
const destructiveHints = hints({ readonly: false, destructive: true })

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

const seriesQuery = listQuery<Series>()({
  filter: {
    title: text((s: Series) => s.title, "Match the series title (text operators)."),
    status: equals(
      Schema.String,
      (s: Series) => s.status,
      "continuing | ended | upcoming | deleted",
    ),
    seriesType: equals(Schema.String, (s: Series) => s.seriesType, "standard | daily | anime"),
    monitored: flag((s: Series) => s.monitored, "Whether the series is monitored."),
    qualityProfileId: equals(
      Schema.Number,
      (s: Series) => s.qualityProfileId,
      "Quality profile id.",
    ),
    network: text((s: Series) => s.network, "Match the network (text operators)."),
    genres: textSet(
      (s: Series) => s.genres,
      "Match genres (set semantics), e.g. contains 'drama', in ['Drama'], nin ['Anime'].",
    ),
    year: range(Schema.Number, (s: Series) => s.year, "Release year (range ops)."),
  },
  sort: {
    title: sortBy(Order.mapInput(Order.String, (s: Series) => s.title.toLowerCase())),
    year: sortBy(Order.mapInput(Order.Number, (s: Series) => s.year)),
    added: sortBy(Order.mapInput(Order.String, (s: Series) => s.added)), // ISO 8601 sorts chronologically
  },
  defaultSort: [{ field: "title" }],
})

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

const episodeAired = (episode: Episode) =>
  Predicate.isNotNullish(episode.airDateUtc) && isPast(parseISO(episode.airDateUtc))

const byEpisodeNumber: Order.Order<Episode> = Order.combine(
  Order.mapInput(Order.Number, (episode: Episode) => episode.seasonNumber),
  Order.mapInput(Order.Number, (episode: Episode) => episode.episodeNumber),
)
// Sort by UTC air date, nulls last regardless of direction.
const byAirDate: Sort<Episode> = (direction) => (x, y) => {
  const ax = x.airDateUtc
  const ay = y.airDateUtc
  if (Predicate.isNullish(ax) || Predicate.isNullish(ay)) {
    // false (present) sorts before true (absent), so nulls land last.
    return Order.Boolean(Predicate.isNullish(ax), Predicate.isNullish(ay))
  }
  return direction === "asc" ? Order.String(ax, ay) : Order.String(ay, ax)
}

// `series.id` / `season.number` scope the Sonarr fetch (sent as query params), so
// they're applied upstream; the remaining fields narrow the fetched episodes.
const episodeQuery = listQuery<Episode>()({
  filter: {
    "series.id": requiredScope(
      Schema.Number,
      "Series whose episodes to fetch (required; sent to Sonarr as seriesId).",
    ),
    "season.number": scope(
      Schema.Number,
      "Restrict to one season (sent to Sonarr as seasonNumber).",
    ),
    title: text((episode: Episode) => episode.title, "Match the episode title (text operators)."),
    monitored: flag((episode: Episode) => episode.monitored, "Whether the episode is monitored."),
    hasFile: flag((episode: Episode) => episode.hasFile, "Whether a file is present."),
    missing: check(
      Schema.Boolean,
      "Convenience: monitored and without a file.",
      (episode: Episode, value) => value === (episode.monitored && !episode.hasFile),
    ),
    airDate: range(
      Schema.String,
      (episode: Episode) => episode.airDateUtc,
      "Air date (UTC ISO) range operators.",
    ),
    hasAired: check(
      Schema.Boolean,
      "Convenience: air date is in the past.",
      (episode: Episode, value) => value === episodeAired(episode),
    ),
  },
  sort: { episode: sortBy(byEpisodeNumber), airDate: byAirDate },
  defaultSort: [{ field: "episode" }],
})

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
    filter: Schema.optional(seriesQuery.filter),
    sort: Schema.optional(seriesQuery.sort),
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
    filter: episodeQuery.filter,
    sort: Schema.optional(episodeQuery.sort),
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

// Handlers in isolation, exported so unit tests can drive them directly.

export type SeriesListArguments = Tool.Parameters<typeof ListSeries>
export type EpisodeListArguments = Tool.Parameters<typeof ListEpisodes>

export const getSystemStatus = (sonarr: SonarrService) => handle(sonarr.system.getStatus)

export const listSeries = (sonarr: SonarrService, parameters: SeriesListArguments = {}) =>
  handle(seriesQuery.run(sonarr.series.list, parameters, toSeriesSummary))

export const getSeries = (sonarr: SonarrService, seriesId: number) =>
  handle(sonarr.series.get(seriesId))

export const listEpisodes = (sonarr: SonarrService, parameters: EpisodeListArguments) =>
  handle(
    episodeQuery.run(
      sonarr.episode.list({
        seriesId: parameters.filter["series.id"].eq,
        seasonNumber: parameters.filter["season.number"]?.eq,
      }),
      parameters,
      toEpisodeSummary,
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
