#!/usr/bin/env node
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Config, Effect, Layer } from "effect"
import { Command, Flag } from "effect/cli"
import pkg from "../package.json" with { type: "json" }
import { httpServerLive, StdioServerLive } from "./server.js"

// HTTP network settings: flag → env → default. host defaults to loopback, so
// self-hosting opts into a wider bind (`--host 0.0.0.0`) behind its own
// VPN/firewall. Secrets stay in env (SONARR_BASE_URL / SONARR_API_KEY), read by
// the Sonarr config layer.
const hostFlag = Flag.String("host").pipe(
  Flag.withFallbackConfig(Config.String("HOST")),
  Flag.withDefault("127.0.0.1"),
)
const portFlag = Flag.Int("port").pipe(
  Flag.withFallbackConfig(Config.Int("PORT")),
  Flag.withDefault(3000),
)

// Shared by the explicit `stdio` subcommand and the bare `sonarr-mcp` default.
const runStdio = () => Layer.launch(StdioServerLive)

const stdio = Command.make("stdio", {}, runStdio)
const http = Command.make("http", { host: hostFlag, port: portFlag }, ({ host, port }) =>
  Layer.launch(httpServerLive({ host, port })),
)

// A bare invocation runs stdio — the shape local MCP hosts spawn.
const sonarrMcp = Command.make("sonarr-mcp", {}, runStdio).pipe(
  Command.withSubcommands([stdio, http]),
)

Command.run(sonarrMcp, { version: pkg.version }).pipe(
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain,
)
