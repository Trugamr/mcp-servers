import { defineConfig } from "tsdown"

export default defineConfig({
  entry: ["src/index.ts"],
  format: "esm",
  // Executable, not a library: the bin runs the server. No type declarations needed.
  dts: false,
  target: "node24",
  clean: true,
  // `@trugamr/mcp-kit` is a source-only internal package, bundled so the published server
  // carries no dependency on it.
  deps: { alwaysBundle: ["@trugamr/mcp-kit"] },
})
