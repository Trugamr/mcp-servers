const DEFAULT_PROTOCOL_VERSION = "2025-06-18"

interface JsonRpcMessage {
  readonly result?: unknown
  readonly error?: unknown
}

export interface McpSession {
  readonly sessionId: string
  readonly protocolVersion: string
  readonly initializeResult: unknown
  readonly call: (method: string, parameters: unknown) => Promise<unknown>
}

/** Node's `fetch` types `json()` as `unknown`; this hands back `any` so call sites annotate. */
const readJson = async (response: Response): Promise<any> => response.json()

const readMessage = async (response: Response): Promise<JsonRpcMessage> => {
  if (response.headers.get("content-type")?.startsWith("text/event-stream") === true) {
    const data = (await response.text())
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice("data:".length).trim())
      .findLast((line) => line !== "")
    return data === undefined ? {} : JSON.parse(data)
  }
  const message: JsonRpcMessage = await readJson(response)
  return message
}

const resultOf = (message: JsonRpcMessage): unknown => {
  if (message.result === undefined) {
    throw new Error(`no result in JSON-RPC response: ${JSON.stringify(message)}`)
  }
  return message.result
}

export const connectMcp = async (
  endpoint: string,
  options: { readonly protocolVersion?: string } = {},
): Promise<McpSession> => {
  const protocolVersion = options.protocolVersion ?? DEFAULT_PROTOCOL_VERSION
  const baseHeaders = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  }

  const initialize = await fetch(endpoint, {
    method: "POST",
    headers: baseHeaders,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 0,
      method: "initialize",
      params: {
        protocolVersion,
        capabilities: {},
        clientInfo: { name: "testkit", version: "0.0.0" },
      },
    }),
  })
  const initializeResult = resultOf(await readMessage(initialize))
  const sessionId = initialize.headers.get("mcp-session-id")
  if (sessionId === null) {
    throw new Error("initialize response carried no Mcp-Session-Id header")
  }

  const sessionHeaders = {
    ...baseHeaders,
    "Mcp-Session-Id": sessionId,
    "MCP-Protocol-Version": protocolVersion,
  }
  const initialized = await fetch(endpoint, {
    method: "POST",
    headers: sessionHeaders,
    body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
  })
  if (initialized.status !== 202) {
    throw new Error(`notifications/initialized answered ${initialized.status}, expected 202`)
  }

  let nextId = 1
  const call = async (method: string, parameters: unknown): Promise<unknown> => {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: sessionHeaders,
      body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params: parameters }),
    })
    return resultOf(await readMessage(response))
  }

  return { sessionId, protocolVersion, initializeResult, call }
}
