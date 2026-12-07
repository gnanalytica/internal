import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";

import { authenticateApiKey } from "@/lib/api/auth";
import { mcpChallenge } from "@/lib/mcp/metadata";

import { registerTools } from "../../../../mcp/tools.mjs";

/**
 * The hosted MCP server: `claude mcp add --transport http internal <origin>/api/mcp`.
 *
 * Signing in is OAuth (see src/lib/mcp/metadata.ts), and the token it yields is
 * an ordinary workspace API key, so a key made in Settings works here too.
 *
 * Stateless: every POST builds a fresh server, handles one JSON-RPC message and
 * answers with JSON. Nothing is kept between requests, so it runs on any
 * number of serverless instances with no session store.
 *
 * The tools are the same module the local stdio server uses, and each one calls
 * this deployment's REST API with the caller's own key. That keeps one code
 * path for permissions, scoping and validation instead of a second copy here.
 */
export async function POST(req: Request): Promise<Response> {
  const origin = new URL(req.url).origin;
  const auth = await authenticateApiKey(req);
  if (!auth) {
    return Response.json(
      { jsonrpc: "2.0", error: { code: -32001, message: "Sign in required." }, id: null },
      { status: 401, headers: { "WWW-Authenticate": mcpChallenge(origin) } },
    );
  }

  const authorization = req.headers.get("authorization") ?? `Bearer ${req.headers.get("x-api-key") ?? ""}`;
  const api = async (path: string, init: { method?: string; body?: unknown } = {}) => {
    const res = await fetch(`${origin}/api/v1${path}`, {
      method: init.method ?? "GET",
      headers: { authorization, "content-type": "application/json" },
      body: init.body ? JSON.stringify(init.body) : undefined,
    });
    const raw = await res.text();
    let data: unknown;
    try {
      data = JSON.parse(raw);
    } catch {
      data = raw;
    }
    if (!res.ok) throw new Error(`API ${res.status}: ${typeof data === "object" ? JSON.stringify(data) : String(data)}`);
    return data;
  };

  const server = new McpServer({ name: "internal", version: "3.0.0" });
  registerTools(server, api);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  try {
    return await transport.handleRequest(req);
  } finally {
    void server.close();
  }
}

/** No server-initiated stream in stateless mode; the spec allows 405 here. */
export function GET(): Response {
  return new Response(null, { status: 405, headers: { allow: "POST" } });
}

export function DELETE(): Response {
  return new Response(null, { status: 405, headers: { allow: "POST" } });
}
