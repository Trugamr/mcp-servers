---
"@trugamr/sonarr-mcp": minor
"@trugamr/radarr-mcp": minor
---

Move to Effect 4 and its native MCP server, and drop the JSON-RPC response workaround. Both transports conform to the spec out of the box: one response object per request (never a batch array), request ids echoed verbatim (including string ids, which crashed stdio before), and protocol revisions 2025-03-26 through 2026-07-28 negotiated on `initialize`.

The Streamable HTTP transport on `POST /mcp` is sessionful: `initialize` returns an `Mcp-Session-Id` header that later requests must send, notifications get `202 Accepted`, unknown methods get `-32601`, unsupported HTTP methods get `405`, and a browser `Origin` that isn't allowlisted gets `403`. Standard MCP clients handle all of this already; hand-rolled `curl` calls need the session header.
