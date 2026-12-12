import {
  Language,
  Movie,
  MovieLookup,
  QualityProfile,
  QualityProfileInput,
  QualityProfilePatch,
  QueueItem,
  Radarr,
  type RadarrService,
  Release,
  RootFolder,
  SystemStatus,
} from "@trugamr/radarr/effect"
import {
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
  sortBy,
  text,
  textSet,
  ToolError,
} from "@trugamr/mcp-kit"
import { Effect, Function, Order, Predicate, Schema, Struct } from "effect"
import { Tool, Toolkit } from "effect/ai"

/**
 * Acknowledgement returned by a grab. `accepted: true` marks that Radarr took the
 * release — not that the download started; `list_queue` confirms that. Echoes the keys
 * grabbed, plus the optional title.
 */
const GrabResult = Schema.Struct({
  accepted: Schema.Boolean,
  guid: Schema.String,
  indexerId: Schema.Number,
  title: Schema.optional(Schema.String),
})

// `openWorld` marks the tools that reach beyond the configured Radarr instance:
// indexers (search, grab), the metadata provider (lookup, add).
const readonlyHints = hints({ readonly: true, destructive: false })
const searchHints = hints({ readonly: true, destructive: false, openWorld: true })
const grabHints = hints({ readonly: false, destructive: false, openWorld: true })
const addHints = hints({ readonly: false, destructive: false, openWorld: true })
const removeHints = hints({ readonly: false, destructive: true })
// A delete removes a resource Radarr (and the movies referencing it) may depend on.
const writeHints = hints({ readonly: false, destructive: false })
const deleteHints = hints({ readonly: false, destructive: true })

// ---- movie ----------------------------------------------------------------

// Lean list projection: drop the heavy/low-signal fields (overview, sortTitle,
// titleSlug, certification, tags, runtime, …) and keep what identifies and
// ranks a movie. Derived from the SDK `Movie` so field types track the source.
const MovieSummary = Movie.mapFields(
  Struct.pick([
    "id",
    "title",
    "year",
    "status",
    "monitored",
    "tmdbId",
    "imdbId",
    "qualityProfileId",
    "hasFile",
    "studio",
    "genres",
    "path",
    "sizeOnDisk",
  ]),
)
type MovieSummary = Schema.Schema.Type<typeof MovieSummary>

const toMovieSummary = (m: Movie): MovieSummary => ({
  id: m.id,
  title: m.title,
  year: m.year,
  status: m.status,
  monitored: m.monitored,
  tmdbId: m.tmdbId,
  qualityProfileId: m.qualityProfileId,
  hasFile: m.hasFile,
  ...(Predicate.isNotUndefined(m.imdbId) && { imdbId: m.imdbId }),
  ...(Predicate.isNotUndefined(m.studio) && { studio: m.studio }),
  ...(Predicate.isNotUndefined(m.genres) && { genres: m.genres }),
  ...(Predicate.isNotUndefined(m.path) && { path: m.path }),
  ...(Predicate.isNotUndefined(m.sizeOnDisk) && { sizeOnDisk: m.sizeOnDisk }),
})

const movieQuery = listQuery<Movie>()({
  filter: {
    title: text((m: Movie) => m.title, "Match the movie title (text operators)."),
    status: equals(
      Schema.String,
      (m: Movie) => m.status,
      "announced | inCinemas | released | deleted",
    ),
    monitored: flag((m: Movie) => m.monitored, "Whether the movie is monitored."),
    hasFile: flag((m: Movie) => m.hasFile, "Whether a movie file is present."),
    qualityProfileId: equals(
      Schema.Number,
      (m: Movie) => m.qualityProfileId,
      "Quality profile id.",
    ),
    studio: text((m: Movie) => m.studio, "Match the studio (text operators)."),
    genres: textSet(
      (m: Movie) => m.genres,
      "Match genres (set semantics), e.g. contains 'drama', in ['Drama'], nin ['Anime'].",
    ),
    year: range(Schema.Number, (m: Movie) => m.year, "Release year (range ops)."),
  },
  sort: {
    title: sortBy(Order.mapInput(Order.String, (m: Movie) => m.title.toLowerCase())),
    year: sortBy(Order.mapInput(Order.Number, (m: Movie) => m.year)),
    added: sortBy(Order.mapInput(Order.String, (m: Movie) => m.added)), // ISO 8601 sorts chronologically
  },
  defaultSort: [{ field: "title" }],
})

