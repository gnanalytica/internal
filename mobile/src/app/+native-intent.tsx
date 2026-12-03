/**
 * The sign-in browser hands back `internal://oauth?code=…`. The sign-in itself
 * reads that result in lib/auth.tsx, so the router must not try to open it as
 * a screen (it showed "Unmatched Route"). Send it to the root instead; the
 * auth guard then shows sign-in or the app.
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  return /^(?:[a-z][a-z0-9+.-]*:\/\/)?\/?oauth(?:[/?#]|$)/i.test(path) ? "/" : path;
}
