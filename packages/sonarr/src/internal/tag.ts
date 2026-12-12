import { Schema } from "effect"
import type { SonarrHttp } from "./http.js"
import { Tag } from "./schemas/tag.js"
import { apiBase } from "./version.js"

const basePath = `${apiBase}/tag`

/** `GET /api/v3/tag` — all tags. */
export const list = (http: SonarrHttp) => http.getJson(Schema.Array(Tag), basePath)

/** `POST /api/v3/tag` — create a tag with the given label. */
export const create = (http: SonarrHttp, label: string) =>
  http.sendJson("post", Tag, basePath, { label })

/** `DELETE /api/v3/tag/{id}` — delete a tag. */
export const remove = (http: SonarrHttp, id: number) => http.del(`${basePath}/${id}`)
