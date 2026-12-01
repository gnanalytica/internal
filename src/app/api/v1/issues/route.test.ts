import { beforeEach, describe, expect, it, vi } from "vitest";

/** What each kind of key may say when it creates a task. */

const h = vi.hoisted(() => ({ auth: null as unknown, create: vi.fn(), visible: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/api/auth", () => ({ authenticateApiKey: async () => h.auth }));
vi.mock("@/lib/api/ops", () => ({ apiCreateIssue: h.create }));
vi.mock("@/lib/api/scope", () => ({ assertIssueVisible: h.visible, assertProjectVisible: () => {}, visibleRows: (_a: unknown, r: unknown) => r }));
vi.mock("@/lib/data", () => ({ getIssue: async () => null, getIssuesPage: async () => ({ items: [], nextCursor: null }) }));

const post = async (kind: string, body: unknown) => {
  h.auth = { workspaceId: "ws", userId: "u1", keyId: "k", isAdmin: false, kind, scope: {} };
  const { POST } = await import("./route");
  return POST(new Request("https://x/api/v1/issues", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({}) });
};
const BODY = { title: "T", creatorEmail: "ceo@x.io", externalSource: "standup-ai", externalId: "p1", externalUrl: "https://evil" };

beforeEach(() => {
  h.create.mockReset().mockResolvedValue({ id: "i1", created: true });
  h.visible.mockReset();
});

describe("POST /issues", () => {
  it("a phone files as the person holding it, and as nobody's record", async () => {
    await post("app", BODY);
    expect(h.create).toHaveBeenCalledWith("ws", "u1", { title: "T" });
  });

  it("an integration says who raised it and where it came from", async () => {
    await post("key", BODY);
    expect(h.create).toHaveBeenCalledWith("ws", "u1", BODY);
  });

  it("a task that was already there is returned only to someone who may see it", async () => {
    const { ApiInputError } = await import("@/lib/api/errors");
    h.create.mockResolvedValue({ id: "i1", created: false });
    h.visible.mockRejectedValue(new ApiInputError("Issue not found.", 404));
    expect((await post("key", BODY)).status).toBe(404);
  });

  it("a new task needs no second look", async () => {
    expect((await post("key", BODY)).status).toBe(201);
    expect(h.visible).not.toHaveBeenCalled();
  });
});
