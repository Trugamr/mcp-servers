import { ApiKey, BaseUrl } from "@trugamr/kit"
import { type Effect, Schema } from "effect"

export const RadarrConfig = Schema.Struct({
  // Absolute http(s); trailing slashes stripped during decode so joined request
  // paths never double up. See `@trugamr/kit`.
  baseUrl: BaseUrl,
  // Stored as `Redacted` so the key prints as `<redacted>` in logs, errors, and
  // `JSON.stringify`. Input is a plain or already-`Redacted` string; unwrapped only
  // at the request boundary. See `@trugamr/kit`.
  apiKey: ApiKey,
})

export type RadarrConfig = Schema.Schema.Type<typeof RadarrConfig>
export type RadarrConfigInput = Schema.Codec.Encoded<typeof RadarrConfig>

/** Validate raw config; `baseUrl` normalization happens in the schema. */
export const decodeConfig: (
  input: RadarrConfigInput,
) => Effect.Effect<RadarrConfig, Schema.SchemaError> = Schema.decodeEffect(RadarrConfig)
