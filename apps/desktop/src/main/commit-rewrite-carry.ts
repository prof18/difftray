import { execFile } from "node:child_process";
import { promisify } from "node:util";

import {
  createContentFingerprint,
  createDiffHash,
  createFilePatchIdentity,
  createReviewNoteScopeId,
  matchFileComment,
  parseFeedbackExcerpt,
  type CommitReviewTarget,
  type FileDiff,
  type ReviewTarget
} from "@difftray/core";
import {
  commitContainment,
  listBranchTips,
  loadCommitDiffSummaries,
  loadCommitReviewTarget,
  loadCommitFileDiff,
  loadCommitFilePatch,
  loadCommitFilePatches,
  loadRangePairing,
  mapWithConcurrency,
  pairFromRangePairing,
  resolveCommitAnchor,
  type pairRewrittenCommit,
  type RangePairing,
  type RewrittenCommitInput
} from "@difftray/git";
import type {
  CommentMove,
  DifftrayStorage,
  FileCommentMove,
  MarkMove,
  StoredProjectRecord,
  StoredReviewTargetRecord
} from "@difftray/storage";

import type { FollowedCommitView } from "../shared/desktop-review-views.js";
import {
  fileDiffFromGit,
  reviewTargetFromGit,
  reviewTargetFromRecord
} from "./view-models.js";

/** Commit reviews last used longer ago than this are never pairing candidates. */
export const CANDIDATE_MAX_AGE_DAYS = 30;
const dayMs = 24 * 60 * 60 * 1000;

const candidateConcurrency = 8;
const pairingMemoLimit = 500;
// Keyed by project path, old tip and new tip: candidates sharing a tip pair run
// range-diff once. Holds the promise, so concurrent checks share one Git run.
const rangePairingMemo = new Map<string, Promise<RangePairing | null>>();
// The final pairing of one candidate commit between two tips, so an unpaired
// candidate does not repeat the parent and subject reads on every load.
const candidatePairingMemo = new Map<string, Promise<string | null>>();

export type CommitCarryGit = {
  readonly listBranchTips: typeof listBranchTips;
  readonly isShallowRepository?: (repoPath: string) => Promise<boolean>;
};

export type CommitCarryOptions = {
  readonly branchTips?: ReadonlyMap<string, string>;
  readonly git?: CommitCarryGit;
};

const execFileAsync = promisify(execFile);

/** Whether the repository is a shallow clone; an unknown answer counts as shallow. */
async function isShallowRepository(repoPath: string): Promise<boolean> {
  try {
    const { stdout } = await execFileAsync("git", [
      "-C",
      repoPath,
      "rev-parse",
      "--is-shallow-repository"
    ]);
    return stdout.trim() !== "false";
  } catch {
    return true;
  }
}

/**
 * Records the anchor of a commit review and moves the feedback of earlier reviews
 * whose commit was rewritten into this one. Reads the branch tips once per load.
 */
