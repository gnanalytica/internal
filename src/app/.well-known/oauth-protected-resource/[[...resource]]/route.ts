import { protectedResourceMetadata } from "@/lib/mcp/metadata";

/**
 * RFC 9728 metadata for /api/mcp. Served at both the bare path and the
 * path-suffixed one (`/.well-known/oauth-protected-resource/api/mcp`), since
 * clients try either.
 */
export function GET(req: Request): Response {
  return Response.json(protectedResourceMetadata(new URL(req.url).origin), {
    headers: { "access-control-allow-origin": "*" },
  });
}
