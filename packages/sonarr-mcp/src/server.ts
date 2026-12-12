import { NodeHttpServer, NodeStdio } from "@effect/platform-node"
import { Layer, Logger } from "effect"
import { McpProtocol, McpServer } from "effect/ai"
import { HttpRouter } from "effect/http"
import { createServer } from "node:http"
import pkg from "../package.json" with { type: "json" }
import { SonarrLive } from "./config.js"
import { SonarrToolkit, SonarrToolkitLive } from "./tools.js"

// `name` is the unscoped MCP server identity (distinct from the npm scope);
// `version` tracks package.json so a release bump can't leave it stale.
const name = "sonarr-mcp"
const version = pkg.version

// 2024-11-05 is omitted: its HTTP+SSE transport isn't served.
const protocols = [
  McpProtocol.v2026_07_28,
  McpProtocol.v2025_11_25,
  McpProtocol.v2025_06_18,
  McpProtocol.v2025_03_26,
] as const

const ToolkitLive = McpServer.toolkit(SonarrToolkit).pipe(
  Layer.provide(SonarrToolkitLive),
  Layer.provide(SonarrLive),
)

/**
 * stdout carries the JSON-RPC stream, so every log goes to stderr. `Logger.layer`
 * replaces the default stdout logger rather than adding to it.
 */
export const StdioServerLive = McpServer.layerStdio({
  name,
  version,
  protocols,
  registrations: ToolkitLive,
}).pipe(
  Layer.provide(NodeStdio.layer),
  Layer.provide(Logger.layer([Logger.withConsoleError(Logger.formatSimple)])),
)

export const httpServerLive = (options: { readonly host: string; readonly port: number }) =>
  HttpRouter.serve(
    McpServer.layerHttp({ name, version, path: "/mcp", protocols, registrations: ToolkitLive }),
  ).pipe(Layer.provide(NodeHttpServer.layer(createServer, options)))