export async function carryRewrittenCommitReview(
  storage: DifftrayStorage,
  project: StoredProjectRecord,
  reviewTarget: CommitReviewTarget,
  reviewTargetId: string,
  diffs: readonly FileDiff[],
  options: CommitCarryOptions = {}
): Promise<void> {
  // The rows are read before the branch tips: a load that stores a newer tip
  // meanwhile then makes this load's compare-and-set of an older tip fail.
  const row = storage.getReviewTarget(reviewTargetId);
  if (!row) return;
  const candidates = listCandidates(storage, project, reviewTargetId);
  const branchTips =
    options.branchTips ??
    (await (options.git ?? { listBranchTips }).listBranchTips(project.path));
  await recordAnchor(storage, project, reviewTarget, row, branchTips);

  const movedAt = new Date().toISOString();
  const diffsByPath = new Map(diffs.map((diff) => [diff.newPath, diff]));
  const paired = await pairListedCandidates(
    storage,
    project,
    reviewTarget,
    candidates,
    branchTips,
    options.git
  );
  const linked = storage.listReviewTargetsRewrittenTo({
    projectId: project.id,
    sha: reviewTarget.commitSha
  });
  // Only path feedback needs the old commit's summaries; a note moves from storage.
  const linkedWithPathFeedback = linked.filter((source) =>
    holdsPathFeedback(storage, source, diffsByPath)
  );
  const patches = createPatchReader(project.path);

  for (const source of [...paired, ...linkedWithPathFeedback]) {
    if (!source.commitSha) continue;
    let old;
    try {
      old = await loadCommitDiffSummaries(project.path, source.commitSha);
    } catch {
      continue;
    }
    const oldTarget = reviewTargetFromGit(old.reviewTarget);
    if (oldTarget.kind !== "commit") continue;
    const oldDiffs = new Map(
      old.files.map((file) => {
        const diff = fileDiffFromGit(file);
        return [diff.newPath, diff] as const;
      })
    );
    const pair = (path: string) => {
      const newDiff = diffsByPath.get(path);
      const oldDiff = oldDiffs.get(path);
      return newDiff && oldDiff
        ? {
            oldHash: createDiffHash(oldTarget, oldDiff),
            sameContent:
              createContentFingerprint(oldDiff) === createContentFingerprint(newDiff)
          }
        : undefined;
    };
    const samePatches = new Map<string, Promise<boolean>>();
    const samePatch = (path: string): Promise<boolean> => {
      let known = samePatches.get(path);
      if (!known) {
        known = compareFilePatches(path);
        samePatches.set(path, known);
      }
      return known;
    };
    const compareFilePatches = async (path: string): Promise<boolean> => {
      const newDiff = diffsByPath.get(path);
      const oldDiff = oldDiffs.get(path);
      if (!newDiff || !oldDiff) return false;
      const [oldPatch, newPatch] = await Promise.all([
        patches.read(oldTarget, oldDiff),
        patches.read(reviewTarget, newDiff)
      ]);
      const oldIdentity = oldPatch === null ? null : createFilePatchIdentity(oldPatch);
      return (
        oldIdentity !== null &&
        newPatch !== null &&
        oldIdentity === createFilePatchIdentity(newPatch)
      );
    };

    const marks: MarkMove[] = [];
    for (const mark of storage.listReviewMarks(source.id)) {
      const newDiff = diffsByPath.get(mark.path);
      if (!newDiff) continue;
      const paths = pair(mark.path);
      const carries =
        mark.reviewedDiffHash === paths?.oldHash &&
        (paths.sameContent || (await samePatch(mark.path)));
      marks.push({
        path: mark.path,
        fromReviewedDiffHash: mark.reviewedDiffHash,
        reviewedDiffHash: carries
          ? createDiffHash(reviewTarget, newDiff)
          : mark.reviewedDiffHash
      });
    }

    const comments: CommentMove[] = [];
    for (const comment of storage.listReviewComments(source.id)) {
      const newDiff = diffsByPath.get(comment.path);
      if (!newDiff) continue;
      const paths = pair(comment.path);
      const unchanged =
        comment.outdatedAt === null &&
        comment.diffHash === paths?.oldHash &&
        paths.sameContent;
      comments.push({
        id: comment.id,
        fromReviewTargetId: source.id,
        fromDiffHash: comment.diffHash,
        diffHash: unchanged ? createDiffHash(reviewTarget, newDiff) : comment.diffHash,
        lineStart: comment.lineStart,
        lineEnd: comment.lineEnd,
        excerptJson: comment.excerptJson,
        outdated: unchanged ? false : comment.outdatedAt !== null
      });
    }

    const fileComments: FileCommentMove[] = [];
    for (const comment of storage.listReviewFileComments(source.id)) {
      const newDiff = diffsByPath.get(comment.path);
      if (!newDiff) continue;
      const newHash = createDiffHash(reviewTarget, newDiff);
      const paths = pair(comment.path);
      const current = comment.outdatedAt === null && comment.diffHash === paths?.oldHash;
      let matched = current && paths.sameContent;
      if (!matched) {
        const loaded = await loadCommitFileDiff(
          project.path,
          reviewTarget.commitSha,
          comment.path,
          newDiff.oldPath
        );
        matched = matchFileComment({
          excerpt: parseFeedbackExcerpt(comment.excerptJson),
          patch: loaded?.content.kind === "text" ? loaded.content.patch : undefined,
          changeUnchanged: current && (await samePatch(comment.path))
        });
      }
      fileComments.push({
        id: comment.id,
        fromReviewTargetId: source.id,
        fromDiffHash: comment.diffHash,
        diffHash: newHash,
        excerptJson: comment.excerptJson,
        outdated: !matched
      });
    }

    storage.applyCommitCarry({
      projectId: project.id,
      fromReviewTargetId: source.id,
      toReviewTargetId: reviewTargetId,
      marks,
      comments,
      fileComments,
      rewrittenToSha: reviewTarget.commitSha,
      ...expectedAnchorTip(source),
      movedAt
    });
  }

  moveNewestNote(
    storage,
    project,
    reviewTarget,
    reviewTargetId,
    [...paired, ...linked],
    movedAt
  );
}

