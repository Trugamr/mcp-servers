import { makeServarrHttp, type ServarrHttp } from "@trugamr/kit"
import type { RadarrConfig } from "./config.js"
import {
  RadarrDecodeError,
  type RadarrError,
  RadarrRequestError,
  RadarrResponseError,
} from "./errors.js"

/** The HTTP verbs bound to one Radarr instance, failing with `RadarrError`. */
export type RadarrHttp = ServarrHttp<RadarrError>

/**
 * Bind the verbs to `config` over the `HttpClient` in context. The single place the
 * engine's generic failures map onto the typed `RadarrError` channel.
 */
export const makeRadarrHttp = (config: RadarrConfig) =>
  makeServarrHttp(config, {
    request: (cause) => new RadarrRequestError({ cause }),
    response: (status, cause) => new RadarrResponseError({ status, cause }),
    decode: (cause) => new RadarrDecodeError({ cause }),
  })
