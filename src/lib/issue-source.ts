/**
 * Where a task came from, for the link back to it. `externalUrl` is whatever
 * the integration sent, so only a web address becomes a link.
 */
const SOURCES: Record<string, string> = {
  "standup-ai": "Standup AI",
  slack: "Slack",
};

export function issueSourceLink(issue: {
  externalSource: string | null;
  externalUrl: string | null;
}): { href: string; label: string } | null {
  if (!issue.externalSource || !issue.externalUrl) return null;
  let url: URL;
  try {
    url = new URL(issue.externalUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  return { href: url.href, label: `Open in ${SOURCES[issue.externalSource] ?? issue.externalSource}` };
}
