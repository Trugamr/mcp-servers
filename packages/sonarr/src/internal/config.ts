import { ApiKey, BaseUrl } from "@trugamr/kit"
import { type Effect, Schema } from "effect"

export const SonarrConfig = Schema.Struct({
  // Absolute http(s); trailing slashes stripped during decode so joined request
  // paths never double up. See `@trugamr/kit`.
  baseUrl: BaseUrl,
  // Stored as `Redacted` so the key prints as `<redacted>` in logs, errors, and
  // `JSON.stringify`. Input is a plain or already-`Redacted` string; unwrapped only
  // at the request boundary. See `@trugamr/kit`.
  apiKey: ApiKey,
})

export type SonarrConfig = Schema.Schema.Type<typeof SonarrConfig>
export type SonarrConfigInput = Schema.Codec.Encoded<typeof SonarrConfig>

/** Validate raw config; `baseUrl` normalization happens in the schema. */
export const decodeConfig: (
  input: SonarrConfigInput,
) => Effect.Effect<SonarrConfig, Schema.SchemaError> = Schema.decodeEffect(SonarrConfig)
