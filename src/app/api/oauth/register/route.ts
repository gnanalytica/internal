import { registerMcpClient } from "@/lib/mcp/register";

/** RFC 7591 registration for MCP clients. Stores nothing; see registerMcpClient. */
export async function POST(req: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "invalid_client_metadata", error_description: "Body must be JSON." }, { status: 400 });
  }
  const res = registerMcpClient(body);
  if (!res.ok) {
    return Response.json(
      { error: res.error, error_description: res.description },
      { status: res.error === "server_error" ? 500 : 400 },
    );
  }
  return Response.json(res.body, { status: 201 });
}
