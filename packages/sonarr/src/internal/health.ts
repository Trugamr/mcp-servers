import { Schema } from "effect"
import type { SonarrHttp } from "./http.js"
import { Health } from "./schemas/health.js"
import { apiBase } from "./version.js"

const basePath = `${apiBase}/health`

/** `GET /api/v3/health` — active health-check messages. */
export const list = (http: SonarrHttp) => http.getJson(Schema.Array(Health), basePath)
