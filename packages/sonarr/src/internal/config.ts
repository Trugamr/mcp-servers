import { ApiKey, BaseUrl } from "@trugamr/kit"
import { type Effect, Schema } from "effect"

export const SonarrConfig = Schema.Struct({
  baseUrl: BaseUrl,
  apiKey: ApiKey,
})

export type SonarrConfig = Schema.Schema.Type<typeof SonarrConfig>
export type SonarrConfigInput = Schema.Codec.Encoded<typeof SonarrConfig>

/** Validate raw config; `baseUrl` normalization happens in the schema. */
export const decodeConfig: (
  input: SonarrConfigInput,
) => Effect.Effect<SonarrConfig, Schema.SchemaError> = Schema.decodeEffect(SonarrConfig)
