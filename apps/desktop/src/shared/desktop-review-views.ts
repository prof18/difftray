import type { ReviewWorkspaceView } from "@difftray/companion-protocol";

/** A selection that followed its rewritten commit. */
export type FollowedCommitView = {
  readonly fromShortSha: string;
  readonly toShortSha: string;
  /** The full destination SHA. */
  readonly toSha: string;
  /** Unique to this follow, so a notice shows once however often a view repeats it. */
  readonly occurrenceId: string;
};

export type DesktopReviewWorkspaceView = ReviewWorkspaceView & {
  /** Desktop only; the companion server removes it. */
  readonly followedCommit?: FollowedCommitView;
};