// ---- movie lookup / profiles / root folders -------------------------------

// Lean lookup candidate: identity plus the tmdbId an add needs, and the context to
// pick the right title and decide whether to add it. `status` (released/announced/
// inCinemas) and `runtime` inform the add decision and disambiguate same-title hits.
// `id` is present only for a movie already in the library (its library id); a missing
// id marks a candidate not added yet.
const MovieLookupSummary = MovieLookup.mapFields(
  Struct.pick([
    "id",
    "tmdbId",
    "title",
    "year",
    "status",
    "runtime",
    "overview",
    "imdbId",
    "studio",
    "genres",
  ]),
)
type MovieLookupSummary = Schema.Schema.Type<typeof MovieLookupSummary>

const toMovieLookupSummary = (m: MovieLookup): MovieLookupSummary => ({
  tmdbId: m.tmdbId,
  title: m.title,
  year: m.year,
  ...(Predicate.isNotUndefined(m.id) && { id: m.id }),
  ...(Predicate.isNotUndefined(m.status) && { status: m.status }),
  ...(Predicate.isNotUndefined(m.runtime) && { runtime: m.runtime }),
  ...(Predicate.isNotUndefined(m.overview) && { overview: m.overview }),
  ...(Predicate.isNotUndefined(m.imdbId) && { imdbId: m.imdbId }),
  ...(Predicate.isNotUndefined(m.studio) && { studio: m.studio }),
  ...(Predicate.isNotUndefined(m.genres) && { genres: m.genres }),
})

// Just id + name — enough to pick a profile for an add. The quality list it allows is
// dropped; codec (HEVC/x265) isn't a profile concept, so the name carries the signal.
const QualityProfileSummary = QualityProfile.mapFields(Struct.pick(["id", "name"]))
type QualityProfileSummary = Schema.Schema.Type<typeof QualityProfileSummary>

const toQualityProfileSummary = (p: QualityProfile): QualityProfileSummary => ({
  id: p.id,
  name: p.name,
})

// ---- release --------------------------------------------------------------

// Codec (HEVC/x265) isn't a structured Radarr field — it's in the title — so a
// caller filters it via `filter.title.contains`. Resolution and quality name come
// from the nested `quality`; missing numerics sort as 0.
const resolutionOf = (r: Release) => r.quality?.quality.resolution
const qualityNameOf = (r: Release) => r.quality?.quality.name

// Missing numerics sort as 0. With no sort given, Radarr's own ranking
// (releaseWeight) stands, so there's no defaultSort; an unordered entry sorts desc.
const releaseQuery = listQuery<Release>()({
  filter: {
    title: text(
      (r: Release) => r.title,
      "Match the release title — codec lives here, e.g. contains 'hevc' or 'x265'.",
    ),
    protocol: equals(Schema.String, (r: Release) => r.protocol, "torrent | usenet"),
    resolution: range(Schema.Number, resolutionOf, "Vertical resolution, e.g. 1080 (range ops)."),
    quality: text(qualityNameOf, "Match the quality name, e.g. 'Bluray-1080p' (text operators)."),
    indexer: text((r: Release) => r.indexer, "Match the indexer name (text operators)."),
    releaseGroup: text((r: Release) => r.releaseGroup, "Match the release group (text operators)."),
    seeders: range(Schema.Number, (r: Release) => r.seeders, "Torrent seeders (range ops)."),
    size: range(Schema.Number, (r: Release) => r.size, "Size in bytes (range ops)."),
    age: range(Schema.Number, (r: Release) => r.age, "Age in days (range ops)."),
    customFormatScore: range(
      Schema.Number,
      (r: Release) => r.customFormatScore,
      "Custom-format score (range ops).",
    ),
    approved: flag(
      (r: Release) => r.approved ?? false,
      "Whether Radarr approved the release (passed its filters).",
    ),
  },
  sort: {
    seeders: sortBy(Order.mapInput(Order.Number, (r: Release) => r.seeders ?? 0)),
    size: sortBy(Order.mapInput(Order.Number, (r: Release) => r.size ?? 0)),
    age: sortBy(Order.mapInput(Order.Number, (r: Release) => r.age ?? 0)),
    customFormatScore: sortBy(
      Order.mapInput(Order.Number, (r: Release) => r.customFormatScore ?? 0),
    ),
    resolution: sortBy(Order.mapInput(Order.Number, (r: Release) => resolutionOf(r) ?? 0)),
  },
  defaultDirection: "desc",
})

