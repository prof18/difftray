import {
  createDiffHash,
  matchLineComment,
  parseFeedbackExcerpt,
  type FileReviewState,
  type ReviewTarget
} from "@difftray/core";
import type { GitFileDiffSummary, GitLoadedFileDiff } from "@difftray/git";
import type {
  CommentMove,
  DifftrayStorage,
  ReviewCommentRecord,
  StoredProjectRecord
} from "@difftray/storage";

import {
  createDiffsRenderModel,
  selectableReviewLineRanges
} from "../shared/review-diff-model.js";
import {
  loadExplicitFileDiff,
  loadExplicitFileSummary
} from "./review-context-service.js";
import { fileDiffFromGit } from "./view-models.js";

type LoadFile = (
  projectPath: string,
  target: ReviewTarget,
  filePath: string,
  previousPath?: string
) => Promise<GitLoadedFileDiff | null>;
type LoadSummary = (
  projectPath: string,
  target: ReviewTarget,
  filePath: string,
  previousPath?: string
) => Promise<GitFileDiffSummary | null>;

export type ReanchorOptions = {
  readonly loadFile?: LoadFile;
  readonly loadSummary?: LoadSummary;
};

/**
 * Moves the line comments whose diff hash is not the file's current one onto the
 * current diff: to the lines their stored excerpt matches, or as outdated on their
 * own lines. A file whose summary changes while it is read is left for a later load.
 */
export async function reanchorStaleComments(
  storage: DifftrayStorage,
  project: StoredProjectRecord,
  reviewTarget: ReviewTarget,
  reviewTargetId: string,
  states: readonly FileReviewState[],
  options: ReanchorOptions = {}
): Promise<void> {
  const loadFile = options.loadFile ?? loadExplicitFileDiff;
  const loadSummary = options.loadSummary ?? loadExplicitFileSummary;
  const statesByPath = new Map(states.map((state) => [state.path, state]));
  const stale = new Map<string, ReviewCommentRecord[]>();
  for (const comment of storage.listReviewComments(reviewTargetId)) {
    const state = statesByPath.get(comment.path);
    if (!state || state.diffHash === comment.diffHash) continue;
    const group = stale.get(comment.path);
    if (group) group.push(comment);
    else stale.set(comment.path, [comment]);
  }
  if (stale.size === 0) return;

  const moves: CommentMove[] = [];
  for (const [path, comments] of stale) {
    const state = statesByPath.get(path);
    if (!state) continue;
    const previousPath = state.diff.oldPath;
    const summaryMatches = async () => {
      try {
        const summary = await loadSummary(project.path, reviewTarget, path, previousPath);
        return (
          summary !== null &&
          createDiffHash(reviewTarget, fileDiffFromGit(summary)) === state.diffHash
        );
      } catch {
        return false;
      }
    };
    if (!(await summaryMatches())) continue;
    let file: GitLoadedFileDiff | null;
    try {
      file = await loadFile(project.path, reviewTarget, path, previousPath);
    } catch {
      continue;
    }
    if (!file || !(await summaryMatches())) continue;

    const outdated = (comment: ReviewCommentRecord): CommentMove => ({
      id: comment.id,
      fromReviewTargetId: reviewTargetId,
      fromDiffHash: comment.diffHash,
      diffHash: state.diffHash,
      lineStart: comment.lineStart,
      lineEnd: comment.lineEnd,
      excerptJson: comment.excerptJson,
      outdated: true
    });
    const content = file.content;
    if (file.oversized || content.kind !== "text") {
      moves.push(...comments.map(outdated));
      continue;
    }

    const selectable = selectableReviewLineRanges(
      createDiffsRenderModel({
        ...content,
        diffHash: createDiffHash(reviewTarget, fileDiffFromGit(file)),
        filePath: path,
        status: file.status,
        ...(previousPath ? { previousPath } : {})
      })
    );
    for (const comment of comments) {
      const excerpt = parseFeedbackExcerpt(comment.excerptJson);
      const matched = matchLineComment({
        excerpt,
        lineStart: comment.lineStart,
        lineEnd: comment.lineEnd,
        selectable: selectable[comment.side],
        side: comment.side,
        sideText: comment.side === "additions" ? content.newText : content.oldText
      });
      if (!matched || excerpt?.kind !== "lines") {
        moves.push(outdated(comment));
        continue;
      }
      const delta = matched.lineStart - comment.lineStart;
      moves.push({
        id: comment.id,
        fromReviewTargetId: reviewTargetId,
        fromDiffHash: comment.diffHash,
        diffHash: state.diffHash,
        lineStart: matched.lineStart,
        lineEnd: matched.lineEnd,
        excerptJson: JSON.stringify({
          ...excerpt,
          lines: excerpt.lines.map((line) => ({
            ...line,
            lineNumber: line.lineNumber + delta
          }))
        }),
        outdated: false
      });
    }
  }
  if (moves.length === 0) return;
  storage.moveReviewComments({
    projectId: project.id,
    toReviewTargetId: reviewTargetId,
    moves,
    movedAt: new Date().toISOString()
  });
}
