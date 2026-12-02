import type {
  ProjectClosedEvent,
  ProjectClosedReason
} from "../shared/project-closed.js";

export type UpdatePhase =
  | { readonly kind: "idle" }
  | { readonly kind: "checking" }
  | { readonly kind: "available"; readonly version: string }
  | { readonly kind: "downloading"; readonly percent: number; readonly version: string }
  | { readonly kind: "downloaded"; readonly version: string }
  | { readonly kind: "error"; readonly message: string };

export type UpdatePhaseListener = (phase: UpdatePhase) => void;

export type ApplicationCommand =
  | "file-show-in-finder"
  | "open-settings"
  | "repository-close"
  | "repository-forget"
  | "repository-refresh"
  | "repository-show-in-finder"
  | "repository-worktrees"
  | "view-filter-files"
  | "view-go-to-file"
  | "view-split-diff"
  | "view-toggle-file-list"
  | "view-toggle-ignore-whitespace"
  | "view-toggle-rendered-view"
  | "view-toggle-wrap-lines"
  | "view-unified-diff";

export function parseApplicationCommand(
  payload: unknown
): ApplicationCommand | undefined {
  switch (payload) {
    case "file-show-in-finder":
    case "open-settings":
    case "repository-close":
    case "repository-forget":
    case "repository-refresh":
    case "repository-show-in-finder":
    case "repository-worktrees":
    case "view-filter-files":
    case "view-go-to-file":
    case "view-split-diff":
    case "view-toggle-file-list":
    case "view-toggle-ignore-whitespace":
    case "view-toggle-rendered-view":
    case "view-toggle-wrap-lines":
    case "view-unified-diff":
      return payload;
    default:
      return undefined;
  }
}

export type ProjectWatchReason =
  | "deleted"
  | "git_metadata"
  // Sent only when the selected commit followed its rewrite.
  | "selection_followed"
  | "watcher_error"
  | "worktree";

/** The follow a "selection_followed" event reports. */
export type FollowedSelection = {
  readonly fromShortSha: string;
  readonly occurrenceId: string;
  readonly toShortSha: string;
  readonly toSha: string;
};

export type ProjectChangedEvent = {
  readonly errorMessage?: string;
  readonly followed?: FollowedSelection;
  readonly projectId: string;
  readonly projectPath: string;
  readonly reasons: readonly ProjectWatchReason[];
  readonly sequence: number;
};

export type ProjectChangedListener = (event: ProjectChangedEvent) => void;

export type ProjectLoadProgressPhase =
  | "loading_files"
  | "preparing_workspace"
  | "resolving_review_state"
  | "resolving_target"
  | "scanning_files";

export type ProjectLoadProgressView = {
  readonly loadedFiles?: number;
  readonly message: string;
  readonly path?: string;
  readonly phase: ProjectLoadProgressPhase;
  readonly projectId: string;
  readonly projectName: string;
  readonly projectPath: string;
  readonly totalFiles?: number;
};

export type ProjectLoadProgressListener = (progress: ProjectLoadProgressView) => void;

export type RepositoryScanProgressView = {
  readonly rootId: string;
  readonly scannedDirectories: number;
  readonly skippedDirectories: number;
  readonly status: "cancelled" | "complete" | "failed" | "scanning";
};

export type WorktreeLabelsChangedEvent = {
  readonly worktreeId: string;
  readonly worktreePath: string;
};

export function parseProjectClosedEvent(
  payload: unknown
): ProjectClosedEvent | undefined {
  if (!isRecord(payload) || typeof payload.projectId !== "string") {
    return undefined;
  }

  const reason = payload.reason ?? "closed";

  if (!isProjectClosedReason(reason)) {
    return undefined;
  }

  return { projectId: payload.projectId, reason };
}

function isProjectClosedReason(value: unknown): value is ProjectClosedReason {
  return value === "closed" || value === "vanished";
}

export function parseWorktreeLabelsChangedEvent(
  payload: unknown
): WorktreeLabelsChangedEvent | undefined {
  if (!isRecord(payload)) {
    return undefined;
  }

  const { worktreeId, worktreePath } = payload;

  if (
    Object.keys(payload).length !== 2 ||
    typeof worktreeId !== "string" ||
    typeof worktreePath !== "string"
  ) {
    return undefined;
  }

  return { worktreeId, worktreePath };
}

