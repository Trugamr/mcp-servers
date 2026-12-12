/**
 * `@trugamr/mcp-kit` — the tool plumbing the Servarr MCP servers share: the
 * tool-error and envelope schemas, safety hints, and `listQuery`, which turns a
 * filter / sort declaration into a list tool's input schemas and its paging runner.
 */
export {
  check,
  CursorPage,
  equals,
  flag,
  InvalidCursor,
  listQuery,
  range,
  requiredScope,
  scope,
  type Sort,
  sortBy,
  text,
  type TextOperatorsValue,
  textSet,
} from "./query.js"
export {
  DeletedResource,
  destructiveHints,
  handle,
  handleDelete,
  handleList,
  hints,
  ListResult,
  readonlyHints,
  ToolError,
  writeHints,
} from "./tool.js"
