import type { RadarrHttp } from "./http.js"
import { QueuePage } from "./schemas/queue.js"
import { apiBase } from "./version.js"

const basePath = `${apiBase}/queue`

/** `GET /api/v3/queue` — downloads in flight on the client (page one; paging deferred). */
export const list = (http: RadarrHttp) => http.getJson(QueuePage, basePath)
