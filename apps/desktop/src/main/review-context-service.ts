import { createHash, randomBytes } from "node:crypto";
import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import {
  calculateProgress,
  createReviewLineageId,
  createReviewTargetId,
  resolveReviewStates,
  type ReviewTarget
} from "@difftray/core";
import {
  getWorktreeInfo,
  loadBranchDiffSummaries,
  loadCommitDiffSummaries,
  loadWorkingTreeDiffSummaries,
  loadBranchReviewTarget,
  loadCommitReviewTarget,
  loadDiffSettingsFingerprint,
  loadWorkingTreeReviewTarget,
  loadBranchFileDiff,
  loadCommitFileDiff,
  loadWorkingTreeFileDiff,
  loadBranchFileDiffSummary,
  loadCommitFileDiffSummary,
  loadWorkingTreeFileDiffSummary,
  type DiffLoadProgress
} from "@difftray/git";
import {
  AgentContextCapacityError,
  type DifftrayStorage,
  type StoredProjectRecord
} from "@difftray/storage";
import {
  AgentProtocolError,
  CONTEXT_TTL_MS,
  MAX_LIVE_CONTEXTS,
  MAX_CONTEXT_FILES,
  type AgentSelector,
  type ExplicitAgentSelector,
  type AgentReviewContext,
  type AgentContextFile
} from "../shared/agent-protocol.js";
import {
  carryRewrittenCommitReview,
  followRewrittenSelection,
  type CommitCarryGit,
  type FollowedCommit
} from "./commit-rewrite-carry.js";
import { reanchorStaleComments } from "./feedback-reanchor.js";
import { baselineStaleBefore, isBaselineEligible } from "./review-baseline.js";
import { pruneCarryOverMarks } from "./review-mark-lineage.js";
import {
  fileDiffFromGit,
  reviewTargetFromGit,
  reviewTargetRecord
} from "./view-models.js";

