import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import type { StoredReviewTargetRecord } from "./records.js";
import {
  deleteMovedReviewBaseline,
  moveReviewBaseline
} from "./review-baseline-store.js";
import { incrementReviewNoteRevision } from "./review-note-revisions.js";
import { reviewMarkId } from "./review-store.js";
import { reviewTargetFromRow, type ReviewTargetRow } from "./rows.js";

export type ReviewTargetAnchor = {
  readonly branch: string;
  readonly tipSha: string;
};

export function setReviewTargetAnchor(
  db: DatabaseSync,
  reviewTargetId: string,
  anchor: ReviewTargetAnchor
): void {
  db.prepare(
    "update review_targets set anchor_branch = ?, anchor_tip_sha = ? where id = ?"
  ).run(anchor.branch, anchor.tipSha, reviewTargetId);
}

/** Stores the first anchor of a review; returns false when one is already stored. */
export function initReviewTargetAnchor(
  db: DatabaseSync,
  reviewTargetId: string,
  anchor: ReviewTargetAnchor
): boolean {
  const result = db
    .prepare(
      `update review_targets set anchor_branch = ?, anchor_tip_sha = ?
       where id = ? and anchor_branch is null`
    )
    .run(anchor.branch, anchor.tipSha, reviewTargetId);
  return result.changes > 0;
}

/**
 * Moves an anchored review's tip only while it still holds the tip the caller read,
 * so an older load never overwrites a fresher tip a concurrent load stored.
 */
export function updateReviewTargetAnchorTip(
  db: DatabaseSync,
  reviewTargetId: string,
  input: { readonly expectedTipSha: string | null; readonly tipSha: string }
): boolean {
  const result = db
    .prepare(
      `update review_targets set anchor_tip_sha = ?
       where id = ? and anchor_branch is not null and anchor_tip_sha is ?`
    )
    .run(input.tipSha, reviewTargetId, input.expectedTipSha);
  return result.changes > 0;
}

export function listCommitPairingCandidates(
  db: DatabaseSync,
  input: {
    readonly projectId: string;
    readonly excludeReviewTargetId: string;
    readonly since: string;
  }
): readonly StoredReviewTargetRecord[] {
  const rows = db
    .prepare(
      `select * from review_targets
       where project_id = ? and mode = 'commit' and anchor_branch is not null
         and rewritten_to_sha is null and id <> ? and last_used_at >= ?
       order by last_used_at desc, id asc`
    )
    .all(input.projectId, input.excludeReviewTargetId, input.since);
  return rows.map((row) => reviewTargetFromRow(row as ReviewTargetRow));
}

/** Links a commit review to the commit it handed its feedback to; null clears it. */
export function setReviewTargetRewrittenTo(
  db: DatabaseSync,
  reviewTargetId: string,
  sha: string | null
): void {
  db.prepare("update review_targets set rewritten_to_sha = ? where id = ?").run(
    sha,
    reviewTargetId
  );
}

/**
 * Moves the project's selected commit from `fromRef` to `toRef`, only while the
 * project is still in commit mode on `fromRef`, so a selection made meanwhile wins.
 */
export function followProjectCommitRef(
  db: DatabaseSync,
  projectId: string,
  refs: { readonly fromRef: string; readonly toRef: string }
): boolean {
  const result = db
    .prepare(
      `update projects set default_commit_ref = ?
       where id = ? and default_diff_target_mode = 'commit' and default_commit_ref = ?`
    )
    .run(refs.toRef, projectId, refs.fromRef);
  return result.changes > 0;
}

export function listReviewTargetsRewrittenTo(
  db: DatabaseSync,
  input: { readonly projectId: string; readonly sha: string }
): readonly StoredReviewTargetRecord[] {
  const rows = db
    .prepare(
      `select * from review_targets
       where project_id = ? and mode = 'commit' and rewritten_to_sha = ?
       order by last_used_at desc, id asc`
    )
    .all(input.projectId, input.sha);
  return rows.map((row) => reviewTargetFromRow(row as ReviewTargetRow));
}

