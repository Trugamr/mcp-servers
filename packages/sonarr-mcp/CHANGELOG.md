# @trugamr/sonarr-mcp

## 0.2.0

### Minor Changes

- [#39](https://github.com/Trugamr/mcp-servers/pull/39) [`e5b626c`](https://github.com/Trugamr/mcp-servers/commit/e5b626c6a2a3cd1920e7b1579f99fd2004c750f7) Thanks [@Trugamr](https://github.com/Trugamr)! - Move to Effect 4 and its native MCP server, and drop the JSON-RPC response workaround. Both transports conform to the spec out of the box: one response object per request (never a batch array), request ids echoed verbatim (including string ids, which crashed stdio before), and protocol revisions 2025-03-26 through 2026-07-28 negotiated on `initialize`.

  The Streamable HTTP transport on `POST /mcp` is sessionful: `initialize` returns an `Mcp-Session-Id` header that later requests must send, notifications get `202 Accepted`, unknown methods get `-32601`, unsupported HTTP methods get `405`, and a browser `Origin` that isn't allowlisted gets `403`. Standard MCP clients handle all of this already; hand-rolled `curl` calls need the session header.

### Patch Changes

- Updated dependencies [[`e5b626c`](https://github.com/Trugamr/mcp-servers/commit/e5b626c6a2a3cd1920e7b1579f99fd2004c750f7)]:
  - @trugamr/sonarr@0.2.0

## 0.1.0

### Minor Changes

- [#15](https://github.com/Trugamr/mcp-servers/pull/15) [`942c732`](https://github.com/Trugamr/mcp-servers/commit/942c732cd6c04cefb61ba398ce0e8f7a11ca0b10) Thanks [@Trugamr](https://github.com/Trugamr)! - Initial public release.

- [#28](https://github.com/Trugamr/mcp-servers/pull/28) [`28d0e9d`](https://github.com/Trugamr/mcp-servers/commit/28d0e9d6bb213c4924aef215e7206b811f384eff) Thanks [@Trugamr](https://github.com/Trugamr)! - Surface genres on the library list tools and make them filterable.

  `list_movies` and `list_series` now include each item's `genres`, and gain a `genres` filter with set semantics — positive operators match existentially (`contains: "drama"`, `in: ["Drama", "Sci-Fi"]`), negative operators match universally (`ne` / `nin` exclude any item carrying the genre). Text filters across both servers also gain the `nin` operator.

### Patch Changes

- Updated dependencies [[`942c732`](https://github.com/Trugamr/mcp-servers/commit/942c732cd6c04cefb61ba398ce0e8f7a11ca0b10)]:
  - @trugamr/sonarr@0.1.0