export function parseProjectChangedEvent(
  payload: unknown
): ProjectChangedEvent | undefined {
  if (!isRecord(payload)) {
    return undefined;
  }

  const { errorMessage, followed, projectId, projectPath, reasons, sequence } = payload;

  if (
    typeof projectId !== "string" ||
    typeof projectPath !== "string" ||
    typeof sequence !== "number" ||
    !Array.isArray(reasons) ||
    !reasons.every(isProjectWatchReason)
  ) {
    return undefined;
  }

  return {
    ...(typeof errorMessage === "string" ? { errorMessage } : {}),
    ...(isFollowedSelection(followed) ? { followed } : {}),
    projectId,
    projectPath,
    reasons,
    sequence
  };
}

function isFollowedSelection(value: unknown): value is FollowedSelection {
  return (
    isRecord(value) &&
    typeof value.fromShortSha === "string" &&
    typeof value.occurrenceId === "string" &&
    typeof value.toShortSha === "string" &&
    typeof value.toSha === "string"
  );
}

export function parseProjectLoadProgress(
  payload: unknown
): ProjectLoadProgressView | undefined {
  if (!isRecord(payload)) {
    return undefined;
  }

  const {
    loadedFiles,
    message,
    path,
    phase,
    projectId,
    projectName,
    projectPath,
    totalFiles
  } = payload;

  if (
    typeof message !== "string" ||
    !isProjectLoadProgressPhase(phase) ||
    typeof projectId !== "string" ||
    typeof projectName !== "string" ||
    typeof projectPath !== "string"
  ) {
    return undefined;
  }

  return {
    ...(typeof loadedFiles === "number" ? { loadedFiles } : {}),
    message,
    ...(typeof path === "string" ? { path } : {}),
    phase,
    projectId,
    projectName,
    projectPath,
    ...(typeof totalFiles === "number" ? { totalFiles } : {})
  };
}

export function parseUpdatePhase(payload: unknown): UpdatePhase | undefined {
  if (!isRecord(payload)) {
    return undefined;
  }

  const { kind } = payload;

  switch (kind) {
    case "idle":
    case "checking":
      return { kind };
    case "available":
    case "downloaded":
      return typeof payload.version === "string"
        ? { kind, version: payload.version }
        : undefined;
    case "downloading":
      return typeof payload.version === "string" && typeof payload.percent === "number"
        ? { kind, percent: payload.percent, version: payload.version }
        : undefined;
    case "error":
      return typeof payload.message === "string"
        ? { kind, message: payload.message }
        : undefined;
    default:
      return undefined;
  }
}

export function parseRepositoryScanProgress(
  payload: unknown
): RepositoryScanProgressView | undefined {
  if (!isRecord(payload)) {
    return undefined;
  }

  const { rootId, scannedDirectories, skippedDirectories, status } = payload;

  if (
    typeof rootId !== "string" ||
    !isNonNegativeSafeInteger(scannedDirectories) ||
    !isNonNegativeSafeInteger(skippedDirectories) ||
    !isRepositoryScanStatus(status)
  ) {
    return undefined;
  }

  return { rootId, scannedDirectories, skippedDirectories, status };
}

function isProjectWatchReason(value: unknown): value is ProjectWatchReason {
  return (
    value === "deleted" ||
    value === "git_metadata" ||
    value === "selection_followed" ||
    value === "watcher_error" ||
    value === "worktree"
  );
}

function isProjectLoadProgressPhase(value: unknown): value is ProjectLoadProgressPhase {
  return (
    value === "loading_files" ||
    value === "preparing_workspace" ||
    value === "resolving_review_state" ||
    value === "resolving_target" ||
    value === "scanning_files"
  );
}

function isRepositoryScanStatus(
  value: unknown
): value is RepositoryScanProgressView["status"] {
  return (
    value === "cancelled" ||
    value === "complete" ||
    value === "failed" ||
    value === "scanning"
  );
}

function isNonNegativeSafeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
