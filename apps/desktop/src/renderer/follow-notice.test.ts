import { describe, expect, it } from "vitest";

import { followNoticeMessage, followNoticeToShow } from "./follow-notice.js";

describe("followNoticeMessage", () => {
  it("names the new commit and the commit it was rewritten from", () => {
    expect(followNoticeMessage({ fromShortSha: "abc", toShortSha: "def" })).toBe(
      "Now showing def, rewritten from abc"
    );
  });
});

describe("followNoticeToShow", () => {
  const notice = {
    fromShortSha: "aaaaaaaaaaaa",
    occurrenceId: `${"b".repeat(40)}@1`,
    toShortSha: "bbbbbbbbbbbb",
    toSha: "b".repeat(40)
  };
  const onCommit = (commitSha: string, projectId = "project-1") => ({
    project: { id: projectId },
    reviewTarget: { commitSha, kind: "commit" as const }
  });
  const stored = { projectId: "project-1", notice };

  it("shows the workspace's notice once per occurrence", () => {
    const workspace = { ...onCommit(notice.toSha), followedCommit: notice };

    expect(followNoticeToShow(workspace, undefined, new Set())).toEqual(notice);
    expect(followNoticeToShow(workspace, undefined, new Set([notice.occurrenceId]))).toBe(
      undefined
    );
  });

  it("shows a stored notice when the replayed workspace lands without one", () => {
    expect(followNoticeToShow(onCommit(notice.toSha), stored, new Set())).toEqual(notice);
    expect(followNoticeToShow(onCommit("c".repeat(40)), stored, new Set())).toBe(
      undefined
    );
    expect(
      followNoticeToShow(onCommit(notice.toSha), stored, new Set([notice.occurrenceId]))
    ).toBe(undefined);
  });

  it("never shows a stored notice in another project at the same commit", () => {
    expect(
      followNoticeToShow(onCommit(notice.toSha, "project-2"), stored, new Set())
    ).toBe(undefined);
  });

  it("shows nothing for a cached tab whose notice was already shown", () => {
    const cached = { ...onCommit(notice.toSha), followedCommit: notice };
    const shown = new Set([notice.occurrenceId]);

    expect(followNoticeToShow(cached, undefined, shown)).toBe(undefined);
  });
});
