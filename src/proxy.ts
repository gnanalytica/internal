import { auth } from "@/lib/auth/server";
import { safeNextPath } from "@/lib/auth/next-path";
import { NextResponse, type NextRequest } from "next/server";

// Next.js 16 middleware (proxy.ts). Redirects unauthenticated users to sign-in.
// The middleware (and the underlying auth instance) is built lazily on the first
// request so `next build` doesn't need the auth secrets to be present.
export default async function proxy(request: NextRequest) {
  // Server Functions (actions) POST to the page route they live on. Don't run
  // the auth redirect on them: a 307 in response to an action surfaces in the
  // browser as the opaque "An unexpected response was received from the server"
  // error and breaks every mutation. Actions enforce auth themselves via
  // getWorkspace()/getCurrentUser(), which redirect gracefully. Per the Next.js
  // docs: "Always verify authentication and authorization inside each Server
  // Function rather than relying on Proxy alone." Only POSTs to these matched
  // page routes are Server Functions (the API routes are excluded below).
  if (request.method === "POST") {
    return NextResponse.next();
  }
  const res = await auth.middleware({ loginUrl: "/auth/sign-in" })(request);
  // Remember where the person was going, so signing in returns them there. The
  // mobile app's sign-in depends on this: it opens /oauth/authorize, and must
  // land back on it after the web sign-in, not on the task list.
  const location = res.headers.get("location");
  if (location && res.status >= 300 && res.status < 400) {
    const target = new URL(location, request.url);
    const next = request.nextUrl.pathname + request.nextUrl.search;
    if (target.pathname === "/auth/sign-in" && !target.searchParams.has("next") && safeNextPath(next, "") !== "" && next !== "/") {
      target.searchParams.set("next", next);
      return NextResponse.redirect(target, res.status);
    }
  }
  return res;
}

export const config = {
  // Protect everything except the auth pages, the auth API proxy, the
  // API-key-authenticated v1 API, the OAuth token endpoint, and static assets.
  //
  // `api/oauth` is excluded because it authenticates the CALLER with client
  // credentials, not a browser session — a session redirect there is nonsense
  // (the client has no session and cannot follow one).
  //
  // It happened to work anyway, because the POST guard above returns early for
  // every POST. That is an accident of a rule written for Server Functions: if
  // that guard is ever narrowed, the token exchange would start 307-ing to a
  // sign-in page and the Connect flow would break with a confusing error. Being
  // explicit here means the exclusion survives on its own reasoning.
  //
  // NOTE: `/oauth/authorize` is deliberately NOT excluded — that one IS a
  // browser page and must send an anonymous visitor to sign in first.
  //
  // The PWA manifest and its icons are excluded because the browser fetches
  // them WITHOUT credentials (no `crossorigin="use-credentials"` on the link),
  // so a session redirect hands the installer an HTML sign-in page instead of
  // the manifest and the app silently stops being installable. They carry only
  // the app name and logo — the same things the sign-in page shows anonymously.
  //
  // `api/cron` and `api/sheet-sync` are server-to-server: a cron invocation
  // carries a bearer secret and no session cookie, so the session redirect
  // would 307 it to the sign-in page and the schedule would be silently dead
  // (the route's own secret check never runs). Each of those routes fails
  // closed on its own secret instead.
  //
  // `api/mcp` is the hosted MCP server. It authenticates with a bearer key and
  // must answer an anonymous call with a 401 that points at the OAuth metadata
  // under `.well-known`, which MCP clients read before anyone has signed in.
  //
  // `api/slack` is Slack calling in. It carries Slack's request signature, not
  // a session, and the adapter rejects anything unsigned.
  matcher: [
    "/((?!api/auth|api/oauth|api/v1|api/mcp|.well-known|api/cron|api/sheet-sync|api/slack|auth|_next/static|_next/image|favicon.ico|manifest.webmanifest|icon-|icon.png|apple-icon|delete-account).*)",
  ],
};
