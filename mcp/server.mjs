#!/usr/bin/env node
// MCP server for the Internal workspace. Wraps the REST API (/api/v1) as tools
// so any MCP client (Claude Code, Claude Desktop, Cursor, agents) can drive the
// workspace. Configure via env:
//   INTERNAL_API_URL   base API URL (default https://internal.gnanalytica.com/api/v1)
//   INTERNAL_API_KEY   a workspace API key (Settings → API & MCP)
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { registerTools } from "./tools.mjs";

const API_URL = (
  process.env.INTERNAL_API_URL || "https://internal.gnanalytica.com/api/v1"
).replace(/\/$/, "");
const API_KEY = process.env.INTERNAL_API_KEY || "";

async function api(path, { method = "GET", body } = {}) {
  if (!API_KEY) throw new Error("INTERNAL_API_KEY is not set.");
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      "content-type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const raw = await res.text();
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    data = raw;
  }
  if (!res.ok) {
    const msg = typeof data === "object" ? JSON.stringify(data) : String(data);
    throw new Error(`API ${res.status}: ${msg}`);
  }
  return data;
}

const server = new McpServer({ name: "internal", version: "3.0.0" });
registerTools(server, api);

const transport = new StdioServerTransport();
await server.connect(transport);
