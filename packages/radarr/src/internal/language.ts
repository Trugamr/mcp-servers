import { Schema } from "effect"
import type { RadarrHttp } from "./http.js"
import { Language } from "./schemas/language.js"
import { apiBase } from "./version.js"

const basePath = `${apiBase}/language`

/** `GET /api/v3/language` — every language Radarr knows. */
export const list = (http: RadarrHttp) => http.getJson(Schema.Array(Language), basePath)

/** `GET /api/v3/language/{id}` — a single language by its id. */
export const get = (http: RadarrHttp, id: number) => http.getJson(Language, `${basePath}/${id}`)
