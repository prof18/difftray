import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import {
  type CreateReviewCommentInput,
  type CreateReviewFileCommentInput,
  type ReviewCommentRecord,
  type ReviewFileCommentRecord,
  type ReviewMarkInput,
  type ReviewMarkRecord,
  type ReviewNoteRecord,
  type SaveReviewNoteInput
} from "./records.js";
import {
  reviewCommentFromRow,
  reviewFileCommentFromRow,
  reviewMarkFromRow,
  reviewNoteFromRow,
  type ReviewCommentRow,
  type ReviewFileCommentRow,
  type ReviewMarkRow,
  type ReviewNoteRow
} from "./rows.js";
import { currentTimestamp } from "./timestamps.js";
import {
  incrementReviewNoteRevision,
  withReviewNoteTransaction
} from "./review-note-revisions.js";

export function markReviewed(db: DatabaseSync, input: ReviewMarkInput): void {
  const now = currentTimestamp();
  const id = reviewMarkId(input);
  db.prepare(
    `
    insert into review_marks (
      id,
      project_id,
      review_target_id,
      path,
      previous_path,
      reviewed_diff_hash,
      lineage_id,
      content_fingerprint,
      reviewed_at,
      updated_at
    ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    on conflict(review_target_id, path, reviewed_diff_hash) do update set
      previous_path = excluded.previous_path,
      lineage_id = excluded.lineage_id,
      content_fingerprint = excluded.content_fingerprint,
      updated_at = excluded.updated_at
  `
  ).run(
    id,
    input.projectId,
    input.reviewTargetId,
    input.path,
    input.previousPath ?? null,
    input.reviewedDiffHash,
    input.lineageId ?? null,
    input.contentFingerprint ?? null,
    now,
    now
  );
}

export function unmarkReviewed(
  db: DatabaseSync,
  reviewTargetId: string,
  filePath: string,
  reviewedDiffHash: string
): void {
  db.prepare(
    `
      delete from review_marks
      where review_target_id = ?
        and path = ?
        and reviewed_diff_hash = ?
    `
  ).run(reviewTargetId, filePath, reviewedDiffHash);
}

export function unmarkLineageReviewed(
  db: DatabaseSync,
  lineageId: string,
  filePath: string,
  contentFingerprint: string
): void {
  db.prepare(
    `
      delete from review_marks
      where lineage_id = ? and path = ? and content_fingerprint = ?
    `
  ).run(lineageId, filePath, contentFingerprint);
}

/**
 * Deletes the lineage marks of `paths` written under other review targets
 * before `writtenBefore`. Marks of `keepReviewTargetId` stay, so a file that
 * briefly leaves the diff keeps its review on the current target. Marks
 * written after the caller read Git, for example under a target created by a
 * commit during a slow load, also stay.
 */
export function deleteLineageReviewMarks(
  db: DatabaseSync,
  lineageId: string,
  paths: readonly string[],
  keepReviewTargetId: string,
  writtenBefore: string
): void {
  const statement = db.prepare(
    `
      delete from review_marks
      where lineage_id = ? and path = ? and review_target_id <> ?
        and updated_at < ?
    `
  );

  db.exec("begin immediate");
  try {
    for (const filePath of paths) {
      statement.run(lineageId, filePath, keepReviewTargetId, writtenBefore);
    }
    db.exec("commit");
  } catch (error) {
    db.exec("rollback");
    throw error;
  }
}

export function isReviewed(
  db: DatabaseSync,
  reviewTargetId: string,
  filePath: string,
  currentDiffHash: string
): boolean {
  const row = db
    .prepare(
      `
        select 1 as found
        from review_marks
        where review_target_id = ?
          and path = ?
          and reviewed_diff_hash = ?
        limit 1
      `
    )
    .get(reviewTargetId, filePath, currentDiffHash);

  return row !== undefined;
}

export function listReviewMarks(
  db: DatabaseSync,
  reviewTargetId: string
): readonly ReviewMarkRecord[] {
  const rows = db
    .prepare(
      `
        select path, previous_path, reviewed_diff_hash, review_target_id,
          content_fingerprint
        from review_marks
        where review_target_id = ?
        order by path asc, reviewed_at desc
      `
    )
    .all(reviewTargetId);

  return rows.map((row) => reviewMarkFromRow(row as ReviewMarkRow));
}