export function selectedReviewSelector(
  project: StoredProjectRecord
): ExplicitAgentSelector {
  if (project.defaultDiffTargetMode === "branch" && project.defaultBaseRef)
    return { kind: "branch", base: project.defaultBaseRef };
  if (project.defaultDiffTargetMode === "commit" && project.defaultCommitRef)
    return { kind: "commit", commit: project.defaultCommitRef };
  return { kind: "working-tree" };
}
export async function loadExplicitReviewTarget(
  repoPath: string,
  selector: ExplicitAgentSelector
): Promise<ReviewTarget> {
  return reviewTargetFromGit(
    selector.kind === "branch"
      ? await loadBranchReviewTarget(repoPath, selector.base)
      : selector.kind === "commit"
        ? await loadCommitReviewTarget(repoPath, selector.commit)
        : (await loadWorkingTreeReviewTarget(repoPath)).reviewTarget
  );
}
export async function loadExplicitReviewState(
  storage: DifftrayStorage,
  project: StoredProjectRecord,
  selector: ExplicitAgentSelector,
  showGeneratedFiles: boolean,
  onProgress?: (progress: DiffLoadProgress) => void,
  options: { readonly git?: CommitCarryGit } = {}
) {
  const loadStartedAt = new Date().toISOString();
  const result = await loadSelectorSummaries(project.path, selector, onProgress);
  const reviewTarget = reviewTargetFromGit(result.reviewTarget);
  const reviewTargetId = createReviewTargetId(reviewTarget);
  storage.upsertReviewTarget(reviewTargetRecord(reviewTargetId, reviewTarget));
  const diffs = result.files.map(fileDiffFromGit);
  if (reviewTarget.kind === "commit") {
    try {
      await carryRewrittenCommitReview(
        storage,
        project,
        reviewTarget,
        reviewTargetId,
        diffs,
        options.git ? { git: options.git } : {}
      );
    } catch (error) {
      console.warn("Could not carry rewritten commit reviews", error);
    }
  }
  const states = resolveReviewStates({
    diffs,
    lineageMarks: pruneCarryOverMarks(
      storage,
      reviewTarget,
      reviewTargetId,
      new Set(diffs.map((diff) => diff.newPath)),
      loadStartedAt
    ),
    marks: storage.listReviewMarks(reviewTargetId),
    reviewTarget,
    showGeneratedFiles
  });
  if (reviewTarget.kind === "commit") {
    try {
      await reanchorStaleComments(storage, project, reviewTarget, reviewTargetId, states);
    } catch (error) {
      console.warn("Could not re-anchor review comments", error);
    }
  }
  const lineageId = createReviewLineageId(reviewTarget);
  const baselinePaths = storage.reconcileReviewBaselines({
    diffPaths: new Set(diffs.map((diff) => diff.newPath)),
    ...(lineageId ? { lineageId } : {}),
    loadStartedAt,
    projectId: project.id,
    reviewTargetId,
    staleBefore: baselineStaleBefore(loadStartedAt)
  });
  const files = states.map((state, index) => {
    const summary = result.files[index];
    if (!summary) throw new Error(`Review summary missing for ${state.path}`);
    return state.invalidated &&
      baselinePaths.has(state.path) &&
      isBaselineEligible(reviewTarget, summary)
      ? { sinceReviewAvailable: true as const, state, summary }
      : { state, summary };
  });
  return { files, progress: calculateProgress(states), reviewTarget, reviewTargetId };
}
// Reads Git only, so excerpt capture can list the files of a target without storage writes.
export async function loadTargetSummaries(
  projectPath: string,
  selector: ExplicitAgentSelector
) {
  const result = await loadSelectorSummaries(projectPath, selector);
  return { reviewTarget: reviewTargetFromGit(result.reviewTarget), files: result.files };
}
function loadSelectorSummaries(
  projectPath: string,
  selector: ExplicitAgentSelector,
  onProgress?: (progress: DiffLoadProgress) => void
) {
  const options = onProgress ? { onProgress } : {};
  return selector.kind === "branch"
    ? loadBranchDiffSummaries(projectPath, selector.base, options)
    : selector.kind === "commit"
      ? loadCommitDiffSummaries(projectPath, selector.commit, options)
      : loadWorkingTreeDiffSummaries(projectPath, options);
}
export function loadExplicitFileDiff(
  repoPath: string,
  target: ReviewTarget,
  filePath: string,
  previousPath?: string
) {
  return target.kind === "branch"
    ? loadBranchFileDiff(repoPath, target.baseRefName, filePath, previousPath)
    : target.kind === "commit"
      ? loadCommitFileDiff(repoPath, target.commitSha, filePath, previousPath)
      : loadWorkingTreeFileDiff(repoPath, filePath, previousPath);
}

export function loadExplicitFileSummary(
  repoPath: string,
  target: ReviewTarget,
  filePath: string,
  previousPath?: string
) {
  return target.kind === "branch"
    ? loadBranchFileDiffSummary(repoPath, target.baseRefName, filePath, previousPath)
    : target.kind === "commit"
      ? loadCommitFileDiffSummary(repoPath, target.commitSha, filePath, previousPath)
      : loadWorkingTreeFileDiffSummary(repoPath, filePath, previousPath);
}

function hash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
async function repositoryIdentity(repoPath: string) {
  try {
    const info = await getWorktreeInfo(await realpath(repoPath));
    const [canonicalWorktreePath, gitDir, commonGitDir] = await Promise.all([
      realpath(info.root),
      realpath(info.gitDir),
      realpath(info.commonGitDir)
    ]);
    const identities = await Promise.all(
      [canonicalWorktreePath, gitDir, commonGitDir].map(async (entry) => {
        const value = await stat(entry);
        return [entry, value.dev, value.ino, value.birthtimeMs];
      })
    );
    return {
      canonicalWorktreePath,
      gitDir,
      commonGitDir,
      repositoryIdentity: hash(identities)
    };
  } catch {
    throw new AgentProtocolError(
      "repository_missing",
      "Repository is missing or unavailable."
    );
  }
}

