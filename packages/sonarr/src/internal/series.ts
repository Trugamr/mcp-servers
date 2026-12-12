import { Schema } from "effect"
import type { SonarrHttp } from "./http.js"
import { Series } from "./schemas/series.js"
import { apiBase } from "./version.js"

const basePath = `${apiBase}/series`

/** `GET /api/v3/series` — every series in the library. */
export const list = (http: SonarrHttp) => http.getJson(Schema.Array(Series), basePath)

/** `GET /api/v3/series/{id}` — a single series by its Sonarr id. */
export const get = (http: SonarrHttp, id: number) => http.getJson(Series, `${basePath}/${id}`)