export function listLineageReviewMarks(
  db: DatabaseSync,
  lineageId: string
): readonly ReviewMarkRecord[] {
  const rows = db
    .prepare(
      `
        select path, previous_path, reviewed_diff_hash, review_target_id,
          content_fingerprint
        from review_marks
        where lineage_id = ? and content_fingerprint is not null
        order by path asc, reviewed_at desc
      `
    )
    .all(lineageId);
  return rows.map((row) => reviewMarkFromRow(row as ReviewMarkRow));
}

export function createReviewComment(
  db: DatabaseSync,
  input: CreateReviewCommentInput
): ReviewCommentRecord {
  const now = currentTimestamp();
  const id = randomUUID();
  const lineStart = normalizeLineNumber(input.lineStart);
  const lineEnd = Math.max(lineStart, normalizeLineNumber(input.lineEnd));

  db.prepare(
    `
    insert into review_comments (
      id,
      project_id,
      review_target_id,
      path,
      previous_path,
      diff_hash,
      side,
      line_start,
      line_end,
      body,
      created_at,
      updated_at,
      created_by_json,
      last_edited_by_json,
      excerpt_json
    ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `
  ).run(
    id,
    input.projectId,
    input.reviewTargetId,
    input.path,
    input.previousPath ?? null,
    input.diffHash,
    input.side,
    lineStart,
    lineEnd,
    input.body,
    now,
    now,
    JSON.stringify(input.actor ?? { kind: "human" }),
    JSON.stringify(input.actor ?? { kind: "human" }),
    input.excerptJson ?? null
  );

  const comment = getReviewComment(db, id);

  if (!comment) {
    throw new Error("Review comment was not stored.");
  }

  return comment;
}

export function updateReviewComment(
  db: DatabaseSync,
  id: string,
  body: string
): ReviewCommentRecord | null {
  db.prepare(
    `
      update review_comments
      set body = ?,
          updated_at = ?,
          last_edited_by_json = '{"kind":"human"}'
      where id = ? and body is not ?
    `
  ).run(body, currentTimestamp(), id, body);

  return getReviewComment(db, id);
}

export function deleteReviewComment(db: DatabaseSync, id: string): boolean {
  const result = db.prepare("delete from review_comments where id = ?").run(id);

  return result.changes > 0;
}

export function listReviewComments(
  db: DatabaseSync,
  reviewTargetId: string
): readonly ReviewCommentRecord[] {
  const rows = db
    .prepare(
      `
        select *
        from review_comments
        where review_target_id = ?
        order by path asc, line_start asc, line_end asc, created_at asc, id asc
      `
    )
    .all(reviewTargetId);

  return rows.map((row) => reviewCommentFromRow(row as ReviewCommentRow));
}

export function getReviewComment(
  db: DatabaseSync,
  id: string
): ReviewCommentRecord | null {
  const row = db.prepare("select * from review_comments where id = ?").get(id);

  return row ? reviewCommentFromRow(row as ReviewCommentRow) : null;
}

export function createReviewFileComment(
  db: DatabaseSync,
  input: CreateReviewFileCommentInput
): ReviewFileCommentRecord {
  const now = currentTimestamp();
  const id = randomUUID();

  db.prepare(
    `
    insert into review_file_comments (
      id,
      project_id,
      review_target_id,
      path,
      previous_path,
      diff_hash,
      body,
      created_at,
      updated_at,
      created_by_json,
      last_edited_by_json,
      excerpt_json
    ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `
  ).run(
    id,
    input.projectId,
    input.reviewTargetId,
    input.path,
    input.previousPath ?? null,
    input.diffHash,
    input.body,
    now,
    now,
    JSON.stringify(input.actor ?? { kind: "human" }),
    JSON.stringify(input.actor ?? { kind: "human" }),
    input.excerptJson ?? null
  );

  const comment = getReviewFileComment(db, id);

  if (!comment) {
    throw new Error("Review file comment was not stored.");
  }

  return comment;
}

export function updateReviewFileComment(
  db: DatabaseSync,
  id: string,
  body: string
): ReviewFileCommentRecord | null {
  db.prepare(
    `
      update review_file_comments
      set body = ?,
          updated_at = ?,
          last_edited_by_json = '{"kind":"human"}'
      where id = ? and body is not ?
    `
  ).run(body, currentTimestamp(), id, body);

  return getReviewFileComment(db, id);
}

