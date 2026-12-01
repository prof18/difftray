import type { DatabaseSync } from "node:sqlite";

import type { ReviewMarkInput } from "./records.js";
import { currentTimestamp } from "./timestamps.js";

export type ReviewBaselineCapture = {
  readonly oldBlobId: string | null;
  readonly text: string;
};

export type ReviewBaselineRecord = ReviewBaselineCapture & {
  readonly reviewedDiffHash: string;
};

export type FindReviewBaselineInput = {
  readonly lineageId?: string;
  readonly path: string;
  readonly reviewTargetId: string;
};

export type ReconcileReviewBaselinesInput = {
  readonly diffPaths: ReadonlySet<string>;
  readonly lineageId?: string;
  /** ISO time the load started reading Git; newer rows are never pruned. */
  readonly loadStartedAt: string;
  readonly projectId: string;
  readonly reviewTargetId: string;
  /** ISO time; rows of other targets and lineages older than this are deleted. */
  readonly staleBefore: string;
};

type BaselineRow = {
  readonly new_text: string;
  readonly old_blob_id: string | null;
  readonly reviewed_diff_hash: string;
};

type MovableBaselineRow = {
  readonly reviewed_at: string;
};

// Deletes rows of other targets with the same lineage and path, then upserts.
export function saveReviewBaseline(
  db: DatabaseSync,
  input: ReviewMarkInput & { readonly baseline: ReviewBaselineCapture }
): void {
  if (input.lineageId) {
    db.prepare(
      `delete from review_baselines
       where lineage_id = ? and path = ? and review_target_id <> ?`
    ).run(input.lineageId, input.path, input.reviewTargetId);
  }
  db.prepare(
    `insert or replace into review_baselines (
       review_target_id,
       path,
       project_id,
       lineage_id,
       content_fingerprint,
       reviewed_diff_hash,
       old_blob_id,
       new_text,
       reviewed_at
     ) values (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    input.reviewTargetId,
    input.path,
    input.projectId,
    input.lineageId ?? null,
    input.contentFingerprint ?? null,
    input.reviewedDiffHash,
    input.baseline.oldBlobId,
    input.baseline.text,
    currentTimestamp()
  );
}

// Deletes the target's row for the path and the rows of its lineage and path.
export function deleteReviewBaseline(
  db: DatabaseSync,
  input: FindReviewBaselineInput
): void {
  db.prepare("delete from review_baselines where review_target_id = ? and path = ?").run(
    input.reviewTargetId,
    input.path
  );
  if (input.lineageId) {
    db.prepare("delete from review_baselines where lineage_id = ? and path = ?").run(
      input.lineageId,
      input.path
    );
  }
}

// Deletes by reviewed hash, and by lineage, path and content fingerprint.
export function deleteUnmarkedReviewBaselines(
  db: DatabaseSync,
  input: {
    readonly contentFingerprint?: string;
    readonly lineageId?: string;
    readonly path: string;
    readonly reviewedDiffHash: string;
    readonly reviewTargetId: string;
  }
): void {
  db.prepare(
    `delete from review_baselines
     where review_target_id = ? and path = ? and reviewed_diff_hash = ?`
  ).run(input.reviewTargetId, input.path, input.reviewedDiffHash);
  if (input.lineageId && input.contentFingerprint) {
    db.prepare(
      `delete from review_baselines
       where lineage_id = ? and path = ? and content_fingerprint = ?`
    ).run(input.lineageId, input.path, input.contentFingerprint);
  }
}

// The current target's row, else the newest row (reviewed_at desc) of the lineage.
export function findReviewBaseline(
  db: DatabaseSync,
  input: FindReviewBaselineInput
): ReviewBaselineRecord | null {
  const own = db
    .prepare(
      `select new_text, old_blob_id, reviewed_diff_hash from review_baselines
       where review_target_id = ? and path = ?`
    )
    .get(input.reviewTargetId, input.path) as BaselineRow | undefined;
  if (own) return baselineRecord(own);
  if (!input.lineageId) return null;
  const lineage = db
    .prepare(
      `select new_text, old_blob_id, reviewed_diff_hash from review_baselines
       where lineage_id = ? and path = ?
       order by reviewed_at desc
       limit 1`
    )
    .get(input.lineageId, input.path) as BaselineRow | undefined;
  return lineage ? baselineRecord(lineage) : null;
}

// Moves the saved text with a mark that ADR 0050 carries to another target.
export function moveReviewBaseline(
  db: DatabaseSync,
  input: {
    readonly fromReviewTargetId: string;
    readonly fromReviewedDiffHash: string;
    readonly path: string;
    readonly reviewedDiffHash: string;
    readonly toReviewTargetId: string;
  }
): void {
  const source = db
    .prepare(
      `select reviewed_at from review_baselines
       where review_target_id = ? and path = ? and reviewed_diff_hash = ?`
    )
    .get(input.fromReviewTargetId, input.path, input.fromReviewedDiffHash) as
    MovableBaselineRow | undefined;
  if (!source) return;

  if (input.fromReviewTargetId === input.toReviewTargetId) {
    db.prepare(
      `update review_baselines set reviewed_diff_hash = ?
       where review_target_id = ? and path = ?`
    ).run(input.reviewedDiffHash, input.fromReviewTargetId, input.path);
    return;
  }

  const destination = db
    .prepare(
      `select reviewed_at from review_baselines
       where review_target_id = ? and path = ?`
    )
    .get(input.toReviewTargetId, input.path) as MovableBaselineRow | undefined;
  const deleteRow = db.prepare(
    "delete from review_baselines where review_target_id = ? and path = ?"
  );
  if (destination && destination.reviewed_at >= source.reviewed_at) {
    deleteRow.run(input.fromReviewTargetId, input.path);
    return;
  }
  if (destination) {
    deleteRow.run(input.toReviewTargetId, input.path);
  }
  db.prepare(
    `update review_baselines
     set review_target_id = ?, reviewed_diff_hash = ?,
         lineage_id = null, content_fingerprint = null
     where review_target_id = ? and path = ?`
  ).run(
    input.toReviewTargetId,
    input.reviewedDiffHash,
    input.fromReviewTargetId,
    input.path
  );
}

// Deletes the saved text of a mark that merged into a mark on the destination.
export function deleteMovedReviewBaseline(
  db: DatabaseSync,
  input: {
    readonly path: string;
    readonly reviewedDiffHash: string;
    readonly reviewTargetId: string;
  }
): void {
  db.prepare(
    `delete from review_baselines
     where review_target_id = ? and path = ? and reviewed_diff_hash = ?`
  ).run(input.reviewTargetId, input.path, input.reviewedDiffHash);
}

export function reconcileReviewBaselines(
  db: DatabaseSync,
  input: ReconcileReviewBaselinesInput
): ReadonlySet<string> {
  const rows = (input.lineageId
    ? db
        .prepare(
          `select review_target_id, path, reviewed_at from review_baselines
             where review_target_id = ? or lineage_id = ?`
        )
        .all(input.reviewTargetId, input.lineageId)
    : db
        .prepare(
          `select review_target_id, path, reviewed_at from review_baselines
             where review_target_id = ?`
        )
        .all(input.reviewTargetId)) as unknown as readonly {
    readonly path: string;
    readonly review_target_id: string;
    readonly reviewed_at: string;
  }[];

  const kept = new Set<string>();
  const pruned: { readonly path: string; readonly reviewTargetId: string }[] = [];
  for (const row of rows) {
    if (!input.diffPaths.has(row.path) && row.reviewed_at < input.loadStartedAt) {
      pruned.push({ path: row.path, reviewTargetId: row.review_target_id });
    } else {
      kept.add(row.path);
    }
  }

  const deleteRow = db.prepare(
    `delete from review_baselines
     where review_target_id = ? and path = ? and reviewed_at < ?`
  );
  db.exec("begin immediate");
  try {
    for (const row of pruned) {
      deleteRow.run(row.reviewTargetId, row.path, input.loadStartedAt);
    }
    if (input.lineageId) {
      db.prepare(
        `delete from review_baselines
         where project_id = ? and reviewed_at < ? and review_target_id <> ?
           and (lineage_id is null or lineage_id <> ?)`
      ).run(input.projectId, input.staleBefore, input.reviewTargetId, input.lineageId);
    } else {
      db.prepare(
        `delete from review_baselines
         where project_id = ? and reviewed_at < ? and review_target_id <> ?`
      ).run(input.projectId, input.staleBefore, input.reviewTargetId);
    }
    db.exec("commit");
  } catch (error) {
    db.exec("rollback");
    throw error;
  }
  return kept;
}

function baselineRecord(row: BaselineRow): ReviewBaselineRecord {
  return {
    oldBlobId: row.old_blob_id,
    reviewedDiffHash: row.reviewed_diff_hash,
    text: row.new_text
  };
}
