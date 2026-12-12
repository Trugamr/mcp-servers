import { Sonarr } from "@trugamr/sonarr/effect"
import { Config, Effect, Layer } from "effect"
import { FetchHttpClient } from "effect/http"

/**
 * The Sonarr client, built from `SONARR_BASE_URL` / `SONARR_API_KEY` over the `fetch`
 * transport. The API key stays `Redacted` from `Config.Redacted` into the SDK, so it
 * never appears in logs or errors. Missing or malformed values fail the layer, so the
 * server refuses to start rather than failing on the first call.
 */
export const SonarrLive = Layer.unwrap(
  Effect.gen(function* () {
    yield* Effect.logInfo("Loading Sonarr configuration from SONARR_BASE_URL / SONARR_API_KEY")
    const baseUrl = yield* Config.String("SONARR_BASE_URL")
    const apiKey = yield* Config.Redacted("SONARR_API_KEY")
    // baseUrl is a plain URL, safe to log; the API key stays redacted and is never logged.
    yield* Effect.logInfo(`Loaded Sonarr configuration (baseUrl=${baseUrl})`)
    return Sonarr.layer({ baseUrl, apiKey })
  }),
).pipe(Layer.provide(FetchHttpClient.layer))
