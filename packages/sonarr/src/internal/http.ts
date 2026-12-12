import { makeServarrHttp, type ServarrHttp } from "@trugamr/kit"
import type { SonarrConfig } from "./config.js"
import {
  SonarrDecodeError,
  type SonarrError,
  SonarrRequestError,
  SonarrResponseError,
} from "./errors.js"

/** The HTTP verbs bound to one Sonarr instance, failing with `SonarrError`. */
export type SonarrHttp = ServarrHttp<SonarrError>

/**
 * Bind the verbs to `config` over the `HttpClient` in context. The single place the
 * engine's generic failures map onto the typed `SonarrError` channel.
 */
export const makeSonarrHttp = (config: SonarrConfig) =>
  makeServarrHttp(config, {
    request: (cause) => new SonarrRequestError({ cause }),
    response: (status, cause) => new SonarrResponseError({ status, cause }),
    decode: (cause) => new SonarrDecodeError({ cause }),
  })
