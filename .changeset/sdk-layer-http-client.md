---
"@trugamr/sonarr": minor
"@trugamr/radarr": minor
"@trugamr/sonarr-mcp": patch
"@trugamr/radarr-mcp": patch
---

`Sonarr.layer(config)` / `Radarr.layer(config)` build the HTTP client once and require an `HttpClient` in context (provide `FetchHttpClient.layer`, or any configured client for retries or tracing), so operations no longer provide their own transport per call. Invalid config fails the layer with a typed `SchemaError` instead of throwing, and `apiKey` accepts an already-`Redacted` string as well as a plain one. The MCP servers pass the `Config.Redacted` key straight through and report a malformed `*_BASE_URL` as a clean startup error.
