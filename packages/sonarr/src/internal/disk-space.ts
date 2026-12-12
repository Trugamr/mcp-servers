import { Schema } from "effect"
import type { SonarrHttp } from "./http.js"
import { DiskSpace } from "./schemas/disk-space.js"
import { apiBase } from "./version.js"

const basePath = `${apiBase}/diskspace`

/** `GET /api/v3/diskspace` — free/total space for Sonarr-visible mounts. */
export const list = (http: SonarrHttp) => http.getJson(Schema.Array(DiskSpace), basePath)
