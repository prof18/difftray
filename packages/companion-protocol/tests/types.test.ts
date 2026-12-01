import { describe, expect, expectTypeOf, it } from "vitest";

import {
  COMPANION_CAPABILITY_FILE_COMMENTS_REVIEW_NOTES,
  COMPANION_CAPABILITY_REVIEW_SINCE
} from "../src/index.js";

import type {
  FileDiffStatus,
  ProjectReviewSummaryView,
  ReviewCommentSide,
  ReviewFileDiffContentView,
  ReviewFileView,
  ReviewProgressView,
  ReviewWorkspaceView
} from "../src/index.js";

describe("view model types", () => {
  it("exports the desktop review view shapes without core dependencies", () => {
    expectTypeOf<FileDiffStatus>().toEqualTypeOf<
      "added" | "deleted" | "modified" | "mode_changed" | "renamed"
    >();
    expectTypeOf<ReviewCommentSide>().toEqualTypeOf<"additions" | "deletions">();

    expectTypeOf<ProjectReviewSummaryView>().toMatchTypeOf<{
      readonly attentionCount: number;
      readonly progress: ReviewProgressView;
    }>();
    expectTypeOf<ReviewFileView>().toMatchTypeOf<{
      readonly diffHash: string;
      readonly path: string;
      readonly status: FileDiffStatus;
    }>();
    expectTypeOf<ReviewFileDiffContentView>().toMatchTypeOf<{
      readonly patch: string;
      readonly status: FileDiffStatus;
    }>();
    expectTypeOf<ReviewWorkspaceView["reviewTarget"]>().toMatchTypeOf<{
      readonly headSha: string;
      readonly kind: "branch" | "commit" | "working_tree";
    }>();
  });
});

describe("capabilities", () => {
  it("names the file comments and review notes capability", () => {
    expect(COMPANION_CAPABILITY_FILE_COMMENTS_REVIEW_NOTES).toBe(
      "file-comments-review-notes-v1"
    );
  });
  it("exports the since-review capability and the optional file flag", () => {
    expect(COMPANION_CAPABILITY_REVIEW_SINCE).toBe("review-since-v1");
    expectTypeOf<ReviewFileView["sinceReviewAvailable"]>().toEqualTypeOf<
      true | undefined
    >();
  });
});