// ---- queue ----------------------------------------------------------------

// With no sort given, the queue keeps Radarr's order.
const queueQuery = listQuery<QueueItem>()({
  filter: {
    id: equals(Schema.Number, (q: QueueItem) => q.id, "The queue record's own id."),
    movieId: equals(Schema.Number, (q: QueueItem) => q.movieId, "Scope to one movie's downloads."),
    downloadId: equals(
      Schema.String,
      (q: QueueItem) => q.downloadId,
      "The download client's id (torrent hash / nzb id) — stable across polls and into history.",
    ),
    status: equals(
      Schema.String,
      (q: QueueItem) => q.status,
      "queued | downloading | paused | completed | …",
    ),
    trackedDownloadState: equals(
      Schema.String,
      (q: QueueItem) => q.trackedDownloadState,
      "downloading | importPending | imported | …",
    ),
    protocol: equals(Schema.String, (q: QueueItem) => q.protocol, "torrent | usenet"),
    title: text((q: QueueItem) => q.title, "Match the queued release title (text operators)."),
  },
  sort: {
    title: sortBy(Order.mapInput(Order.String, (q: QueueItem) => (q.title ?? "").toLowerCase())),
    size: sortBy(Order.mapInput(Order.Number, (q: QueueItem) => q.size ?? 0)),
    sizeleft: sortBy(Order.mapInput(Order.Number, (q: QueueItem) => q.sizeleft ?? 0)),
  },
})

// ---- tools ----------------------------------------------------------------

const GetSystemStatus = Tool.make("get_system_status", {
  description:
    "Get the Radarr instance status — version, runtime, OS, database, and authentication info.",
  success: SystemStatus,
  failure: ToolError,
}).annotateMerge(readonlyHints)

const ListMovies = Tool.make("list_movies", {
  description:
    "List movies in the Radarr library as lean summaries; filter, sort, and paginate (opaque " +
    "cursor). Use this to resolve a movie title to its Radarr movie id before searching for " +
    "releases — Radarr can only search for a movie already in the library.",
  parameters: Schema.Struct({
    filter: Schema.optional(movieQuery.filter),
    sort: Schema.optional(movieQuery.sort),
    page: Schema.optional(PageInput),
  }),
  success: CursorPage(MovieSummary),
  failure: ToolError,
}).annotateMerge(readonlyHints)

const SearchReleases = Tool.make("search_releases", {
  description:
    "Run an interactive indexer search for a movie already in the library, then filter, sort, and " +
    "paginate the candidates. Slow — it queries the configured indexers live. Each result carries " +
    "its guid + indexerId; pass those to grab_release to grab one. Codec (HEVC/x265) lives in the " +
    "title, so filter it via filter.title.contains; resolution comes from filter.resolution. " +
    "Default order is Radarr's own ranking unless you pass sort.",
  parameters: Schema.Struct({
    movieId: Schema.Number,
    filter: Schema.optional(releaseQuery.filter),
    sort: Schema.optional(releaseQuery.sort),
    page: Schema.optional(PageInput),
  }),
  success: CursorPage(Release),
  failure: ToolError,
}).annotateMerge(searchHints)

