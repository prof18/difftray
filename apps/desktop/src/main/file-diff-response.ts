import type { FileDiffContentKind } from "@difftray/companion-protocol";

import type { ReviewFileDiffContentView } from "./view-models.js";

export type LoadedProjectFileDiff = {
  readonly content: ReviewFileDiffContentView;
  readonly contentKind: FileDiffContentKind;
  readonly diffHash: string;
  readonly reviewTargetId: string;
};

/**
 * The companion `/files/diff` body. The phone accepts exactly these three keys,
 * so it is built explicitly instead of spreading the loaded diff.
 */
export function companionFileDiffResponse(
  diff: LoadedProjectFileDiff,
  workspaceFile: { readonly diffHash: string }
): {
  readonly content: ReviewFileDiffContentView;
  readonly contentKind: FileDiffContentKind;
  readonly diffHash: string;
} {
  return {
    content: diff.content,
    contentKind: diff.contentKind,
    diffHash: workspaceFile.diffHash
  };
}

/** The desktop diff content, or null when it belongs to another target than the displayed one. */
export function displayedFileDiffContent(
  diff: LoadedProjectFileDiff | null,
  expectedReviewTargetId: string | undefined
): ReviewFileDiffContentView | null {
  if (!diff) return null;
  if (
    expectedReviewTargetId !== undefined &&
    diff.reviewTargetId !== expectedReviewTargetId
  )
    return null;
  return diff.content;
}
