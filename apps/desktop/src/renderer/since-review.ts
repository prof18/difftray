export type SinceReviewView = "full" | "since";

export const sinceReviewNoticeText =
  "Changes since your last review. Switch to Full diff to comment.";
export const sinceReviewBaseNoticeText =
  "The base also changed since your review, so upstream changes can be mixed in.";
export const fileCommentDisabledTitle = "Switch to Full diff to comment";

// An amber text file whose full diff is loaded and whose reviewed text is saved.
export function sinceReviewOffered(file: ReviewFileView): boolean {
  return (
    file.invalidated &&
    file.sinceReviewAvailable === true &&
    file.diffLoaded &&
    file.newText !== undefined &&
    file.patch !== undefined
  );
}

// The saved text against the current text. The patch stays empty, so a failed
// parse shows the "No textual diff" fallback and never the full patch.
export function sinceReviewDiff(
  file: ReviewFileView,
  baseline: ReviewedBaselineView
): {
  readonly diffHash: string;
  readonly newText: string;
  readonly oldText: string;
  readonly patch: "";
  readonly status: "modified";
} {
  return {
    diffHash: `${file.diffHash}:since:${baseline.reviewedDiffHash}`,
    newText: file.newText ?? "",
    oldText: baseline.text,
    patch: "",
    status: "modified"
  };
}

// False when the saved text equals file.newText: nothing changed since the review.
export function sinceReviewUsable(
  file: ReviewFileView,
  baseline: ReviewedBaselineView | null | undefined
): boolean {
  return baseline !== null && baseline !== undefined && baseline.text !== file.newText;
}

export function sinceReviewNotice(baseline: ReviewedBaselineView): string {
  return baseline.baseChanged
    ? `${sinceReviewNoticeText} ${sinceReviewBaseNoticeText}`
    : sinceReviewNoticeText;
}
