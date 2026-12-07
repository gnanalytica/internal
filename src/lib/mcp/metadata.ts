import { MCP_CLIENT_ID } from "@/lib/api/oauth-clients";

/**
 * OAuth discovery documents for the hosted MCP server, so a client given only
 * the URL `<origin>/api/mcp` can find the sign-in page by itself:
 *
 *   1. POST /api/mcp without a key → 401 naming the protected-resource document.
 *   2. That document (RFC 9728) names this app as the authorization server.
 *   3. The authorization-server document (RFC 8414) gives the authorize, token
 *      and registration endpoints.
 *
 * Every URL is built from the request's own origin, so preview deployments
 * and local dev describe themselves rather than production.
 */

export const MCP_PATH = "/api/mcp";
export const PROTECTED_RESOURCE_PATH = "/.well-known/oauth-protected-resource";

export function protectedResourceMetadata(origin: string) {
  return {
    resource: `${origin}${MCP_PATH}`,
    authorization_servers: [origin],
    bearer_methods_supported: ["header"],
    resource_name: "Internal",
  };
}

export function authorizationServerMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/api/oauth/token`,
    registration_endpoint: `${origin}/api/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code"],
    code_challenge_methods_supported: ["S256"],
    // The MCP client is public: it proves itself with PKCE, not a secret.
    token_endpoint_auth_methods_supported: ["none"],
  };
}

/** The `WWW-Authenticate` value on a 401 from /api/mcp. */
export function mcpChallenge(origin: string): string {
  return `Bearer resource_metadata="${origin}${PROTECTED_RESOURCE_PATH}${MCP_PATH}"`;
}

export { MCP_CLIENT_ID };