/** How long a recorded follow notice is returned with each workspace load. */
export const FOLLOW_NOTICE_MS = 30_000;

const maxFollowHops = 10;
const commitShaPattern = /^[0-9a-f]{40}$/i;

/** One follow: its short SHAs, the full destination SHA and an id unique to it. */
export type FollowedCommit = FollowedCommitView;

/** A follow that happened, with when it happened. */
export type FollowNotice = FollowedCommit & { readonly at: number };

// The last follow per project id. Background summaries, the companion and the
// agent's selected path can follow before the renderer loads, so the notice is
// kept here instead of in the load that followed.
const followNotices = new Map<string, FollowNotice>();

/** The project's last follow notice while it is less than FOLLOW_NOTICE_MS old. */
export function followNoticeFor(
  projectId: string,
  now: number = Date.now()
): FollowNotice | undefined {
  const notice = followNotices.get(projectId);
  if (!notice) return undefined;
  if (now - notice.at < FOLLOW_NOTICE_MS) return notice;
  followNotices.delete(projectId);
  return undefined;
}

/**
 * The notice to show with a workspace load, only when the loaded commit is the
 * follow's destination: a selection made after the follow shows none.
 */
export function followedCommitFor(
  projectId: string,
  reviewTarget: ReviewTarget,
  now: number = Date.now()
): FollowedCommit | undefined {
  const notice = followNoticeFor(projectId, now);
  if (
    !notice ||
    reviewTarget.kind !== "commit" ||
    notice.toSha !== reviewTarget.commitSha
  )
    return undefined;
  return {
    fromShortSha: notice.fromShortSha,
    toShortSha: notice.toShortSha,
    toSha: notice.toSha,
    occurrenceId: notice.occurrenceId
  };
}

export type FollowOptions = {
  readonly isFollowHeld?: (projectId: string) => boolean;
  readonly branchTips?: ReadonlyMap<string, string>;
  readonly pair?: typeof pairRewrittenCommit;
};

export type FollowResult = {
  readonly project: StoredProjectRecord;
  readonly branchTips?: ReadonlyMap<string, string>;
  readonly followed?: FollowedCommit;
};

/**
 * Moves the project's selected commit SHA to its rewrite when the selected
 * commit review was carried or pairs with a newer commit on its anchor branch.
 * Writes only through a compare-and-set on the selection, so a selection made
 * while this reads Git wins.
 */