const GrabRelease = Tool.make("grab_release", {
  description:
    "Grab a release found by search_releases (identified by its guid + indexerId) and hand it to " +
    "the download client. Returns immediately with accepted: true — an acknowledgement, NOT " +
    "confirmation that the download started. To confirm, poll list_queue filtered by the movieId " +
    "you searched, find the new record, then track it by its downloadId (filter.downloadId) and " +
    "watch status / trackedDownloadState.",
  parameters: Schema.Struct({
    guid: Schema.String,
    indexerId: Schema.Number,
    title: Schema.optional(
      Schema.String.annotate({
        description: "The release title, echoed back in the acknowledgement. Optional.",
      }),
    ),
  }),
  success: GrabResult,
  failure: ToolError,
}).annotateMerge(grabHints)

const ListQueue = Tool.make("list_queue", {
  description:
    "List the Radarr download queue — grabs in flight on the download client; filter, sort, and " +
    "paginate. Use after grab_release to confirm a download started.",
  parameters: Schema.Struct({
    filter: Schema.optional(queueQuery.filter),
    sort: Schema.optional(queueQuery.sort),
    page: Schema.optional(PageInput),
  }),
  success: CursorPage(QueueItem),
  failure: ToolError,
}).annotateMerge(readonlyHints)

const LookupMovie = Tool.make("lookup_movie", {
  description:
    "Search the metadata provider for a movie to add to the library, by a free-text term " +
    "(title, year, imdb, or tmdb). Returns candidates carrying their tmdbId; an item with no id " +
    "isn't in the library yet, while a present id is its existing library movie id. Pass the " +
    "chosen tmdbId to add_movie. Slow — it queries an external metadata provider.",
  parameters: Schema.Struct({ term: Schema.String }),
  success: ListResult(MovieLookupSummary),
  failure: ToolError,
}).annotateMerge(searchHints)

const AddMovie = Tool.make("add_movie", {
  description:
    "Add a movie to the library by its tmdbId (from lookup_movie), under a quality profile " +
    "(list_quality_profiles) and root folder (list_root_folders). This does NOT start a release " +
    "search — to get a file, follow up with search_releases then grab_release, filtering codec " +
    "(HEVC/x265) and resolution there. Returns the added movie.",
  parameters: Schema.Struct({
    tmdbId: Schema.Number,
    qualityProfileId: Schema.Number,
    rootFolderPath: Schema.String,
    monitored: Schema.optional(
      Schema.Boolean.annotate({
        description:
          "Whether Radarr monitors the movie for releases. Defaults to true (monitored) when omitted.",
      }),
    ),
    minimumAvailability: Schema.optional(
      Schema.String.annotate({
        description:
          'Earliest point Radarr treats the movie as available to search: "tba", "announced", ' +
          '"inCinemas", or "released". Defaults to "released" when omitted.',
      }),
    ),
  }),
  success: MovieSummary,
  failure: ToolError,
}).annotateMerge(addHints)

const RemoveMovie = Tool.make("remove_movie", {
  description: "Remove a movie from the library by its Radarr movie id. Echoes the removed id.",
  parameters: Schema.Struct({
    id: Schema.Number,
    deleteFiles: Schema.optional(
      Schema.Boolean.annotate({
        description:
          "Whether to also delete the movie's files on disk. Defaults to false (keep the files) when omitted.",
      }),
    ),
    addImportListExclusion: Schema.optional(
      Schema.Boolean.annotate({
        description:
          "Whether to add an import list exclusion so a list doesn't re-add the movie. Defaults to false when omitted.",
      }),
    ),
  }),
  success: DeletedResource,
  failure: ToolError,
}).annotateMerge(removeHints)

const ListQualityProfiles = Tool.make("list_quality_profiles", {
  description:
    "List the Radarr quality profiles (id + name) to pick one for add_movie. Note HEVC/x265 " +
    "isn't a profile field — codec is chosen at grab time via the release title.",
  success: ListResult(QualityProfileSummary),
  failure: ToolError,
}).annotateMerge(readonlyHints)

