import { Radarr } from "@trugamr/radarr/effect"
import { Config, Effect, Layer } from "effect"
import { FetchHttpClient } from "effect/http"

/**
 * The Radarr client, built from `RADARR_BASE_URL` / `RADARR_API_KEY` over the `fetch`
 * transport. The API key stays `Redacted` from `Config.Redacted` into the SDK, so it
 * never appears in logs or errors. Missing or malformed values fail the layer, so the
 * server refuses to start rather than failing on the first call.
 */
export const RadarrLive = Layer.unwrap(
  Effect.gen(function* () {
    yield* Effect.logInfo("Loading Radarr configuration from RADARR_BASE_URL / RADARR_API_KEY")
    const baseUrl = yield* Config.String("RADARR_BASE_URL")
    const apiKey = yield* Config.Redacted("RADARR_API_KEY")
    // baseUrl is a plain URL, safe to log; the API key stays redacted and is never logged.
    yield* Effect.logInfo(`Loaded Radarr configuration (baseUrl=${baseUrl})`)
    return Radarr.layer({ baseUrl, apiKey })
  }),
).pipe(Layer.provide(FetchHttpClient.layer))