export async function followRewrittenSelection(
  storage: DifftrayStorage,
  project: StoredProjectRecord,
  options: FollowOptions = {}
): Promise<FollowResult> {
  const fromRef = project.defaultCommitRef;
  if (
    options.isFollowHeld?.(project.id) ||
    project.defaultDiffTargetMode !== "commit" ||
    !fromRef ||
    !commitShaPattern.test(fromRef)
  )
    return { project };
  // Git prints lower-case SHAs; fromRef stays as stored for the compare-and-set.
  const selectedSha = fromRef.toLowerCase();
  const selected = storage.findCommitReviewTarget({
    projectId: project.id,
    commitSha: selectedSha
  });
  if (!selected?.anchorBranch || !selected.anchorTipSha) return { project };
  // The carry only pairs reviews used inside the candidate window; following an
  // older one would leave its feedback behind. Loading it refreshes last_used_at,
  // so the next load follows and carries.
  if (Date.parse(selected.lastUsedAt) < Date.now() - CANDIDATE_MAX_AGE_DAYS * dayMs)
    return { project };
  const branchTips = options.branchTips ?? (await listBranchTips(project.path));
  const tip = branchTips.get(selected.anchorBranch);
  if (tip === undefined) return { project, branchTips };
  if (!selected.rewrittenToSha && selected.anchorTipSha === tip)
    return { project, branchTips };

  const destination = await rewriteDestination(
    storage,
    project,
    selectedSha,
    selected,
    branchTips,
    options.pair ?? memoizedPairing()
  );
  if (destination === selectedSha) return { project, branchTips };
  let loaded;
  try {
    // Confirms the commit exists and gives its short SHA: a hop that was never
    // loaded has no review row.
    loaded = await loadCommitReviewTarget(project.path, destination);
  } catch {
    return { project, branchTips };
  }
  if (options.isFollowHeld?.(project.id)) return { project, branchTips };
  const current = () => storage.getProject(project.id) ?? project;
  if (!storage.followProjectCommitRef(project.id, { fromRef, toRef: loaded.commitSha }))
    return { project: current(), branchTips };
  const at = Date.now();
  const followed = {
    fromShortSha: selected.commitShortSha ?? selectedSha.slice(0, 12),
    toShortSha: loaded.commitShortSha,
    toSha: loaded.commitSha,
    occurrenceId: `${loaded.commitSha}@${String(at)}`
  };
  followNotices.set(project.id, { ...followed, at });
  return { project: current(), branchTips, followed };
}

/**
 * Walks from the selected commit along stored links and pairings. Each hop is
 * checked against its own anchor branch's tip; the walk stops at a commit still
 * on its branch, a commit that was never loaded, a pairing that finds nothing,
 * a commit already visited, and before a commit that no longer resolves.
 */
async function rewriteDestination(
  storage: DifftrayStorage,
  project: StoredProjectRecord,
  selectedSha: string,
  selected: StoredReviewTargetRecord,
  branchTips: ReadonlyMap<string, string>,
  pair: typeof pairRewrittenCommit
): Promise<string> {
  let previous = selectedSha;
  let current = selectedSha;
  let review: StoredReviewTargetRecord | null = selected;
  const visited = new Set([current]);
  for (let hop = 0; hop < maxFollowHops && review; hop += 1) {
    const { anchorBranch, anchorTipSha, rewrittenToSha } = review;
    if (!anchorBranch || !anchorTipSha) break;
    const tip = branchTips.get(anchorBranch);
    if (tip === undefined) break;
    // A stored anchor tip is a tip that contained the commit.
    if (!rewrittenToSha && anchorTipSha === tip) break;
    const containment = await commitContainment(project.path, current, tip);
    if (containment === "contained") break;
    if (containment === "missing") return previous;
    const next =
      rewrittenToSha ??
      (await pair(project.path, {
        commitSha: current,
        ...(review.commitSubject ? { commitSubject: review.commitSubject } : {}),
        oldTipSha: anchorTipSha,
        newTipSha: tip
      }));
    if (!next || visited.has(next)) break;
    visited.add(next);
    previous = current;
    current = next;
    review = storage.findCommitReviewTarget({ projectId: project.id, commitSha: next });
  }
  return current;
}

/** The memoized candidate pairing of the carry, asking about shallowness once. */
function memoizedPairing(): typeof pairRewrittenCommit {
  let shallow: Promise<boolean> | undefined;
  return (repoPath, input) =>
    candidatePairing(repoPath, input, () => (shallow ??= isShallowRepository(repoPath)));
}

/**
 * The orphaned earlier commit reviews of this project whose commit pairs with the
 * loaded one on the candidate's own anchor branch.
 */
export async function pairedCandidates(
  storage: DifftrayStorage,
  project: StoredProjectRecord,
  reviewTarget: CommitReviewTarget,
  reviewTargetId: string,
  options: CommitCarryOptions = {}
): Promise<readonly StoredReviewTargetRecord[]> {
  const candidates = listCandidates(storage, project, reviewTargetId);
  if (candidates.length === 0) return [];
  const branchTips =
    options.branchTips ??
    (await (options.git ?? { listBranchTips }).listBranchTips(project.path));
  return pairListedCandidates(
    storage,
    project,
    reviewTarget,
    candidates,
    branchTips,
    options.git
  );
}

