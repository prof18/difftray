import type { ReviewedBaselineView } from "@difftray/companion-protocol";
import { createReviewLineageId, type ReviewTarget } from "@difftray/core";
import { maxTextSnapshotBytes, type GitFileDiffSummary } from "@difftray/git";
import type { DifftrayStorage, ReviewBaselineCapture } from "@difftray/storage";

export const BASELINE_STALE_DAYS = 30;

const dayMs = 24 * 60 * 60 * 1000;

export type BaselineGit = {
  readonly readBlobIdAtRef: (
    repoPath: string,
    ref: string,
    relativePath: string
  ) => Promise<string | null>;
  readonly readNewSideTextSnapshot: (
    repoPath: string,
    newRef: string | undefined,
    relativePath: string
  ) => Promise<string | undefined>;
};

// The refs the diff snapshots read: the new side (undefined for the worktree) and
// the old side.
export function baselineRefs(
  target: ReviewTarget
): { readonly newRef: string | undefined; readonly oldRef: string } | null {
  switch (target.kind) {
    case "working_tree":
      return { newRef: undefined, oldRef: target.headSha };
    case "branch":
      return { newRef: target.headSha, oldRef: target.mergeBaseSha };
    case "commit":
      return { newRef: target.commitSha, oldRef: target.parentSha };
  }
}

// A regular file that still exists. Summaries fingerprint every regular file as
// binary; symlinks, submodules and mode-only changes have their own kinds.
export function isBaselineEligible(
  _target: ReviewTarget,
  summary: Pick<GitFileDiffSummary, "content" | "status">
): boolean {
  return summary.status !== "deleted" && summary.content.kind === "binary";
}

export function baselineStaleBefore(loadStartedAt: string): string {
  return new Date(Date.parse(loadStartedAt) - BASELINE_STALE_DAYS * dayMs).toISOString();
}

// Reads the reviewed new-side text and the old blob id, then checks that the file
// still hashes as marked. Any failure or mismatch stores the mark without a text.
export async function captureReviewBaseline(input: {
  readonly currentDiffHash: () => Promise<string | undefined>;
  readonly expectedDiffHash: string;
  readonly git: BaselineGit;
  readonly path: string;
  readonly previousPath?: string;
  readonly repoPath: string;
  readonly reviewTarget: ReviewTarget;
  readonly status: GitFileDiffSummary["status"];
}): Promise<ReviewBaselineCapture | undefined> {
  try {
    const refs = baselineRefs(input.reviewTarget);
    if (!refs) return undefined;
    const [text, oldBlobId] = await Promise.all([
      input.git.readNewSideTextSnapshot(input.repoPath, refs.newRef, input.path),
      input.status === "added"
        ? Promise.resolve(null)
        : input.git.readBlobIdAtRef(
            input.repoPath,
            refs.oldRef,
            input.previousPath ?? input.path
          )
    ]);
    if (text === undefined) return undefined;
    if (Buffer.byteLength(text, "utf8") > maxTextSnapshotBytes) return undefined;
    if ((await input.currentDiffHash()) !== input.expectedDiffHash) return undefined;
    return { oldBlobId, text };
  } catch {
    return undefined;
  }
}

// The saved text of the file the client shows, read only while the client's target
// and full-diff hash are still current and the file can still have a text.
export async function loadReviewedBaseline(input: {
  /** The file's state computed now; null when it left the diff. */
  readonly currentFile: () => Promise<{
    readonly baselineEligible: boolean;
    readonly diffHash: string;
  } | null>;
  /** The hash of the full diff the client shows; another current hash gives null. */
  readonly expectedDiffHash: string;
  /** The target the client shows; another reviewTargetId gives null. */
  readonly expectedReviewTargetId: string;
  readonly git: Pick<BaselineGit, "readBlobIdAtRef">;
  readonly path: string;
  readonly previousPath?: string;
  readonly repoPath: string;
  readonly reviewTarget: ReviewTarget;
  readonly reviewTargetId: string;
  readonly storage: Pick<DifftrayStorage, "findReviewBaseline">;
}): Promise<ReviewedBaselineView | null> {
  if (input.expectedReviewTargetId !== input.reviewTargetId) return null;
  const current = await input.currentFile();
  if (current?.diffHash !== input.expectedDiffHash || !current.baselineEligible) {
    return null;
  }
  const refs = baselineRefs(input.reviewTarget);
  if (!refs) return null;
  const lineageId = createReviewLineageId(input.reviewTarget);
  const record = input.storage.findReviewBaseline({
    ...(lineageId ? { lineageId } : {}),
    path: input.path,
    reviewTargetId: input.reviewTargetId
  });
  if (!record) return null;
  const oldBlobId = await input.git.readBlobIdAtRef(
    input.repoPath,
    refs.oldRef,
    input.previousPath ?? input.path
  );
  return {
    baseChanged: oldBlobId !== record.oldBlobId,
    reviewedDiffHash: record.reviewedDiffHash,
    text: record.text
  };
}
