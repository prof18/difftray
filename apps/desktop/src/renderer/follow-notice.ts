/** The toast shown when the selected commit followed its rewrite. */
export function followNoticeMessage(followed: {
  readonly fromShortSha: string;
  readonly toShortSha: string;
}): string {
  return `Now showing ${followed.toShortSha}, rewritten from ${followed.fromShortSha}`;
}

type FollowNotice = {
  readonly fromShortSha: string;
  readonly occurrenceId: string;
  readonly toShortSha: string;
  readonly toSha: string;
};

/** A follow notice kept with the project it belongs to. */
export type StoredFollowNotice = {
  readonly projectId: string;
  readonly notice: FollowNotice;
};

/**
 * The notice to show for this workspace, if any: its own followedCommit, or a
 * notice stored with a replayed follow when the workspace of that project landed
 * on its commit after the main process stopped returning it. Each occurrence
 * shows once.
 */
export function followNoticeToShow(
  workspace:
    | {
        readonly followedCommit?: FollowNotice;
        readonly project: { readonly id: string };
        readonly reviewTarget: { readonly commitSha?: string; readonly kind: string };
      }
    | undefined,
  stored: StoredFollowNotice | undefined,
  shownOccurrences: ReadonlySet<string>
): FollowNotice | undefined {
  const candidate =
    workspace?.followedCommit ??
    (stored && isStoredNoticeFor(workspace, stored) ? stored.notice : undefined);
  return candidate && !shownOccurrences.has(candidate.occurrenceId)
    ? candidate
    : undefined;
}

/** Whether the workspace is the stored notice's project on its destination commit. */
export function isStoredNoticeFor(
  workspace:
    | {
        readonly project: { readonly id: string };
        readonly reviewTarget: { readonly commitSha?: string; readonly kind: string };
      }
    | undefined,
  stored: StoredFollowNotice
): boolean {
  return (
    workspace?.project.id === stored.projectId &&
    workspace.reviewTarget.kind === "commit" &&
    workspace.reviewTarget.commitSha === stored.notice.toSha
  );
}