export function findCommitReviewTarget(
  db: DatabaseSync,
  input: { readonly projectId: string; readonly commitSha: string }
): StoredReviewTargetRecord | null {
  const row = db
    .prepare(
      `select * from review_targets
       where project_id = ? and mode = 'commit' and commit_sha = ?
       order by last_used_at desc, id asc
       limit 1`
    )
    .get(input.projectId, input.commitSha);
  return row ? reviewTargetFromRow(row as ReviewTargetRow) : null;
}

export type MarkMove = {
  readonly path: string;
  /** The source row's hash; a path can have marks with several hashes. */
  readonly fromReviewedDiffHash: string;
  readonly reviewedDiffHash: string;
};

export type CommentMove = {
  readonly id: string;
  /** The target and hash the caller read; the row moves only if it still has both. */
  readonly fromReviewTargetId: string;
  readonly fromDiffHash: string;
  readonly diffHash: string;
  readonly lineStart: number;
  readonly lineEnd: number;
  readonly excerptJson: string | null;
  readonly outdated: boolean;
};

export type FileCommentMove = Omit<CommentMove, "lineStart" | "lineEnd">;

export type MoveReviewMarksInput = {
  readonly projectId: string;
  readonly fromReviewTargetId: string;
  readonly toReviewTargetId: string;
  readonly moves: readonly MarkMove[];
  readonly movedAt: string;
};

export type MoveReviewCommentsInput = {
  readonly projectId: string;
  readonly toReviewTargetId: string;
  readonly moves: readonly CommentMove[];
  readonly movedAt: string;
};

export type MoveReviewFileCommentsInput = {
  readonly projectId: string;
  readonly toReviewTargetId: string;
  readonly moves: readonly FileCommentMove[];
  readonly movedAt: string;
};

export type MoveReviewNoteInput = {
  readonly projectId: string;
  readonly fromScopeId: string;
  readonly toScopeId: string;
  readonly movedAt: string;
};

export type ApplyCommitCarryInput = {
  readonly projectId: string;
  readonly fromReviewTargetId: string;
  readonly toReviewTargetId: string;
  readonly marks: readonly MarkMove[];
  readonly comments: readonly CommentMove[];
  readonly fileComments: readonly FileCommentMove[];
  readonly note?: { readonly fromScopeId: string; readonly toScopeId: string };
  readonly rewrittenToSha: string;
  /**
   * The anchor tip the caller paired the source from. A fresh link is refused when
   * the source's stored tip has moved since, because the pairing used a stale tip.
   */
  readonly expectedAnchorTipSha?: string;
  readonly movedAt: string;
};

export function moveReviewMarks(db: DatabaseSync, input: MoveReviewMarksInput): void {
  inMoveTransaction(db, input.projectId, () => {
    const changed = moveMarkRows(db, input);
    return { changed, result: undefined };
  });
}

export function moveReviewComments(
  db: DatabaseSync,
  input: MoveReviewCommentsInput
): void {
  inMoveTransaction(db, input.projectId, () => {
    const changed = moveCommentRows(db, "comment", input);
    return { changed, result: undefined };
  });
}

export function moveReviewFileComments(
  db: DatabaseSync,
  input: MoveReviewFileCommentsInput
): void {
  inMoveTransaction(db, input.projectId, () => {
    const changed = moveCommentRows(db, "file_comment", input);
    return { changed, result: undefined };
  });
}

/** Moves the note of `fromScopeId` into `toScopeId` only when that scope has no note. */
export function moveReviewNote(db: DatabaseSync, input: MoveReviewNoteInput): boolean {
  return inMoveTransaction(db, input.projectId, () => {
    const moved = moveNoteRow(db, input);
    return { changed: moved ? 1 : 0, result: moved };
  });
}

