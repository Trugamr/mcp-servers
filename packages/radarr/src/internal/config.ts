import { ApiKey, BaseUrl } from "@trugamr/kit"
import { type Effect, Schema } from "effect"

export const RadarrConfig = Schema.Struct({
  baseUrl: BaseUrl,
  apiKey: ApiKey,
})

export type RadarrConfig = Schema.Schema.Type<typeof RadarrConfig>
export type RadarrConfigInput = Schema.Codec.Encoded<typeof RadarrConfig>

/** Validate raw config; `baseUrl` normalization happens in the schema. */
export const decodeConfig: (
  input: RadarrConfigInput,
) => Effect.Effect<RadarrConfig, Schema.SchemaError> = Schema.decodeEffect(RadarrConfig)