function listCandidates(
  storage: DifftrayStorage,
  project: StoredProjectRecord,
  reviewTargetId: string
): readonly StoredReviewTargetRecord[] {
  const since = new Date(Date.now() - CANDIDATE_MAX_AGE_DAYS * dayMs).toISOString();
  return storage.listCommitPairingCandidates({
    projectId: project.id,
    excludeReviewTargetId: reviewTargetId,
    since
  });
}

async function pairListedCandidates(
  storage: DifftrayStorage,
  project: StoredProjectRecord,
  reviewTarget: CommitReviewTarget,
  candidates: readonly StoredReviewTargetRecord[],
  branchTips: ReadonlyMap<string, string>,
  git: CommitCarryGit | undefined
): Promise<readonly StoredReviewTargetRecord[]> {
  if (candidates.length === 0) return [];
  // Asked at most once per load, and only when a candidate needs a pairing: a
  // shallow clone can hide a parent that deepening later shows, so its answers
  // are not kept.
  let shallow: Promise<boolean> | undefined;
  const isShallow = () =>
    (shallow ??= (git?.isShallowRepository ?? isShallowRepository)(project.path));

  const kept = await mapWithConcurrency(
    candidates,
    candidateConcurrency,
    async (candidate) => {
      const { anchorBranch, anchorTipSha, commitSha } = candidate;
      if (!anchorBranch || !anchorTipSha || !commitSha) return false;
      const newTip = branchTips.get(anchorBranch);
      if (newTip === undefined || newTip === anchorTipSha) return false;
      const containment = await commitContainment(project.path, commitSha, newTip, {
        shallow: await isShallow()
      });
      if (containment === "contained") {
        // A concurrent load that stored a fresher tip wins.
        storage.updateReviewTargetAnchorTip(candidate.id, {
          expectedTipSha: anchorTipSha,
          tipSha: newTip
        });
        return false;
      }
      if (containment === "missing") return false;
      const paired = await candidatePairing(
        project.path,
        {
          commitSha,
          ...(candidate.commitSubject ? { commitSubject: candidate.commitSubject } : {}),
          oldTipSha: anchorTipSha,
          newTipSha: newTip
        },
        isShallow
      );
      return paired === reviewTarget.commitSha;
    }
  );
  return candidates.filter((_, index) => kept[index]);
}

async function recordAnchor(
  storage: DifftrayStorage,
  project: StoredProjectRecord,
  reviewTarget: CommitReviewTarget,
  row: StoredReviewTargetRecord,
  branchTips: ReadonlyMap<string, string>
): Promise<void> {
  if (!row.anchorBranch) {
    const anchor = await resolveCommitAnchor(
      project.path,
      reviewTarget.commitSha,
      branchTips
    );
    if (anchor) storage.initReviewTargetAnchor(row.id, anchor);
    return;
  }
  const tip = branchTips.get(row.anchorBranch);
  if (
    tip !== undefined &&
    tip !== row.anchorTipSha &&
    (await commitContainment(project.path, reviewTarget.commitSha, tip)) === "contained"
  ) {
    // A concurrent load that stored a fresher tip wins.
    storage.updateReviewTargetAnchorTip(row.id, {
      expectedTipSha: row.anchorTipSha ?? null,
      tipSha: tip
    });
  }
}

/**
 * The rewrite of a candidate commit between two tips, or null when it pairs with
 * nothing. The answer does not depend on the loaded commit, so it is kept for the
 * process, but only while the repository is not shallow.
 */
async function candidatePairing(
  repoPath: string,
  input: RewrittenCommitInput,
  isShallow: () => Promise<boolean>
): Promise<string | null> {
  const key = `${repoPath}\0${input.commitSha}\0${input.oldTipSha}\0${input.newTipSha}`;
  const known = candidatePairingMemo.get(key);
  if (known) return known;
  const keep = !(await isShallow());
  const result = await rangePairing(repoPath, input.oldTipSha, input.newTipSha, keep);
  const pairing =
    result === null
      ? Promise.resolve(null)
      : pairFromRangePairing(repoPath, result, input);
  if (keep) remember(candidatePairingMemo, key, pairing);
  return pairing;
}