const GetQualityProfile = Tool.make("get_quality_profile", {
  description:
    "Get one Radarr quality profile in full by id — its quality items tree, cutoff, format-score " +
    "rules, and language. Returns enough to clone, adjust, and re-send via create_quality_profile " +
    "or update_quality_profile.",
  parameters: Schema.Struct({ id: Schema.Number }),
  success: QualityProfile,
  failure: ToolError,
}).annotateMerge(readonlyHints)

const CreateQualityProfile = Tool.make("create_quality_profile", {
  description:
    "Create a quality profile. There is no schema endpoint, so build `profile` by cloning an " +
    "existing one (get_quality_profile), dropping its id, and adjusting fields. `cutoff` must be " +
    "the id of an allowed item; `language` comes from list_languages and each " +
    "`formatItems[].format` from list_custom_formats. Returns the created profile.",
  parameters: Schema.Struct({ profile: QualityProfileInput }),
  success: QualityProfile,
  failure: ToolError,
}).annotateMerge(writeHints)

const UpdateQualityProfile = Tool.make("update_quality_profile", {
  description:
    "Update a quality profile by id. Put only the fields to change in `profile`; unspecified " +
    "fields keep their current values. Array fields (items, formatItems) replace wholesale when " +
    "given. Returns the updated profile.",
  parameters: Schema.Struct({ id: Schema.Number, profile: QualityProfilePatch }),
  success: QualityProfile,
  failure: ToolError,
}).annotateMerge(writeHints)

const DeleteQualityProfile = Tool.make("delete_quality_profile", {
  description:
    "Delete a quality profile by id. Movies using it must be moved to another profile first, or " +
    "Radarr rejects the delete. Echoes the deleted id.",
  parameters: Schema.Struct({ id: Schema.Number }),
  success: DeletedResource,
  failure: ToolError,
}).annotateMerge(deleteHints)

const ListLanguages = Tool.make("list_languages", {
  description:
    "List Radarr's available languages (id + name). Use an id to set a quality profile's language " +
    "via create_quality_profile or update_quality_profile.",
  success: ListResult(Language),
  failure: ToolError,
}).annotateMerge(readonlyHints)

const ListRootFolders = Tool.make("list_root_folders", {
  description:
    "List the configured Radarr root folders and their free space, to pick a rootFolderPath for " +
    "add_movie.",
  success: ListResult(RootFolder),
  failure: ToolError,
}).annotateMerge(readonlyHints)

export const RadarrToolkit = Toolkit.make(
  GetSystemStatus,
  ListMovies,
  LookupMovie,
  AddMovie,
  RemoveMovie,
  SearchReleases,
  GrabRelease,
  ListQueue,
  ListQualityProfiles,
  GetQualityProfile,
  CreateQualityProfile,
  UpdateQualityProfile,
  DeleteQualityProfile,
  ListLanguages,
  ListRootFolders,
)

// Handlers in isolation, exported so unit tests can drive them directly.

export type MovieListArguments = Tool.Parameters<typeof ListMovies>
export type ReleaseSearchArguments = Tool.Parameters<typeof SearchReleases>
export type QueueListArguments = Tool.Parameters<typeof ListQueue>
export type GrabArguments = Tool.Parameters<typeof GrabRelease>
export type MovieAddArguments = Tool.Parameters<typeof AddMovie>
export type MovieRemoveArguments = Tool.Parameters<typeof RemoveMovie>
export type QualityProfileUpdateArguments = Tool.Parameters<typeof UpdateQualityProfile>

export const getSystemStatus = (radarr: RadarrService) => handle(radarr.system.getStatus)

export const listMovies = (radarr: RadarrService, parameters: MovieListArguments = {}) =>
  handle(movieQuery.run(radarr.movie.list, parameters, toMovieSummary))

export const lookupMovie = (radarr: RadarrService, term: string) =>
  handleList(radarr.movie.lookup(term), toMovieLookupSummary)