/**
 * Hands a commit review's feedback to its rewrite in one transaction. Returns false
 * and changes nothing when another load already linked the source elsewhere.
 */
export function applyCommitCarry(
  db: DatabaseSync,
  input: ApplyCommitCarryInput
): boolean {
  return inMoveTransaction(db, input.projectId, () => {
    const source = db
      .prepare(
        `select rewritten_to_sha, anchor_tip_sha from review_targets
         where id = ? and project_id = ?`
      )
      .get(input.fromReviewTargetId, input.projectId) as
      | {
          readonly rewritten_to_sha: string | null;
          readonly anchor_tip_sha: string | null;
        }
      | undefined;
    if (
      !source ||
      (source.rewritten_to_sha !== null &&
        source.rewritten_to_sha !== input.rewrittenToSha) ||
      (source.rewritten_to_sha === null &&
        input.expectedAnchorTipSha !== undefined &&
        source.anchor_tip_sha !== input.expectedAnchorTipSha)
    ) {
      return { changed: 0, result: false };
    }

    let changed = moveMarkRows(db, {
      fromReviewTargetId: input.fromReviewTargetId,
      movedAt: input.movedAt,
      moves: input.marks,
      projectId: input.projectId,
      toReviewTargetId: input.toReviewTargetId
    });
    changed += moveCommentRows(db, "comment", {
      movedAt: input.movedAt,
      moves: input.comments,
      projectId: input.projectId,
      toReviewTargetId: input.toReviewTargetId
    });
    changed += moveCommentRows(db, "file_comment", {
      movedAt: input.movedAt,
      moves: input.fileComments,
      projectId: input.projectId,
      toReviewTargetId: input.toReviewTargetId
    });
    if (
      input.note &&
      moveNoteRow(db, {
        fromScopeId: input.note.fromScopeId,
        movedAt: input.movedAt,
        projectId: input.projectId,
        toScopeId: input.note.toScopeId
      })
    ) {
      changed += 1;
    }

    if (source.rewritten_to_sha !== null) return { changed, result: true };
    setReviewTargetRewrittenTo(db, input.fromReviewTargetId, input.rewrittenToSha);
    changed += 1;
    // A fresh pairing makes the destination the current review: an old link of its own,
    // left from before a reset back to it, must not stop a later amend from pairing it.
    // A retry from an already linked source keeps that link, so late feedback reaching
    // a superseded review does not cut it from its successor.
    const cleared = db
      .prepare(
        `update review_targets set rewritten_to_sha = null
         where project_id = ? and mode = 'commit' and commit_sha = ?
           and rewritten_to_sha is not null`
      )
      .run(input.projectId, input.rewrittenToSha);
    changed += Number(cleared.changes);
    return { changed, result: true };
  });
}

type MoveKind = "comment" | "file_comment" | "mark" | "note";
type ColumnValues = Record<string, number | string | null>;

function inMoveTransaction<T>(
  db: DatabaseSync,
  projectId: string,
  operation: () => { readonly changed: number; readonly result: T }
): T {
  db.exec("begin immediate");
  try {
    const revision = db
      .prepare("select revision from project_feedback_revisions where project_id = ?")
      .get(projectId)?.revision;
    const { changed, result } = operation();
    // The update triggers bump the revision once per moved row; a move is one logical
    // change, so collapse them to a single increment, as agent feedback batches do.
    if (changed > 0 && typeof revision === "number") {
      db.prepare(
        "update project_feedback_revisions set revision = ? where project_id = ?"
      ).run(revision + 1, projectId);
    }
    db.exec("commit");
    return result;
  } catch (error) {
    db.exec("rollback");
    throw error;
  }
}