function rangePairing(
  repoPath: string,
  oldTipSha: string,
  newTipSha: string,
  keep: boolean
): Promise<RangePairing | null> {
  const key = `${repoPath}\0${oldTipSha}\0${newTipSha}`;
  const known = rangePairingMemo.get(key);
  if (known) return known;
  const loading = loadRangePairing(repoPath, oldTipSha, newTipSha);
  if (keep) remember(rangePairingMemo, key, loading);
  return loading;
}

/** Keeps a pending answer in a memo, dropping it again if the read fails. */
function remember<T>(
  memo: Map<string, Promise<T>>,
  key: string,
  value: Promise<T>
): void {
  if (memo.size >= pairingMemoLimit) memo.clear();
  memo.set(key, value);
  value.catch(() => memo.delete(key));
}

/** Whether a linked review holds marks or comments on a path of the loaded commit. */
function holdsPathFeedback(
  storage: DifftrayStorage,
  source: StoredReviewTargetRecord,
  diffsByPath: ReadonlyMap<string, FileDiff>
): boolean {
  const onPath = (item: { readonly path: string }) => diffsByPath.has(item.path);
  return (
    storage.listReviewMarks(source.id).some(onPath) ||
    storage.listReviewComments(source.id).some(onPath) ||
    storage.listReviewFileComments(source.id).some(onPath)
  );
}

/** The note scope of a review when it holds a note. */
function noteScope(
  source: StoredReviewTargetRecord,
  storage: DifftrayStorage
): { readonly scopeId: string; readonly bodySavedAt: string | null } | undefined {
  const target = reviewTargetFromRecord(source);
  if (!target) return undefined;
  const scopeId = createReviewNoteScopeId(target);
  const note = storage.getReviewNote(scopeId);
  return note ? { scopeId, bodySavedAt: note.bodySavedAt } : undefined;
}

function moveNewestNote(
  storage: DifftrayStorage,
  project: StoredProjectRecord,
  reviewTarget: CommitReviewTarget,
  reviewTargetId: string,
  sources: readonly StoredReviewTargetRecord[],
  movedAt: string
): void {
  const toScopeId = createReviewNoteScopeId(reviewTarget);
  if (storage.getReviewNote(toScopeId)) return;
  const notes = sources
    .map((source) => ({ source, scope: noteScope(source, storage) }))
    .filter(
      (
        entry
      ): entry is {
        source: StoredReviewTargetRecord;
        scope: { readonly scopeId: string; readonly bodySavedAt: string | null };
      } => entry.scope !== undefined
    )
    .sort((left, right) => {
      const a = left.scope.bodySavedAt;
      const b = right.scope.bodySavedAt;
      if (a === b) return 0;
      if (a === null) return 1;
      if (b === null) return -1;
      return a < b ? 1 : -1;
    });
  for (const { source, scope } of notes) {
    if (
      storage.applyCommitCarry({
        projectId: project.id,
        fromReviewTargetId: source.id,
        toReviewTargetId: reviewTargetId,
        marks: [],
        comments: [],
        fileComments: [],
        note: { fromScopeId: scope.scopeId, toScopeId },
        rewrittenToSha: reviewTarget.commitSha,
        ...expectedAnchorTip(source),
        movedAt
      })
    )
      return;
  }
}

/**
 * The anchor tip a source was read with, so storage refuses a fresh link when a
 * concurrent load moved the tip after this load paired from it.
 */
function expectedAnchorTip(source: StoredReviewTargetRecord) {
  return source.anchorTipSha ? { expectedAnchorTipSha: source.anchorTipSha } : {};
}

/** Reads each commit's file patches at most once per load, and single files on demand. */
function createPatchReader(repoPath: string) {
  const commits = new Map<string, Promise<ReadonlyMap<string, string> | null>>();
  return {
    async read(target: CommitReviewTarget, diff: FileDiff): Promise<string | null> {
      let all = commits.get(target.commitSha);
      if (!all) {
        all = loadCommitFilePatches(repoPath, target.parentSha, target.commitSha);
        commits.set(target.commitSha, all);
      }
      const patch = (await all)?.get(diff.newPath);
      return (
        patch ??
        loadCommitFilePatch(
          repoPath,
          target.parentSha,
          target.commitSha,
          diff.newPath,
          diff.oldPath
        )
      );
    }
  };
}
