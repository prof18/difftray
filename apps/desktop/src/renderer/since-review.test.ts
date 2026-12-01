import { describe, expect, it } from "vitest";

import {
  fileCommentDisabledTitle,
  sinceReviewBaseNoticeText,
  sinceReviewDiff,
  sinceReviewNotice,
  sinceReviewNoticeText,
  sinceReviewOffered,
  sinceReviewUsable
} from "./since-review.js";

function file(patch: Partial<ReviewFileView> = {}): ReviewFileView {
  return {
    additions: 1,
    deletions: 0,
    diffHash: "h1",
    diffLoaded: true,
    generated: false,
    invalidated: true,
    newText: "current\n",
    oldText: "old\n",
    path: "a.txt",
    patch: "FULL-PATCH",
    reviewable: true,
    reviewed: false,
    sinceReviewAvailable: true,
    status: "modified",
    visible: true,
    ...patch
  };
}

function without(key: "newText" | "patch" | "sinceReviewAvailable"): ReviewFileView {
  return Object.fromEntries(
    Object.entries(file()).filter(([name]) => name !== key)
  ) as ReviewFileView;
}

const baseline = {
  baseChanged: false,
  reviewedDiffHash: "h0",
  text: "reviewed\n"
} satisfies ReviewedBaselineView;

describe("sinceReviewOffered", () => {
  it("is true for a loaded, invalidated text file with a saved text", () => {
    expect(sinceReviewOffered(file())).toBe(true);
  });

  it("is false when any condition is missing", () => {
    expect(sinceReviewOffered(file({ invalidated: false }))).toBe(false);
    expect(sinceReviewOffered(without("sinceReviewAvailable"))).toBe(false);
    expect(sinceReviewOffered(file({ diffLoaded: false }))).toBe(false);
    expect(sinceReviewOffered(without("newText"))).toBe(false);
    expect(sinceReviewOffered(without("patch"))).toBe(false);
  });
});

describe("sinceReviewDiff", () => {
  it("diffs the saved text against the current text with an empty patch", () => {
    const diff = sinceReviewDiff(file(), baseline);

    expect(diff).toEqual({
      diffHash: "h1:since:h0",
      newText: "current\n",
      oldText: "reviewed\n",
      patch: "",
      status: "modified"
    });
    expect(Object.keys(diff).sort()).toEqual([
      "diffHash",
      "newText",
      "oldText",
      "patch",
      "status"
    ]);
    expect(JSON.stringify(diff)).not.toContain("FULL-PATCH");
  });
});

describe("sinceReviewUsable", () => {
  it("is true only when the saved text differs from the current text", () => {
    expect(sinceReviewUsable(file(), baseline)).toBe(true);
    expect(sinceReviewUsable(file(), { ...baseline, text: "current\n" })).toBe(false);
    expect(sinceReviewUsable(file(), null)).toBe(false);
    expect(sinceReviewUsable(file(), undefined)).toBe(false);
  });
});

describe("sinceReviewNotice", () => {
  it("adds the base notice when the old side changed", () => {
    expect(sinceReviewNoticeText).toBe(
      "Changes since your last review. Switch to Full diff to comment."
    );
    expect(sinceReviewBaseNoticeText).toBe(
      "The base also changed since your review, so upstream changes can be mixed in."
    );
    expect(fileCommentDisabledTitle).toBe("Switch to Full diff to comment");
    expect(sinceReviewNotice(baseline)).toBe(sinceReviewNoticeText);
    expect(sinceReviewNotice({ ...baseline, baseChanged: true })).toBe(
      `${sinceReviewNoticeText} ${sinceReviewBaseNoticeText}`
    );
  });
});