function moveMarkRows(db: DatabaseSync, input: MoveReviewMarksInput): number {
  const select = db.prepare(
    `select id, review_target_id, path, previous_path, reviewed_diff_hash, reviewed_at,
       updated_at, lineage_id, content_fingerprint
     from review_marks
     where project_id = ? and review_target_id = ? and path = ? and reviewed_diff_hash = ?`
  );
  const findDestination = db.prepare(
    `select 1 as found from review_marks
     where id = ? or (review_target_id = ? and path = ? and reviewed_diff_hash = ?)`
  );
  let changed = 0;
  for (const move of input.moves) {
    if (
      input.fromReviewTargetId === input.toReviewTargetId &&
      move.fromReviewedDiffHash === move.reviewedDiffHash
    ) {
      continue;
    }
    const row = select.get(
      input.projectId,
      input.fromReviewTargetId,
      move.path,
      move.fromReviewedDiffHash
    ) as
      | (ColumnValues & {
          readonly id: string;
          readonly lineage_id: string | null;
          readonly content_fingerprint: string | null;
        })
      | undefined;
    if (!row) continue;

    const id = reviewMarkId({
      path: move.path,
      projectId: input.projectId,
      reviewedDiffHash: move.reviewedDiffHash,
      reviewTargetId: input.toReviewTargetId
    });
    if (
      findDestination.get(id, input.toReviewTargetId, move.path, move.reviewedDiffHash)
    ) {
      db.prepare("delete from review_marks where id = ?").run(row.id);
      deleteMovedReviewBaseline(db, {
        path: move.path,
        reviewedDiffHash: move.fromReviewedDiffHash,
        reviewTargetId: input.fromReviewTargetId
      });
      // Keep the whole deleted row, so a wrong pairing can be restored by hand.
      insertMoveLog(db, {
        from: {
          id: row.id,
          review_target_id: row.review_target_id ?? null,
          path: row.path ?? null,
          previous_path: row.previous_path ?? null,
          reviewed_diff_hash: row.reviewed_diff_hash ?? null,
          reviewed_at: row.reviewed_at ?? null,
          updated_at: row.updated_at ?? null,
          lineage_id: row.lineage_id,
          content_fingerprint: row.content_fingerprint
        },
        itemId: id,
        kind: "mark",
        movedAt: input.movedAt,
        projectId: input.projectId,
        to: { deleted: true, merged_into: id }
      });
      changed += 1;
      continue;
    }
    db.prepare(
      `update review_marks
       set id = ?, review_target_id = ?, reviewed_diff_hash = ?,
           lineage_id = null, content_fingerprint = null
       where id = ?`
    ).run(id, input.toReviewTargetId, move.reviewedDiffHash, row.id);
    moveReviewBaseline(db, {
      fromReviewTargetId: input.fromReviewTargetId,
      fromReviewedDiffHash: move.fromReviewedDiffHash,
      path: move.path,
      reviewedDiffHash: move.reviewedDiffHash,
      toReviewTargetId: input.toReviewTargetId
    });
    writeMoveLog(db, {
      after: {
        id,
        review_target_id: input.toReviewTargetId,
        reviewed_diff_hash: move.reviewedDiffHash,
        lineage_id: null,
        content_fingerprint: null
      },
      before: {
        id: row.id,
        review_target_id: input.fromReviewTargetId,
        reviewed_diff_hash: move.fromReviewedDiffHash,
        lineage_id: row.lineage_id,
        content_fingerprint: row.content_fingerprint
      },
      itemId: id,
      kind: "mark",
      movedAt: input.movedAt,
      projectId: input.projectId
    });
    changed += 1;
  }
  return changed;
}

