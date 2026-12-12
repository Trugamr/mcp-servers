import { Effect, Redacted, type Schema } from "effect"
import {
  HttpBody,
  HttpClient,
  type HttpClientError,
  HttpClientRequest,
  HttpClientResponse,
  type UrlParams,
} from "effect/http"
import type { ServarrRequestConfig } from "./config.js"

/**
 * Maps the engine's three failure modes onto one SDK's branded error types. Each
 * SDK passes its own constructors, so the typed error channel of `getJson`/etc.
 * stays concrete (e.g. `SonarrError`) while the request engine itself is shared.
 */
export interface HttpErrors<RequestError, ResponseError, DecodeError> {
  /** The request never reached the instance (connection refused, DNS, timeout, …). */
  readonly request: (cause: unknown) => RequestError
  /** The instance responded with a non-2xx status. */
  readonly response: (status: number, cause: unknown) => ResponseError
  /** The response body could not be parsed/decoded into the expected schema. */
  readonly decode: (cause: unknown) => DecodeError
}

/**
 * Options shared by every verb. `urlParams` keys with an `undefined` value are
 * dropped from the query string; never pass `null` (it serializes as `"null"`).
 */
export interface RequestOptions {
  readonly urlParams?: UrlParams.Input | undefined
}

/**
 * The verbs bound to one instance. Paths are relative to `baseUrl` (e.g.
 * `/api/v3/movie`), every request carries the API key, and every outcome lands in
 * the SDK's error channel `E`: a non-2xx status always fails, so no verb can skip
 * the status check.
 */
export interface ServarrHttp<E> {
  /** GET and decode the JSON body with `schema`. */
  readonly getJson: <A>(
    schema: Schema.Decoder<A>,
    path: string,
    options?: RequestOptions,
  ) => Effect.Effect<A, E>
  /** POST/PUT a JSON `body` and decode the JSON response with `schema`. */
  readonly sendJson: <A>(
    method: "post" | "put",
    schema: Schema.Decoder<A>,
    path: string,
    body: unknown,
    options?: RequestOptions,
  ) => Effect.Effect<A, E>
  /** POST/PUT a JSON `body` whose response has no body (e.g. Radarr's grab 201s empty). */
  readonly sendJsonVoid: (
    method: "post" | "put",
    path: string,
    body: unknown,
    options?: RequestOptions,
  ) => Effect.Effect<void, E>
  /** DELETE a resource; Servarr answers success with an empty body. */
  readonly del: (path: string, options?: RequestOptions) => Effect.Effect<void, E>
}

const urlParametersOf = (options?: RequestOptions) => ({ urlParams: options?.urlParams })

const ignoreBody = () => Effect.void

const withBody = (method: "post" | "put", path: string, body: unknown, options?: RequestOptions) =>
  (method === "post" ? HttpClientRequest.post : HttpClientRequest.put)(path, {
    ...urlParametersOf(options),
    body: HttpBody.jsonUnsafe(body),
  })

const isRequestReason = (reason: HttpClientError.HttpClientErrorReason): boolean =>
  reason._tag === "TransportError" ||
  reason._tag === "EncodeError" ||
  reason._tag === "InvalidUrlError"

/**
 * Bind the verbs to one instance over the `HttpClient` in context. The key is
 * unwrapped per request rather than captured, so the client holds it only as
 * `Redacted`; Effect's `Headers` also redacts `X-Api-Key` when a request is logged.
 */
export const makeServarrHttp = <RequestError, ResponseError, DecodeError>(
  config: ServarrRequestConfig,
  errors: HttpErrors<RequestError, ResponseError, DecodeError>,
): Effect.Effect<
  ServarrHttp<RequestError | ResponseError | DecodeError>,
  never,
  HttpClient.HttpClient
> => {
  /**
   * A request-side `HttpClientError` (transport, encode, invalid URL) never reached the
   * instance; any other reason is a body the client couldn't read.
   */
  const mapPlatformErrors = <A>(
    effect: Effect.Effect<A, HttpClientError.HttpClientError | Schema.SchemaError>,
  ): Effect.Effect<A, RequestError | DecodeError> =>
    effect.pipe(
      Effect.catchTags({
        HttpClientError: (cause) =>
          Effect.fail(isRequestReason(cause.reason) ? errors.request(cause) : errors.decode(cause)),
        SchemaError: (cause) => Effect.fail(errors.decode(cause)),
      }),
    )

  return Effect.gen(function* () {
    const client = (yield* HttpClient.HttpClient).pipe(
      HttpClient.mapRequest((request) =>
        request.pipe(
          HttpClientRequest.prependUrl(config.baseUrl),
          HttpClientRequest.setHeader("X-Api-Key", Redacted.value(config.apiKey)),
        ),
      ),
    )

    const execute = <A>(
      request: HttpClientRequest.HttpClientRequest,
      decode: (
        response: HttpClientResponse.HttpClientResponse,
      ) => Effect.Effect<A, HttpClientError.HttpClientError | Schema.SchemaError>,
    ) =>
      Effect.gen(function* () {
        const response = yield* mapPlatformErrors(client.execute(request))
        if (response.status >= 400) {
          return yield* Effect.fail(errors.response(response.status, response))
        }
        return yield* mapPlatformErrors(decode(response))
      })

    const http: ServarrHttp<RequestError | ResponseError | DecodeError> = {
      getJson: (schema, path, options) =>
        execute(
          HttpClientRequest.get(path, urlParametersOf(options)),
          HttpClientResponse.schemaBodyJson(schema),
        ),
      sendJson: (method, schema, path, body, options) =>
        execute(withBody(method, path, body, options), HttpClientResponse.schemaBodyJson(schema)),
      sendJsonVoid: (method, path, body, options) =>
        execute(withBody(method, path, body, options), ignoreBody),
      del: (path, options) =>
        execute(HttpClientRequest.delete(path, urlParametersOf(options)), ignoreBody),
    }
    return http
  })
}
