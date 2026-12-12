import { Effect, Schema } from "effect"
import type { RadarrHttp } from "./http.js"
import {
  QualityProfile,
  type QualityProfileInput,
  type QualityProfilePatch,
} from "./schemas/quality-profile.js"
import { apiBase } from "./version.js"

const basePath = `${apiBase}/qualityprofile`

/** The current resource fetched before a merge-and-PUT, kept verbatim so no field is lost. */
const Passthrough = Schema.Record(Schema.String, Schema.Unknown)

/** `GET /api/v3/qualityprofile` — all quality profiles. */
export const list = (http: RadarrHttp) => http.getJson(Schema.Array(QualityProfile), basePath)

/** `GET /api/v3/qualityprofile/{id}` — a single quality profile. */
export const get = (http: RadarrHttp, id: number) =>
  http.getJson(QualityProfile, `${basePath}/${id}`)

/** `POST /api/v3/qualityprofile` — create a profile from a full body. Returns the created profile. */
export const create = (http: RadarrHttp, body: QualityProfileInput) =>
  http.sendJson("post", QualityProfile, basePath, body)

/**
 * `PUT /api/v3/qualityprofile/{id}` — update a profile. Fetches the current resource
 * permissively and overlays `patch` so unmodeled and unspecified fields survive (a lean
 * decode would drop them), then PUTs the merged body. Returns the updated profile.
 */
export const update = (http: RadarrHttp, id: number, patch: QualityProfilePatch) =>
  Effect.gen(function* () {
    const current = yield* http.getJson(Passthrough, `${basePath}/${id}`)
    return yield* http.sendJson("put", QualityProfile, `${basePath}/${id}`, {
      ...current,
      ...patch,
      id,
    })
  })

/** `DELETE /api/v3/qualityprofile/{id}` — delete a quality profile. */
export const remove = (http: RadarrHttp, id: number) => http.del(`${basePath}/${id}`)