function moveCommentRows(
  db: DatabaseSync,
  kind: "comment" | "file_comment",
  input: {
    readonly projectId: string;
    readonly toReviewTargetId: string;
    readonly moves: readonly (CommentMove | FileCommentMove)[];
    readonly movedAt: string;
  }
): number {
  const table = kind === "comment" ? "review_comments" : "review_file_comments";
  const lineColumns = kind === "comment" ? ", line_start, line_end" : "";
  const select = db.prepare(
    `select review_target_id, diff_hash${lineColumns}, excerpt_json, outdated_at
     from ${table}
     where id = ? and project_id = ? and review_target_id = ? and diff_hash = ?`
  );
  let changed = 0;
  for (const move of input.moves) {
    const before = select.get(
      move.id,
      input.projectId,
      move.fromReviewTargetId,
      move.fromDiffHash
    ) as ColumnValues | undefined;
    if (!before) continue;

    const after: ColumnValues = {
      review_target_id: input.toReviewTargetId,
      diff_hash: move.diffHash,
      ...(kind === "comment" && "lineStart" in move
        ? { line_start: move.lineStart, line_end: move.lineEnd }
        : {}),
      excerpt_json: move.excerptJson,
      outdated_at: move.outdated ? (before.outdated_at ?? input.movedAt) : null
    };
    if (!Object.keys(after).some((column) => before[column] !== after[column])) continue;

    const columns = Object.keys(after);
    const result = db
      .prepare(
        `update ${table} set ${columns.map((column) => `${column} = ?`).join(", ")}
         where id = ? and review_target_id = ? and diff_hash = ?`
      )
      .run(
        ...columns.map((column) => after[column] ?? null),
        move.id,
        move.fromReviewTargetId,
        move.fromDiffHash
      );
    if (result.changes === 0) continue;

    writeMoveLog(db, {
      after,
      before,
      itemId: move.id,
      kind,
      movedAt: input.movedAt,
      projectId: input.projectId
    });
    changed += 1;
  }
  return changed;
}

function moveNoteRow(db: DatabaseSync, input: MoveReviewNoteInput): boolean {
  if (input.fromScopeId === input.toScopeId) return false;
  const result = db
    .prepare(
      `update review_notes set scope_id = ?
       where scope_id = ? and project_id = ?
         and not exists (select 1 from review_notes where scope_id = ?)`
    )
    .run(input.toScopeId, input.fromScopeId, input.projectId, input.toScopeId);
  if (result.changes === 0) return false;

  incrementReviewNoteRevision(db, input.fromScopeId, input.projectId);
  incrementReviewNoteRevision(db, input.toScopeId, input.projectId);
  writeMoveLog(db, {
    after: { scope_id: input.toScopeId },
    before: { scope_id: input.fromScopeId },
    itemId: input.toScopeId,
    kind: "note",
    movedAt: input.movedAt,
    projectId: input.projectId
  });
  return true;
}

/** Logs the columns whose values changed, before and after, keyed by column name. */
function writeMoveLog(
  db: DatabaseSync,
  input: {
    readonly projectId: string;
    readonly kind: MoveKind;
    readonly itemId: string;
    readonly before: ColumnValues;
    readonly after: ColumnValues;
    readonly movedAt: string;
  }
): void {
  const from: ColumnValues = {};
  const to: ColumnValues = {};
  for (const column of Object.keys(input.after)) {
    const before = input.before[column] ?? null;
    const after = input.after[column] ?? null;
    if (before === after) continue;
    from[column] = before;
    to[column] = after;
  }
  insertMoveLog(db, {
    from,
    itemId: input.itemId,
    kind: input.kind,
    movedAt: input.movedAt,
    projectId: input.projectId,
    to
  });
}

function insertMoveLog(
  db: DatabaseSync,
  input: {
    readonly projectId: string;
    readonly kind: MoveKind;
    readonly itemId: string;
    readonly from: Readonly<Record<string, boolean | number | string | null>>;
    readonly to: Readonly<Record<string, boolean | number | string | null>>;
    readonly movedAt: string;
  }
): void {
  db.prepare(
    `insert into review_feedback_moves
       (id, project_id, kind, item_id, from_json, to_json, moved_at)
     values (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    randomUUID(),
    input.projectId,
    input.kind,
    input.itemId,
    JSON.stringify(input.from),
    JSON.stringify(input.to),
    input.movedAt
  );
}