/** Add a movie by tmdbId and project the created movie to a lean summary. */
export const addMovie = (radarr: RadarrService, input: MovieAddArguments) =>
  handle(radarr.movie.add(input).pipe(Effect.map(toMovieSummary)))

/** Remove a movie, echoing the id back since the SDK call is void. */
export const removeMovie = (radarr: RadarrService, input: MovieRemoveArguments) =>
  handle(
    radarr.movie
      .remove(input.id, {
        deleteFiles: input.deleteFiles,
        addImportListExclusion: input.addImportListExclusion,
      })
      .pipe(Effect.as({ id: input.id })),
  )

export const listQualityProfiles = (radarr: RadarrService) =>
  handleList(radarr.qualityProfile.list, toQualityProfileSummary)

export const getQualityProfile = (radarr: RadarrService, id: number) =>
  handle(radarr.qualityProfile.get(id))

export const createQualityProfile = (radarr: RadarrService, profile: QualityProfileInput) =>
  handle(radarr.qualityProfile.create(profile))

export const updateQualityProfile = (radarr: RadarrService, input: QualityProfileUpdateArguments) =>
  handle(radarr.qualityProfile.update(input.id, input.profile))

/** Delete a quality profile, echoing the id back since the SDK call is void. */
export const deleteQualityProfile = (radarr: RadarrService, id: number) =>
  handle(radarr.qualityProfile.remove(id).pipe(Effect.as({ id })))

export const listLanguages = (radarr: RadarrService) => handleList(radarr.language.list)

export const listRootFolders = (radarr: RadarrService) => handleList(radarr.rootFolder.list)

export const searchReleases = (radarr: RadarrService, parameters: ReleaseSearchArguments) =>
  handle(releaseQuery.run(radarr.release.search(parameters.movieId), parameters, Function.identity))

/**
 * Grab a release. The SDK call is void (Radarr 201s empty), so this returns an
 * acknowledgement — `accepted: true` plus the grabbed keys — not a confirmation that
 * the download started. The caller confirms by polling `list_queue`.
 */
export const grabRelease = (radarr: RadarrService, input: GrabArguments) => {
  const acknowledgement = {
    accepted: true,
    guid: input.guid,
    indexerId: input.indexerId,
    ...(Predicate.isNotUndefined(input.title) && { title: input.title }),
  }
  return handle(
    radarr.release
      .grab({ guid: input.guid, indexerId: input.indexerId })
      .pipe(Effect.as(acknowledgement)),
  )
}

export const listQueue = (radarr: RadarrService, parameters: QueueListArguments = {}) =>
  handle(
    queueQuery.run(
      Effect.map(radarr.queue.list, (page) => page.records),
      parameters,
      Function.identity,
    ),
  )

/** Toolkit handlers, reading the Radarr client from context. */
export const RadarrToolkitLive = RadarrToolkit.toLayer(
  Effect.gen(function* () {
    const radarr = yield* Radarr
    return {
      get_system_status: () => getSystemStatus(radarr),
      list_movies: (parameters) => listMovies(radarr, parameters),
      lookup_movie: ({ term }) => lookupMovie(radarr, term),
      add_movie: (input) => addMovie(radarr, input),
      remove_movie: (input) => removeMovie(radarr, input),
      search_releases: (parameters) => searchReleases(radarr, parameters),
      grab_release: (input) => grabRelease(radarr, input),
      list_queue: (parameters) => listQueue(radarr, parameters),
      list_quality_profiles: () => listQualityProfiles(radarr),
      get_quality_profile: ({ id }) => getQualityProfile(radarr, id),
      create_quality_profile: ({ profile }) => createQualityProfile(radarr, profile),
      update_quality_profile: (input) => updateQualityProfile(radarr, input),
      delete_quality_profile: ({ id }) => deleteQualityProfile(radarr, id),
      list_languages: () => listLanguages(radarr),
      list_root_folders: () => listRootFolders(radarr),
    }
  }),
)
