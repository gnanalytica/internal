import { describe, expect, it } from "vitest";

import { issueSourceLink } from "./issue-source";

describe("issueSourceLink", () => {
  it("links a task back to the record it was filed from", () => {
    expect(issueSourceLink({ externalSource: "standup-ai", externalUrl: "https://standup.gnanalytica.com/tasks?task=1" })).toEqual({
      href: "https://standup.gnanalytica.com/tasks?task=1",
      label: "Open in Standup AI",
    });
  });

  it("names a source it doesn't know by its own id", () => {
    expect(issueSourceLink({ externalSource: "jira", externalUrl: "https://j.example/1" })?.label).toBe("Open in jira");
  });

  it("makes no link of a task people created, or of an address that isn't the web", () => {
    expect(issueSourceLink({ externalSource: null, externalUrl: null })).toBeNull();
    expect(issueSourceLink({ externalSource: "standup-ai", externalUrl: null })).toBeNull();
    expect(issueSourceLink({ externalSource: "standup-ai", externalUrl: "javascript:alert(1)" })).toBeNull();
    expect(issueSourceLink({ externalSource: "standup-ai", externalUrl: "/relative" })).toBeNull();
  });
});
