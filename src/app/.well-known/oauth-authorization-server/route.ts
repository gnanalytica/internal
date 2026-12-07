import { authorizationServerMetadata } from "@/lib/mcp/metadata";

/** RFC 8414 metadata: where an MCP client signs the user in. */
export function GET(req: Request): Response {
  return Response.json(authorizationServerMetadata(new URL(req.url).origin), {
    headers: { "access-control-allow-origin": "*" },
  });
}
