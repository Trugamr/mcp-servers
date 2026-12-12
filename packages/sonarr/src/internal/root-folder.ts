import { Schema } from "effect"
import type { SonarrHttp } from "./http.js"
import { RootFolder } from "./schemas/root-folder.js"
import { apiBase } from "./version.js"

const basePath = `${apiBase}/rootfolder`

/** `GET /api/v3/rootfolder` — configured root folders and their free space. */
export const list = (http: SonarrHttp) => http.getJson(Schema.Array(RootFolder), basePath)

/** `POST /api/v3/rootfolder` — register a new root folder by path. */
export const add = (http: SonarrHttp, path: string) =>
  http.sendJson("post", RootFolder, basePath, { path })

/** `DELETE /api/v3/rootfolder/{id}` — remove a root folder. */
export const remove = (http: SonarrHttp, id: number) => http.del(`${basePath}/${id}`)
