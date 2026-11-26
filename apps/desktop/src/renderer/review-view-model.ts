import type { DiffSideFocus } from "./diffs-renderer.js";
import {
  filterFilesByQuery,
  filterFilesByReviewState,
  type ReviewFilter
} from "./file-list-filter.js";

export type DiffMode = "split" | "unified";
export type ReviewDiffTargetMode = "branch" | "commit" | "working_tree";
export type ReviewState = "attention" | "pending" | "reviewed" | "unknown";
export type FileListHeaderMetrics = {
  readonly attentionCount: number;
  readonly attentionPercent: number;
  readonly pendingCount: number;
  readonly pendingPercent: number;
  readonly reviewedCount: number;
  readonly reviewedPercent: number;
  readonly total: number;
};

export function nextPendingPath(
  workspace: ReviewWorkspaceView,
  reviewedPath: string,
  fileFilterQuery = "",
  reviewFilter: ReviewFilter = "all"
): string | undefined {
  const visibleFiles = filterFilesByReviewState(
    filterFilesByQuery(
      workspace.files.filter((file) => file.visible && !file.reviewed),
      fileFilterQuery
    ),
    reviewFilter
  );
  const reviewedIndex = workspace.files.findIndex((file) => file.path === reviewedPath);

  return (
    visibleFiles.find(
      (file) =>
        workspace.files.findIndex((candidate) => candidate.path === file.path) >
        reviewedIndex
    )?.path ?? visibleFiles[0]?.path
  );
}

export function firstVisiblePath(workspace: ReviewWorkspaceView): string | undefined {
  return workspace.files.find((file) => file.visible)?.path;
}

export function visiblePathOrFirst(
  workspace: ReviewWorkspaceView,
  preferredPath: string | undefined
): string | undefined {
  return workspace.files.some((file) => file.path === preferredPath && file.visible)
    ? preferredPath
    : firstVisiblePath(workspace);
}

export function diffTargetLabel(target: ReviewWorkspaceView["reviewTarget"]): string {
  if (target.kind === "branch") {
    return `against ${target.baseRefName ?? "base"}`;
  }

  if (target.kind === "commit") {
    return `commit ${target.commitShortSha ?? target.commitSha ?? "selected"}`;
  }

  return target.headRefName ?? "worktree";
}

export function projectReviewSummary(
  workspace: ReviewWorkspaceView
): ProjectReviewSummaryView {
  return {
    attentionCount: workspace.files.filter((file) => file.visible && file.invalidated)
      .length,
    progress: workspace.progress
  };
}

export function reviewSummariesEqual(
  left: ProjectReviewSummaryView | undefined,
  right: ProjectReviewSummaryView
): boolean {
  if (!left) {
    return false;
  }

  return (
    left.attentionCount === right.attentionCount &&
    left.progress.reviewedVisibleFiles === right.progress.reviewedVisibleFiles &&
    left.progress.totalVisibleReviewableFiles ===
      right.progress.totalVisibleReviewableFiles
  );
}

export function omitProjectReviewSummary(project: RecentProjectView): RecentProjectView {
  const projectWithoutSummary = { ...project };
  delete projectWithoutSummary.reviewSummary;

  return projectWithoutSummary;
}

export function suggestedBaseRef(
  branchRefs: readonly string[],
  headRefName: string | undefined
): string | undefined {
  const preferredRefs = ["origin/main", "main", "origin/master", "master", "develop"];

  return (
    preferredRefs.find(
      (branchRef) => branchRef !== headRefName && branchRefs.includes(branchRef)
    ) ?? branchRefs.find((branchRef) => branchRef !== headRefName)
  );
}

export function reviewState(file: ReviewFileView): ReviewState {
  if (file.invalidated) {
    return "attention";
  }

  return file.reviewed ? "reviewed" : "pending";
}

export function diffSideFocusForFile(
  file: ReviewFileView,
  diffMode: DiffMode,
  requestedFocus: DiffSideFocus
): DiffSideFocus {
  if (diffMode === "unified") {
    return "both";
  }

  if (file.status === "added" || file.status === "deleted") {
    return "both";
  }

  return requestedFocus;
}

export function reviewSummaryState(summary: ProjectReviewSummaryView): ReviewState {
  if (summary.attentionCount > 0) {
    return "attention";
  }

  if (
    summary.progress.totalVisibleReviewableFiles > 0 &&
    summary.progress.reviewedVisibleFiles >= summary.progress.totalVisibleReviewableFiles
  ) {
    return "reviewed";
  }

  return "pending";
}

export function fileListHeaderMetrics({
  attentionCount,
  files
}: {
  readonly attentionCount: number;
  readonly files: readonly ReviewFileView[];
}): FileListHeaderMetrics {
  const pendingCount = files.filter((file) => reviewState(file) === "pending").length;
  const reviewedCount = files.filter((file) => reviewState(file) === "reviewed").length;
  const total = Math.max(files.length, 1);

  return {
    attentionCount,
    attentionPercent: (attentionCount / total) * 100,
    pendingCount,
    pendingPercent: (pendingCount / total) * 100,
    reviewedCount,
    reviewedPercent: (reviewedCount / total) * 100,
    total
  };
}

export function splitPath(path: string): {
  readonly dirname: string;
  readonly filename: string;
} {
  const segments = path.split("/");
  const filename = segments.at(-1) ?? path;
  const dirname = segments.slice(0, -1).join("/");

  return { dirname, filename };
}

const middleTruncationTailLength = 8;

/**
 * Splits a name into a head that may ellipsize and a tail that always stays
 * visible, so truncated names keep their distinguishing end and extension.
 */
export function middleTruncationParts(name: string): {
  readonly head: string;
  readonly tail: string;
} {
  if (name.length <= middleTruncationTailLength + 4) {
    return { head: name, tail: "" };
  }

  return {
    head: name.slice(0, -middleTruncationTailLength),
    tail: name.slice(-middleTruncationTailLength)
  };
}

export function clampIndex(index: number, length: number): number {
  if (length <= 0) {
    return 0;
  }

  if (index < 0) {
    return length - 1;
  }

  if (index >= length) {
    return 0;
  }

  return index;
}

export function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function classList(...classes: readonly (string | undefined)[]): string {
  return classes.filter((className): className is string => Boolean(className)).join(" ");
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unexpected Difftray error.";
}

export function themeModeFromValue(value: string): ThemeMode {
  return value === "dark" || value === "light" || value === "system" ? value : "system";
}
