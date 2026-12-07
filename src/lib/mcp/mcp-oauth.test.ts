import { describe, expect, it } from "vitest";

import { findClient, isLoopbackRedirect, MCP_CLIENT_ID, MOBILE_CLIENT_ID, redirectUriAllowed } from "@/lib/api/oauth-clients";
import { authorizationServerMetadata, mcpChallenge, protectedResourceMetadata } from "./metadata";
import { registerMcpClient } from "./register";

const ENV = {} as NodeJS.ProcessEnv;
const mcp = () => findClient(MCP_CLIENT_ID, ENV)!;

describe("MCP client callbacks", () => {
  it("accepts loopback callbacks on any port", () => {
    expect(redirectUriAllowed(mcp(), "http://localhost:53682/callback")).toBe(true);
    expect(redirectUriAllowed(mcp(), "http://127.0.0.1:33418/")).toBe(true);
    expect(redirectUriAllowed(mcp(), "http://[::1]:8080/cb")).toBe(true);
  });

  it("accepts the known hosted callbacks exactly", () => {
    expect(redirectUriAllowed(mcp(), "https://claude.ai/api/mcp/auth_callback")).toBe(true);
    expect(redirectUriAllowed(mcp(), "https://claude.ai/api/mcp/auth_callback/x")).toBe(false);
  });

  it("refuses look-alike and remote hosts", () => {
    for (const uri of [
      "http://localhost.evil.test/callback",
      "http://127.0.0.1@evil.test/callback",
      "http://user:pw@localhost/callback",
      "https://localhost/callback",
      "http://evil.test/callback",
      "http://localhost/callback#frag",
      "not a url",
    ]) {
      expect(isLoopbackRedirect(uri) && redirectUriAllowed(mcp(), uri), uri).toBe(false);
    }
  });

  it("does not give loopback to the mobile client", () => {
    expect(redirectUriAllowed(findClient(MOBILE_CLIENT_ID, ENV)!, "http://localhost:1234/callback")).toBe(false);
  });

  it("takes extra callbacks from env", () => {
    const env = { OAUTH_MCP_REDIRECT_URIS: "https://example.test/cb" } as unknown as NodeJS.ProcessEnv;
    expect(redirectUriAllowed(findClient(MCP_CLIENT_ID, env)!, "https://example.test/cb")).toBe(true);
  });
});

describe("registerMcpClient", () => {
  it("returns the fixed public client for allowed callbacks", () => {
    const res = registerMcpClient({ redirect_uris: ["http://localhost:5555/callback"], client_name: "Claude Code" }, ENV);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.body.client_id).toBe(MCP_CLIENT_ID);
      expect(res.body.token_endpoint_auth_method).toBe("none");
      expect(res.body.client_name).toBe("Claude Code");
    }
  });

  it("refuses a callback it would not accept at sign-in", () => {
    const res = registerMcpClient({ redirect_uris: ["http://localhost:1/cb", "https://evil.test/cb"] }, ENV);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toBe("invalid_redirect_uri");
  });

  it("refuses an empty or missing callback list", () => {
    expect(registerMcpClient({}, ENV).ok).toBe(false);
    expect(registerMcpClient(null, ENV).ok).toBe(false);
  });

  it("refuses confidential clients", () => {
    const res = registerMcpClient({ redirect_uris: ["http://localhost:1/cb"], token_endpoint_auth_method: "client_secret_post" }, ENV);
    expect(res.ok).toBe(false);
  });
});

describe("discovery metadata", () => {
  const origin = "https://internal.example.test";

  it("links the resource to this app's sign-in", () => {
    expect(protectedResourceMetadata(origin)).toMatchObject({
      resource: `${origin}/api/mcp`,
      authorization_servers: [origin],
    });
    expect(authorizationServerMetadata(origin)).toMatchObject({
      issuer: origin,
      authorization_endpoint: `${origin}/oauth/authorize`,
      token_endpoint: `${origin}/api/oauth/token`,
      registration_endpoint: `${origin}/api/oauth/register`,
      code_challenge_methods_supported: ["S256"],
    });
  });

  it("points a 401 at the resource metadata", () => {
    expect(mcpChallenge(origin)).toBe(`Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/api/mcp"`);
  });
});
