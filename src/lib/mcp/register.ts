import { findClient, MCP_CLIENT_ID, redirectUriAllowed } from "@/lib/api/oauth-clients";

export type RegisterResult =
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; error: string; description: string };

/**
 * Dynamic client registration (RFC 7591), without the dynamic part.
 *
 * MCP clients register before they sign in. Nothing is stored here: if every
 * callback the caller asks for is one the fixed MCP client already accepts, the
 * answer is that client's id. Otherwise it is refused. So the endpoint cannot
 * create a client, widen a callback list, or be used to fill a table.
 */
export function registerMcpClient(
  input: unknown,
  env: NodeJS.ProcessEnv = process.env,
): RegisterResult {
  const client = findClient(MCP_CLIENT_ID, env);
  if (!client) return { ok: false, error: "server_error", description: "MCP sign-in is not available." };

  const req = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const uris = Array.isArray(req.redirect_uris) ? req.redirect_uris : [];
  if (uris.length === 0 || !uris.every((u) => typeof u === "string" && redirectUriAllowed(client, u))) {
    return {
      ok: false,
      error: "invalid_redirect_uri",
      description: "Callbacks must be a localhost address or a known MCP client's callback.",
    };
  }

  const method = req.token_endpoint_auth_method;
  if (method !== undefined && method !== "none") {
    return {
      ok: false,
      error: "invalid_client_metadata",
      description: "Only public clients (token_endpoint_auth_method \"none\", with PKCE) are supported.",
    };
  }

  const name = typeof req.client_name === "string" && req.client_name.trim() ? req.client_name.trim().slice(0, 100) : client.name;
  return {
    ok: true,
    body: {
      client_id: client.id,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: name,
      redirect_uris: uris,
      grant_types: ["authorization_code"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
  };
}
