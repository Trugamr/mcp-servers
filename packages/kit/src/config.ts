import { type Redacted, Schema, SchemaTransformation } from "effect"

/**
 * `baseUrl` must be absolute http(s); its trailing slashes are stripped during
 * decode so joined request paths never produce a double slash. Each SDK composes
 * this into its own named config struct.
 */
export const BaseUrl = Schema.String.check(Schema.isPattern(/^https?:\/\//)).pipe(
  Schema.decodeTo(
    Schema.String,
    SchemaTransformation.transform({
      decode: (url) => url.replace(/\/+$/, ""),
      encode: (url) => url,
    }),
  ),
)

const NonEmptyString = Schema.String.check(Schema.isMinLength(1))

/**
 * The API key, stored as `Redacted` so it prints as `<redacted>` in logs, errors,
 * and `JSON.stringify`. Input is a non-empty string, plain or already `Redacted`
 * (e.g. from `Config.Redacted`), so a caller never has to unwrap it to pass it in.
 */
export const ApiKey = Schema.Union([
  Schema.Redacted(NonEmptyString),
  Schema.RedactedFromValue(NonEmptyString),
])

/**
 * The decoded config the HTTP engine reads: an absolute `baseUrl` and a redacted
 * `apiKey`. Every SDK's config struct is structurally assignable to this, so the
 * engine stays agnostic of the app-specific config type.
 */
export interface ServarrRequestConfig {
  readonly baseUrl: string
  readonly apiKey: Redacted.Redacted<string>
}
