import { Context, Effect, Layer, type Schema } from "effect"
import type { HttpClient } from "effect/http"
import { decodeConfig, type RadarrConfigInput } from "./config.js"
import type { RadarrError } from "./errors.js"
import { makeRadarrHttp, type RadarrHttp } from "./http.js"
import * as language from "./language.js"
import * as movie from "./movie.js"
import type { AddMovie, RemoveMovieOptions } from "./movie.js"
import * as qualityProfile from "./quality-profile.js"
import * as queue from "./queue.js"
import * as release from "./release.js"
import type { ReleaseGrab } from "./release.js"
import * as rootFolder from "./root-folder.js"
import type { Language } from "./schemas/language.js"
import type { Movie } from "./schemas/movie.js"
import type { MovieLookup } from "./schemas/movie-lookup.js"
import type {
  QualityProfile,
  QualityProfileInput,
  QualityProfilePatch,
} from "./schemas/quality-profile.js"
import type { QueuePage } from "./schemas/queue.js"
import type { Release } from "./schemas/release.js"
import type { RootFolder } from "./schemas/root-folder.js"
import type { SystemStatus } from "./schemas/system-status.js"
import { getStatus } from "./system.js"

/** The Radarr v3 API surface — operations grouped by resource. */
export interface RadarrV3Api {
  readonly system: {
    readonly getStatus: Effect.Effect<SystemStatus, RadarrError>
  }
  readonly movie: {
    readonly list: Effect.Effect<ReadonlyArray<Movie>, RadarrError>
    readonly get: (id: number) => Effect.Effect<Movie, RadarrError>
    readonly lookup: (term: string) => Effect.Effect<ReadonlyArray<MovieLookup>, RadarrError>
    readonly add: (input: AddMovie) => Effect.Effect<Movie, RadarrError>
    readonly remove: (id: number, options?: RemoveMovieOptions) => Effect.Effect<void, RadarrError>
  }
  readonly release: {
    readonly search: (movieId: number) => Effect.Effect<ReadonlyArray<Release>, RadarrError>
    readonly grab: (body: ReleaseGrab) => Effect.Effect<void, RadarrError>
  }
  readonly queue: {
    readonly list: Effect.Effect<QueuePage, RadarrError>
  }
  readonly qualityProfile: {
    readonly list: Effect.Effect<ReadonlyArray<QualityProfile>, RadarrError>
    readonly get: (id: number) => Effect.Effect<QualityProfile, RadarrError>
    readonly create: (body: QualityProfileInput) => Effect.Effect<QualityProfile, RadarrError>
    readonly update: (
      id: number,
      patch: QualityProfilePatch,
    ) => Effect.Effect<QualityProfile, RadarrError>
    readonly remove: (id: number) => Effect.Effect<void, RadarrError>
  }
  readonly language: {
    readonly list: Effect.Effect<ReadonlyArray<Language>, RadarrError>
    readonly get: (id: number) => Effect.Effect<Language, RadarrError>
  }
  readonly rootFolder: {
    readonly list: Effect.Effect<ReadonlyArray<RootFolder>, RadarrError>
  }
}

/**
 * The Radarr client for Effect consumers. The flat members mirror the latest API
 * version (v3 today) — the surface the MCP server rides; each version is also
 * pinnable by name (`.v3`), so a future version is additive, not a breaking move.
 */
export interface RadarrService extends RadarrV3Api {
  readonly v3: RadarrV3Api
}

const makeV3 = (http: RadarrHttp): RadarrV3Api => ({
  system: {
    getStatus: getStatus(http),
  },
  movie: {
    list: movie.list(http),
    get: (id) => movie.get(http, id),
    lookup: (term) => movie.lookup(http, term),
    add: (input) => movie.add(http, input),
    remove: (id, options) => movie.remove(http, id, options),
  },
  release: {
    search: (movieId) => release.search(http, movieId),
    grab: (body) => release.grab(http, body),
  },
  queue: {
    list: queue.list(http),
  },
  qualityProfile: {
    list: qualityProfile.list(http),
    get: (id) => qualityProfile.get(http, id),
    create: (body) => qualityProfile.create(http, body),
    update: (id, patch) => qualityProfile.update(http, id, patch),
    remove: (id) => qualityProfile.remove(http, id),
  },
  language: {
    list: language.list(http),
    get: (id) => language.get(http, id),
  },
  rootFolder: {
    list: rootFolder.list(http),
  },
})

const make = (http: RadarrHttp): RadarrService => {
  const v3 = makeV3(http)
  const latest = v3 // the one place "latest" is defined; the flat members mirror it
  return { ...latest, v3 }
}

/**
 * The Radarr client as an Effect service. Provide `Radarr.layer(config)` once, with an
 * `HttpClient` underneath (e.g. `FetchHttpClient.layer`), then read the client from
 * context with `yield* Radarr`. Invalid config fails the layer with a `SchemaError`.
 */
export class Radarr extends Context.Service<Radarr, RadarrService>()("@trugamr/radarr/Radarr") {
  static readonly layer = (
    config: RadarrConfigInput,
  ): Layer.Layer<Radarr, Schema.SchemaError, HttpClient.HttpClient> =>
    Layer.effect(
      Radarr,
      Effect.gen(function* () {
        const http = yield* makeRadarrHttp(yield* decodeConfig(config))
        return make(http)
      }),
    )
}
