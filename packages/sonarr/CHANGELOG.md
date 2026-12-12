# @trugamr/sonarr

## 0.3.0

### Minor Changes

- [#40](https://github.com/Trugamr/mcp-servers/pull/40) [`016a3a0`](https://github.com/Trugamr/mcp-servers/commit/016a3a05c59883c5120eddb664a3a32619396b57) Thanks [@Trugamr](https://github.com/Trugamr)! - `Sonarr.layer(config)` / `Radarr.layer(config)` build the HTTP client once and require an `HttpClient` in context (provide `FetchHttpClient.layer`, or any configured client for retries or tracing), so operations no longer provide their own transport per call. Invalid config fails the layer with a typed `SchemaError` instead of throwing, and `apiKey` accepts an already-`Redacted` string as well as a plain one. The MCP servers pass the `Config.Redacted` key straight through and report a malformed `*_BASE_URL` as a clean startup error.

## 0.2.0

### Minor Changes

- [#39](https://github.com/Trugamr/mcp-servers/pull/39) [`e5b626c`](https://github.com/Trugamr/mcp-servers/commit/e5b626c6a2a3cd1920e7b1579f99fd2004c750f7) Thanks [@Trugamr](https://github.com/Trugamr)! - Move to Effect 4. The `./effect` entry point builds on `effect@4` (which absorbs `@effect/platform`), so a consumer needs `effect@^4` too. The `Sonarr` / `Radarr` service is a `Context.Service`, schemas are Effect 4 `Schema`s, and the service methods, layers, and tagged errors keep their names and shapes.

## 0.1.0

### Minor Changes

- [#15](https://github.com/Trugamr/mcp-servers/pull/15) [`942c732`](https://github.com/Trugamr/mcp-servers/commit/942c732cd6c04cefb61ba398ce0e8f7a11ca0b10) Thanks [@Trugamr](https://github.com/Trugamr)! - Initial public release.
