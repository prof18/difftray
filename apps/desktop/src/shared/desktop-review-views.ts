import type {
  ReviewCommentView,
  ReviewFileCommentView,
  ReviewWorkspaceView
} from "@difftray/companion-protocol";

/** A selection that followed its rewritten commit. */
export type FollowedCommitView = {
  readonly fromShortSha: string;
  readonly toShortSha: string;
  /** The full destination SHA. */
  readonly toSha: string;
  /** Unique to this follow, so a notice shows once however often a view repeats it. */
  readonly occurrenceId: string;
};

export type OutdatedExcerptLineView = {
  readonly kind: "commented" | "context";
  readonly lineNumber: number;
  readonly text: string;
};

export type DesktopReviewCommentView = ReviewCommentView & {
  /** Desktop only; the companion server removes outdated comments. */
  readonly outdated?: { readonly excerpt: readonly OutdatedExcerptLineView[] };
};

export type DesktopReviewFileCommentView = ReviewFileCommentView & {
  /** Desktop only; the companion server removes outdated comments. */
  readonly outdated?: { readonly patch: readonly string[] };
};

export type DesktopReviewWorkspaceView = Omit<
  ReviewWorkspaceView,
  "comments" | "fileComments"
> & {
  readonly comments: readonly DesktopReviewCommentView[];
  readonly fileComments?: readonly DesktopReviewFileCommentView[];
  /** Desktop only; the companion server removes it. */
  readonly followedCommit?: FollowedCommitView;
};