export function createReviewContextService(
  storage: DifftrayStorage,
  options: {
    readonly now?: () => number;
    readonly ttl?: number;
    readonly maxContexts?: number;
    // Runs in the background after the project row is stored; never awaited.
    readonly refreshProjectRepository?: (project: StoredProjectRecord) => Promise<void>;
    // True while a follow must not change the selection, such as during an agent open.
    readonly isFollowHeld?: (projectId: string) => boolean;
    // Called after a selected inspect moved the selection to a rewritten commit.
    readonly onFollowed?: (projectId: string, followed: FollowedCommit) => void;
  } = {}
) {
  const now = options.now ?? Date.now;
  async function snapshot(
    project: StoredProjectRecord,
    selector: ExplicitAgentSelector,
    showGeneratedFiles: boolean
  ) {
    const before = await loadExplicitReviewTarget(project.path, selector);
    const loaded = await loadExplicitReviewState(
      storage,
      project,
      selector,
      showGeneratedFiles
    );
    const after = await loadExplicitReviewTarget(project.path, selector);
    if (
      createReviewTargetId(before) !== loaded.reviewTargetId ||
      createReviewTargetId(after) !== loaded.reviewTargetId
    ) {
      throw new AgentProtocolError(
        "stale_review",
        "Review target changed while loading; inspect again."
      );
    }
    if (loaded.files.length > MAX_CONTEXT_FILES)
      throw new AgentProtocolError("limit_exceeded", "Too many files in review context.");
    const files: AgentContextFile[] = loaded.files
      .map(({ state, summary }) => ({
        path: state.path,
        ...(summary.oldPath ? { previousPath: summary.oldPath } : {}),
        diffHash: state.diffHash,
        kind:
          summary.content.kind === "binary" && !summary.binary
            ? "text"
            : summary.content.kind,
        visible: state.visible
      }))
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    return {
      reviewTarget: loaded.reviewTarget,
      reviewTargetId: loaded.reviewTargetId,
      files,
      snapshotHash: hash([loaded.reviewTargetId, files, showGeneratedFiles])
    };
  }
  async function inspect(
    repoPath: string,
    requested: AgentSelector
  ): Promise<AgentReviewContext> {
    const identity = await repositoryIdentity(repoPath);
    const canonical = identity.canonicalWorktreePath;
    let project = storage.getProjectByPath(canonical);
    if (!project) {
      storage.upsertProject({
        id: canonical,
        path: canonical,
        name: path.basename(canonical)
      });
      project = storage.getProject(canonical);
    }
    if (!project)
      throw new AgentProtocolError("internal_error", "Unable to register repository.");
    void options.refreshProjectRepository?.(project).catch(() => undefined);
    if (requested.kind === "selected") {
      try {
        const followed = await followRewrittenSelection(
          storage,
          project,
          options.isFollowHeld ? { isFollowHeld: options.isFollowHeld } : {}
        );
        project = followed.project;
        if (followed.followed) options.onFollowed?.(project.id, followed.followed);
      } catch (error) {
        console.warn("Could not follow the rewritten selected commit", error);
      }
    }
    const selector =
      requested.kind === "selected" ? selectedReviewSelector(project) : requested;
    const showGeneratedFiles = storage.getAppSettings().showGeneratedFiles;
    let loaded;
    let diffSettingsHash: string | undefined;
    try {
      // Taken first: a change during the load fails the next validation.
      if (selector.kind !== "working-tree")
        diffSettingsHash = await loadDiffSettingsFingerprint(canonical);
      loaded = await snapshot(project, selector, showGeneratedFiles);
    } catch (error) {
      if (error instanceof AgentProtocolError) throw error;
      throw new AgentProtocolError(
        "invalid_target",
        "Cannot resolve the requested target."
      );
    }
    const pinnedSelector: ExplicitAgentSelector =
      loaded.reviewTarget.kind === "commit"
        ? { kind: "commit", commit: loaded.reviewTarget.commitSha }
        : selector;
    const context: AgentReviewContext = {
      id: `ctx_${randomBytes(16).toString("hex")}`,
      projectId: project.id,
      ...identity,
      selector: pinnedSelector,
      ...loaded,
      ...(diffSettingsHash ? { diffSettingsHash } : {}),
      showGeneratedFiles,
      createdAt: now(),
      expiresAt: now() + (options.ttl ?? CONTEXT_TTL_MS)
    };
    // snapshot() already bracketed the load with target checks; a working-tree
    // edit during it leaves a hash that the next read's validation rejects.
    const after = await repositoryIdentity(canonical);
    if (after.repositoryIdentity !== identity.repositoryIdentity)
      throw new AgentProtocolError(
        "stale_review",
        "Repository identity changed; inspect again."
      );
    try {
      storage.createAgentReviewContext(
        {
          id: context.id,
          projectId: project.id,
          contextJson: JSON.stringify(context),
          expiresAt: context.expiresAt
        },
        { now: now(), maxContexts: options.maxContexts ?? MAX_LIVE_CONTEXTS }
      );
    } catch (error) {
      if (error instanceof AgentContextCapacityError)
        throw new AgentProtocolError("limit_exceeded", error.message);
      throw error;
    }
    return context;
  }
  async function validateSnapshot(context: AgentReviewContext): Promise<void> {
    const identity = await repositoryIdentity(context.canonicalWorktreePath);
    if (
      identity.repositoryIdentity !== context.repositoryIdentity ||
      identity.gitDir !== context.gitDir ||
      identity.commonGitDir !== context.commonGitDir
    )
      throw new AgentProtocolError(
        "stale_review",
        "Repository identity changed; inspect again."
      );
    const project = storage.getProject(context.projectId);
    if (project?.path !== context.canonicalWorktreePath)
      throw new AgentProtocolError(
        "repository_missing",
        "Context repository is no longer registered."
      );
    try {
      // Commit and branch diffs are fixed by the SHAs in the target id plus the
      // attributes and diff config, so checking those proves the snapshot. Only
      // working-tree content (or an older context without the fingerprint)
      // needs the full reload.
      const unchanged =
        context.selector.kind === "working-tree" || !context.diffSettingsHash
          ? (await snapshot(project, context.selector, context.showGeneratedFiles))
              .snapshotHash === context.snapshotHash
          : createReviewTargetId(
              await loadExplicitReviewTarget(project.path, context.selector)
            ) === context.reviewTargetId &&
            (await loadDiffSettingsFingerprint(project.path)) ===
              context.diffSettingsHash;
      const after = await repositoryIdentity(context.canonicalWorktreePath);
      if (!unchanged || after.repositoryIdentity !== context.repositoryIdentity)
        throw new AgentProtocolError("stale_review", "Review changed; inspect again.");
    } catch (error) {
      if (error instanceof AgentProtocolError) throw error;
      throw new AgentProtocolError(
        "stale_review",
        "Context target no longer resolves; inspect again."
      );
    }
  }
  async function validate(id: string): Promise<AgentReviewContext> {
    const stored = storage.getAgentReviewContext(id);
    if (!stored)
      throw new AgentProtocolError(
        "context_missing",
        "Context not found; inspect again."
      );
    if (stored.expiresAt <= now())
      throw new AgentProtocolError("context_expired", "Context expired; inspect again.");
    const context = JSON.parse(stored.contextJson) as AgentReviewContext;
    await validateSnapshot(context);
    return context;
  }
  /**
   * `live` reads touch repository content and are checked again afterwards so a
   * change during the read cannot escape. Manifest and database reads are not:
   * the context's file list is frozen and feedback cursors carry their own
   * version.
   */
  async function withContext<T>(
    id: string,
    options: { readonly live: boolean },
    read: (context: AgentReviewContext) => Promise<T>
  ): Promise<T> {
    const context = await validate(id);
    const result = await read(context);
    if (options.live) await validate(id);
    return result;
  }
  return { inspect, validate, withContext };
}
