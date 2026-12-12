import { Schema } from "effect"
import type { SonarrHttp } from "./http.js"
import { QualityProfile } from "./schemas/quality-profile.js"
import { apiBase } from "./version.js"

const basePath = `${apiBase}/qualityprofile`

/** `GET /api/v3/qualityprofile` — all quality profiles. */
export const list = (http: SonarrHttp) => http.getJson(Schema.Array(QualityProfile), basePath)