export function deleteReviewFileComment(db: DatabaseSync, id: string): boolean {
  const result = db.prepare("delete from review_file_comments where id = ?").run(id);

  return result.changes > 0;
}

export function listReviewFileComments(
  db: DatabaseSync,
  reviewTargetId: string
): readonly ReviewFileCommentRecord[] {
  const rows = db
    .prepare(
      `
        select *
        from review_file_comments
        where review_target_id = ?
        order by path asc, created_at asc, id asc
      `
    )
    .all(reviewTargetId);

  return rows.map((row) => reviewFileCommentFromRow(row as ReviewFileCommentRow));
}

export function getReviewFileComment(
  db: DatabaseSync,
  id: string
): ReviewFileCommentRecord | null {
  const row = db.prepare("select * from review_file_comments where id = ?").get(id);

  return row ? reviewFileCommentFromRow(row as ReviewFileCommentRow) : null;
}

export function getReviewNote(
  db: DatabaseSync,
  scopeId: string
): ReviewNoteRecord | null {
  const row = db.prepare("select * from review_notes where scope_id = ?").get(scopeId);

  return row ? reviewNoteFromRow(row as ReviewNoteRow) : null;
}

export function saveReviewNote(
  db: DatabaseSync,
  input: SaveReviewNoteInput
): ReviewNoteRecord {
  return withReviewNoteTransaction(db, () => {
    const existing = getReviewNote(db, input.scopeId);
    const actorJson = JSON.stringify(input.actor ?? { kind: "human" });
    const excerptJson = input.excerptJson ?? null;
    // An unchanged body is not a body save: keep its version, timestamps and excerpt,
    // so agents holding the current noteVersion never see a spurious conflict.
    if (
      existing?.body === input.body &&
      !existing.dismissedAt &&
      JSON.stringify(existing.lastEditedBy) === actorJson
    )
      return existing;
    const now = currentTimestamp();

    db.prepare(
      `
    insert into review_notes (
      scope_id,
      project_id,
      body,
      dismissed_at,
      created_at,
      updated_at,
      last_edited_by_json,
      excerpt_json,
      body_saved_at
    ) values (?, ?, ?, null, ?, ?, ?, ?, ?)
    on conflict(scope_id) do update set
      body = excluded.body,
      dismissed_at = null,
      updated_at = excluded.updated_at,
      last_edited_by_json = excluded.last_edited_by_json,
      excerpt_json = excluded.excerpt_json,
      body_saved_at = excluded.body_saved_at
  `
    ).run(
      input.scopeId,
      input.projectId,
      input.body,
      now,
      now,
      actorJson,
      excerptJson,
      now
    );
    incrementReviewNoteRevision(db, input.scopeId, input.projectId);

    const note = getReviewNote(db, input.scopeId);

    if (!note) {
      throw new Error("Review note was not stored.");
    }

    return note;
  });
}

export function setReviewNoteDismissed(
  db: DatabaseSync,
  scopeId: string,
  dismissed: boolean
): ReviewNoteRecord | null {
  return withReviewNoteTransaction(db, () => {
    const existing = getReviewNote(db, scopeId);
    if (!existing || Boolean(existing.dismissedAt) === dismissed) return existing;
    const now = currentTimestamp();
    const result = db
      .prepare(
        `
      update review_notes
      set dismissed_at = ?,
          updated_at = ?,
          last_edited_by_json = '{"kind":"human"}'
      where scope_id = ?
    `
      )
      .run(dismissed ? now : null, now, scopeId);

    if (result.changes === 0) return null;
    const note = getReviewNote(db, scopeId);
    if (!note) throw new Error("Updated review note was not found.");
    incrementReviewNoteRevision(db, scopeId, note.projectId);
    return note;
  });
}

export function deleteReviewNote(db: DatabaseSync, scopeId: string): boolean {
  return withReviewNoteTransaction(db, () => {
    const note = getReviewNote(db, scopeId);
    if (!note) return false;
    const result = db.prepare("delete from review_notes where scope_id = ?").run(scopeId);
    if (result.changes === 0) return false;
    incrementReviewNoteRevision(db, scopeId, note.projectId);
    return true;
  });
}

export function reviewMarkId(input: ReviewMarkInput): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        input.projectId,
        input.reviewTargetId,
        input.path,
        input.reviewedDiffHash
      ]),
      "utf8"
    )
    .digest("hex");
}

function normalizeLineNumber(value: number): number {
  return Math.max(1, Math.round(value));
}
