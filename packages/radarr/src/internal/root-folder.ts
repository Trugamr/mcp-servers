import { Schema } from "effect"
import type { RadarrHttp } from "./http.js"
import { RootFolder } from "./schemas/root-folder.js"
import { apiBase } from "./version.js"

const basePath = `${apiBase}/rootfolder`

/** `GET /api/v3/rootfolder` — configured root folders and their free space. */
export const list = (http: RadarrHttp) => http.getJson(Schema.Array(RootFolder), basePath)
