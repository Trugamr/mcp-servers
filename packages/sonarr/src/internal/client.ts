import { Context, Effect, Layer, type Schema } from "effect"
import type { HttpClient } from "effect/http"
import { decodeConfig, type SonarrConfigInput } from "./config.js"
import * as diskSpace from "./disk-space.js"
import * as episode from "./episode.js"
import type { SonarrError } from "./errors.js"
import { makeSonarrHttp, type SonarrHttp } from "./http.js"
import * as health from "./health.js"
import * as qualityProfile from "./quality-profile.js"
import * as rootFolder from "./root-folder.js"
import type { DiskSpace } from "./schemas/disk-space.js"
import type { Episode } from "./schemas/episode.js"
import type { Health } from "./schemas/health.js"
import type { QualityProfile } from "./schemas/quality-profile.js"
import type { RootFolder } from "./schemas/root-folder.js"
import type { Series } from "./schemas/series.js"
import type { SystemStatus } from "./schemas/system-status.js"
import type { Tag } from "./schemas/tag.js"
import * as series from "./series.js"
import { getStatus } from "./system.js"
import * as tag from "./tag.js"

/** The Sonarr v3 API surface — operations grouped by resource. */
export interface SonarrV3Api {
  readonly system: {
    readonly getStatus: Effect.Effect<SystemStatus, SonarrError>
  }
  readonly series: {
    readonly list: Effect.Effect<ReadonlyArray<Series>, SonarrError>
    readonly get: (id: number) => Effect.Effect<Series, SonarrError>
  }
  readonly episode: {
    readonly list: (
      parameters: episode.EpisodeListParameters,
    ) => Effect.Effect<ReadonlyArray<Episode>, SonarrError>
  }
  readonly qualityProfile: {
    readonly list: Effect.Effect<ReadonlyArray<QualityProfile>, SonarrError>
  }
  readonly rootFolder: {
    readonly list: Effect.Effect<ReadonlyArray<RootFolder>, SonarrError>
    readonly add: (path: string) => Effect.Effect<RootFolder, SonarrError>
    readonly delete: (id: number) => Effect.Effect<void, SonarrError>
  }
  readonly tag: {
    readonly list: Effect.Effect<ReadonlyArray<Tag>, SonarrError>
    readonly create: (label: string) => Effect.Effect<Tag, SonarrError>
    readonly delete: (id: number) => Effect.Effect<void, SonarrError>
  }
  readonly health: {
    readonly list: Effect.Effect<ReadonlyArray<Health>, SonarrError>
  }
  readonly diskSpace: {
    readonly list: Effect.Effect<ReadonlyArray<DiskSpace>, SonarrError>
  }
}

/**
 * The Sonarr client for Effect consumers. The flat members mirror the latest API
 * version (v3 today) — the surface the MCP server rides; each version is also
 * pinnable by name (`.v3`), so a future version is additive, not a breaking move.
 */
export interface SonarrService extends SonarrV3Api {
  readonly v3: SonarrV3Api
}

const makeV3 = (http: SonarrHttp): SonarrV3Api => ({
  system: {
    getStatus: getStatus(http),
  },
  series: {
    list: series.list(http),
    get: (id) => series.get(http, id),
  },
  episode: {
    list: (parameters) => episode.list(http, parameters),
  },
  qualityProfile: {
    list: qualityProfile.list(http),
  },
  rootFolder: {
    list: rootFolder.list(http),
    add: (path) => rootFolder.add(http, path),
    delete: (id) => rootFolder.remove(http, id),
  },
  tag: {
    list: tag.list(http),
    create: (label) => tag.create(http, label),
    delete: (id) => tag.remove(http, id),
  },
  health: {
    list: health.list(http),
  },
  diskSpace: {
    list: diskSpace.list(http),
  },
})

const make = (http: SonarrHttp): SonarrService => {
  const v3 = makeV3(http)
  const latest = v3 // the one place "latest" is defined; the flat members mirror it
  return { ...latest, v3 }
}

/**
 * The Sonarr client as an Effect service. Provide `Sonarr.layer(config)` once, with an
 * `HttpClient` underneath (e.g. `FetchHttpClient.layer`), then read the client from
 * context with `yield* Sonarr`. Invalid config fails the layer with a `SchemaError`.
 */
export class Sonarr extends Context.Service<Sonarr, SonarrService>()("@trugamr/sonarr/Sonarr") {
  static readonly layer = (
    config: SonarrConfigInput,
  ): Layer.Layer<Sonarr, Schema.SchemaError, HttpClient.HttpClient> =>
    Layer.effect(
      Sonarr,
      Effect.gen(function* () {
        const http = yield* makeSonarrHttp(yield* decodeConfig(config))
        return make(http)
      }),
    )
}
