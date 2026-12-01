import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  openStorage,
  type DifftrayStorage,
  type ProjectRecord,
  type ReviewTargetRecord
} from "../src/index.js";
import { reviewMarkId } from "../src/review-store.js";

const project = {
  id: "project-1",
  name: "Difftray",
  path: "/work/difftray"
} satisfies ProjectRecord;

const oldCommit = "a".repeat(40);
const newCommit = "b".repeat(40);

const sourceTarget = {
  commitSha: oldCommit,
  commitShortSha: oldCommit.slice(0, 7),
  commitSubject: "Add feature",
  headKind: "ref",
  id: "commit-a",
  mode: "commit",
  parentSha: "0".repeat(40),
  projectId: project.id
} satisfies ReviewTargetRecord;

const destinationTarget = {
  ...sourceTarget,
  commitSha: newCommit,
  commitShortSha: newCommit.slice(0, 7),
  id: "commit-b"
} satisfies ReviewTargetRecord;

const temporaryDirectories: string[] = [];

afterEach(() => {
  vi.useRealTimers();
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

function temporaryDatabasePath(): string {
  const directory = mkdtempSync(path.join(tmpdir(), "difftray-feedback-move-"));
  temporaryDirectories.push(directory);
  return path.join(directory, "difftray.sqlite");
}

function columnNames(db: DatabaseSync, table: string): readonly string[] {
  return (
    db.prepare(`pragma table_info(${table})`).all() as unknown as readonly {
      readonly name: string;
    }[]
  ).map((column) => column.name);
}

function feedbackRevision(filename: string): number {
  const db = new DatabaseSync(filename);
  try {
    const row = db
      .prepare("select revision from project_feedback_revisions where project_id = ?")
      .get(project.id) as { readonly revision: number } | undefined;
    return row?.revision ?? -1;
  } finally {
    db.close();
  }
}

function moveLogRows(filename: string): readonly {
  readonly kind: string;
  readonly item_id: string;
  readonly from_json: string;
  readonly to_json: string;
  readonly moved_at: string;
}[] {
  const db = new DatabaseSync(filename);
  try {
    return db
      .prepare(
        "select kind, item_id, from_json, to_json, moved_at from review_feedback_moves order by rowid"
      )
      .all() as unknown as readonly {
      readonly kind: string;
      readonly item_id: string;
      readonly from_json: string;
      readonly to_json: string;
      readonly moved_at: string;
    }[];
  } finally {
    db.close();
  }
}

function withRawDatabase(filename: string, operation: (db: DatabaseSync) => void): void {
  const db = new DatabaseSync(filename);
  try {
    operation(db);
  } finally {
    db.close();
  }
}

function openSeeded(): { readonly filename: string; readonly storage: DifftrayStorage } {
  const filename = temporaryDatabasePath();
  const storage = openStorage(filename);
  storage.upsertProject(project);
  storage.upsertReviewTarget(sourceTarget);
  storage.upsertReviewTarget(destinationTarget);
  return { filename, storage };
}

describe("feedback move schema", () => {
  it("adds the anchor, link and outdated columns and the move log table", () => {
    const filename = temporaryDatabasePath();
    openStorage(filename).close();

    const db = new DatabaseSync(filename);
    try {
      expect(columnNames(db, "review_targets")).toEqual(
        expect.arrayContaining(["anchor_branch", "anchor_tip_sha", "rewritten_to_sha"])
      );
      expect(columnNames(db, "review_comments")).toContain("outdated_at");
      expect(columnNames(db, "review_file_comments")).toContain("outdated_at");
      expect(columnNames(db, "review_feedback_moves")).toEqual([
        "id",
        "project_id",
        "kind",
        "item_id",
        "from_json",
        "to_json",
        "moved_at"
      ]);
    } finally {
      db.close();
    }
  });

  it("opens the same file twice without changing its schema or rows", () => {
    const filename = temporaryDatabasePath();
    const first = openStorage(filename);
    first.upsertProject(project);
    first.upsertReviewTarget(sourceTarget);
    first.close();

    const second = openStorage(filename);
    expect(second.getReviewTarget(sourceTarget.id)?.commitSha).toBe(oldCommit);
    second.close();

    const db = new DatabaseSync(filename);
    try {
      expect(
        columnNames(db, "review_comments").filter((n) => n === "outdated_at")
      ).toEqual(["outdated_at"]);
    } finally {
      db.close();
    }
  });

  it("keeps the rows of a database created before these columns", () => {
    const filename = temporaryDatabasePath();
    withRawDatabase(filename, (db) => {
      db.exec(`
        create table projects (
          id text primary key,
          name text not null,
          path text not null unique,
          repository_name text,
          worktree_name text,
          default_base_ref text,
          default_commit_ref text,
          default_diff_target_mode text not null default 'working_tree',
          created_at text not null,
          updated_at text not null,
          last_opened_at text
        );

        create table review_targets (
          id text primary key,
          project_id text not null references projects(id) on delete cascade,
          mode text not null,
          base_ref_name text,
          base_ref_sha text,
          commit_sha text,
          commit_short_sha text,
          commit_subject text,
          head_ref_name text,
          head_ref_sha text,
          merge_base_sha text,
          parent_sha text,
          head_kind text not null,
          created_at text not null,
          last_used_at text not null,
          unique(
            project_id,
            mode,
            base_ref_name,
            base_ref_sha,
            commit_sha,
            head_ref_name,
            head_ref_sha,
            merge_base_sha,
            parent_sha,
            head_kind
          )
        );

        create table review_comments (
          id text primary key,
          project_id text not null references projects(id) on delete cascade,
          review_target_id text not null references review_targets(id) on delete cascade,
          path text not null,
          previous_path text,
          diff_hash text not null,
          side text not null check(side in ('additions', 'deletions')),
          line_start integer not null,
          line_end integer not null,
          body text not null,
          created_at text not null,
          updated_at text not null
        );

        create table review_file_comments (
          id text primary key,
          project_id text not null references projects(id) on delete cascade,
          review_target_id text not null references review_targets(id) on delete cascade,
          path text not null,
          previous_path text,
          diff_hash text not null,
          body text not null,
          created_at text not null,
          updated_at text not null
        );

        create table review_notes (
          scope_id text primary key,
          project_id text not null references projects(id) on delete cascade,
          body text not null,
          dismissed_at text,
          created_at text not null,
          updated_at text not null
        );

        insert into projects (id, name, path, default_diff_target_mode, created_at, updated_at)
          values ('project-1', 'Difftray', '/work/difftray', 'commit', 'then', 'then');
        insert into review_targets (id, project_id, mode, commit_sha, head_kind, created_at, last_used_at)
          values ('commit-a', 'project-1', 'commit', '${oldCommit}', 'ref', 'then', 'then');
        insert into review_comments values ('line-1', 'project-1', 'commit-a', 'a.ts', null,
          'hash-1', 'additions', 2, 3, 'Line body', 'then', 'then');
        insert into review_file_comments values ('file-1', 'project-1', 'commit-a', 'a.ts', null,
          'hash-1', 'File body', 'then', 'then');
        insert into review_notes values ('scope-1', 'project-1', 'Note body', null, 'then', 'then');
      `);
    });

    const storage = openStorage(filename);
    expect(storage.getProject(project.id)).toMatchObject({
      defaultDiffTargetMode: "commit",
      name: "Difftray"
    });
    expect(storage.getReviewTarget("commit-a")).toMatchObject({ commitSha: oldCommit });
    expect(storage.listReviewComments("commit-a")).toEqual([
      expect.objectContaining({
        body: "Line body",
        excerptJson: null,
        id: "line-1",
        lineEnd: 3,
        lineStart: 2,
        outdatedAt: null
      })
    ]);
    expect(storage.listReviewFileComments("commit-a")).toEqual([
      expect.objectContaining({ body: "File body", id: "file-1", outdatedAt: null })
    ]);
    expect(storage.getReviewNote("scope-1")).toMatchObject({
      body: "Note body",
      bodySavedAt: null
    });

    const before = feedbackRevision(filename);
    storage.updateReviewComment("line-1", "Edited body");
    expect(feedbackRevision(filename)).toBe(before + 1);
    storage.close();
  });

  it("reads back bodySavedAt on a note and outdatedAt on comments", () => {
    const { storage } = openSeeded();
    const note = storage.saveReviewNote({
      body: "Note",
      projectId: project.id,
      scopeId: "scope-a"
    });
    expect(note.bodySavedAt).toEqual(expect.any(String));
    expect(storage.getReviewNote("scope-a")?.bodySavedAt).toBe(note.bodySavedAt);

    const comment = storage.createReviewComment({
      body: "Line",
      diffHash: "hash-1",
      lineEnd: 1,
      lineStart: 1,
      path: "a.ts",
      projectId: project.id,
      reviewTargetId: sourceTarget.id,
      side: "additions"
    });
    expect(comment.outdatedAt).toBeNull();
    const fileComment = storage.createReviewFileComment({
      body: "File",
      diffHash: "hash-1",
      path: "a.ts",
      projectId: project.id,
      reviewTargetId: sourceTarget.id
    });
    expect(fileComment.outdatedAt).toBeNull();
    storage.close();
  });
});

describe("commit review anchors and links", () => {
  it("stores an anchor that later upserts keep", () => {
    const { storage } = openSeeded();
    storage.setReviewTargetAnchor(sourceTarget.id, {
      branch: "b1",
      tipSha: "a".repeat(40)
    });
    storage.setReviewTargetRewrittenTo(sourceTarget.id, newCommit);
    expect(storage.getReviewTarget(sourceTarget.id)).toMatchObject({
      anchorBranch: "b1",
      anchorTipSha: "a".repeat(40),
      rewrittenToSha: newCommit
    });

    storage.upsertReviewTarget(sourceTarget);
    expect(storage.getReviewTarget(sourceTarget.id)).toMatchObject({
      anchorBranch: "b1",
      anchorTipSha: "a".repeat(40),
      rewrittenToSha: newCommit
    });

    storage.setReviewTargetRewrittenTo(sourceTarget.id, null);
    expect(storage.getReviewTarget(sourceTarget.id)).not.toHaveProperty("rewrittenToSha");
    storage.close();
  });

  it("moves an anchor tip only from the tip the caller read", () => {
    const { storage } = openSeeded();
    const newerTip = "e".repeat(40);
    expect(
      storage.updateReviewTargetAnchorTip(sourceTarget.id, {
        expectedTipSha: null,
        tipSha: oldCommit
      })
    ).toBe(false);
    storage.initReviewTargetAnchor(sourceTarget.id, { branch: "b1", tipSha: oldCommit });

    expect(
      storage.updateReviewTargetAnchorTip(sourceTarget.id, {
        expectedTipSha: oldCommit,
        tipSha: newerTip
      })
    ).toBe(true);
    // An older load that read oldCommit must not overwrite the newer tip.
    expect(
      storage.updateReviewTargetAnchorTip(sourceTarget.id, {
        expectedTipSha: oldCommit,
        tipSha: newCommit
      })
    ).toBe(false);
    expect(storage.getReviewTarget(sourceTarget.id)).toMatchObject({
      anchorBranch: "b1",
      anchorTipSha: newerTip
    });
    storage.close();
  });

  it("initializes an anchor only when none is stored", () => {
    const { storage } = openSeeded();
    expect(
      storage.initReviewTargetAnchor(sourceTarget.id, { branch: "b1", tipSha: oldCommit })
    ).toBe(true);
    expect(
      storage.initReviewTargetAnchor(sourceTarget.id, { branch: "b2", tipSha: newCommit })
    ).toBe(false);
    expect(storage.getReviewTarget(sourceTarget.id)).toMatchObject({
      anchorBranch: "b1",
      anchorTipSha: oldCommit
    });
    storage.close();
  });

  it("follows the project's commit ref only from the expected ref", () => {
    const { storage } = openSeeded();
    storage.updateProjectDefaultDiffTarget(project.id, {
      mode: "commit",
      ref: oldCommit
    });

    expect(
      storage.followProjectCommitRef(project.id, { fromRef: newCommit, toRef: oldCommit })
    ).toBe(false);
    expect(storage.getProject(project.id)?.defaultCommitRef).toBe(oldCommit);

    expect(
      storage.followProjectCommitRef(project.id, { fromRef: oldCommit, toRef: newCommit })
    ).toBe(true);
    expect(storage.getProject(project.id)).toMatchObject({
      defaultCommitRef: newCommit,
      defaultDiffTargetMode: "commit"
    });

    storage.updateProjectDefaultDiffTarget(project.id, { mode: "branch", ref: "main" });
    expect(
      storage.followProjectCommitRef(project.id, { fromRef: "main", toRef: newCommit })
    ).toBe(false);
    expect(storage.getProject(project.id)).toMatchObject({
      defaultBaseRef: "main",
      defaultDiffTargetMode: "branch"
    });
    storage.close();
  });

  it("does not follow a project that is not in commit mode, even on the same ref", () => {
    const { filename, storage } = openSeeded();
    withRawDatabase(filename, (db) => {
      db.prepare(
        "update projects set default_diff_target_mode = 'branch', default_commit_ref = ? where id = ?"
      ).run(oldCommit, project.id);
    });

    expect(
      storage.followProjectCommitRef(project.id, { fromRef: oldCommit, toRef: newCommit })
    ).toBe(false);
    expect(
      rawRow(
        filename,
        "select default_commit_ref, default_diff_target_mode from projects where id = ?",
        project.id
      )
    ).toEqual({ default_commit_ref: oldCommit, default_diff_target_mode: "branch" });
    storage.close();
  });

  it("lists anchored, unlinked, recent commit reviews as pairing candidates", () => {
    const { storage } = openSeeded();
    const otherProject = { id: "project-2", name: "Other", path: "/work/other" };
    storage.upsertProject(otherProject);
    const commit = (id: string, sha: string, projectId = project.id) =>
      ({
        ...sourceTarget,
        commitSha: sha,
        commitShortSha: sha.slice(0, 7),
        id,
        projectId
      }) satisfies ReviewTargetRecord;
    storage.upsertReviewTarget(commit("anchored-other-branch", "c".repeat(40)));
    storage.upsertReviewTarget(commit("no-anchor", "d".repeat(40)));
    storage.upsertReviewTarget(commit("linked", "e".repeat(40)));
    storage.upsertReviewTarget(commit("other-project", "f".repeat(40), otherProject.id));
    storage.upsertReviewTarget({
      headKind: "ref",
      headRefName: "feature",
      headRefSha: "1".repeat(40),
      id: "branch-review",
      mode: "branch",
      projectId: project.id
    });
    for (const id of [
      sourceTarget.id,
      destinationTarget.id,
      "anchored-other-branch",
      "linked",
      "other-project",
      "branch-review"
    ]) {
      storage.setReviewTargetAnchor(id, {
        branch: id === "anchored-other-branch" ? "b2" : "b1",
        tipSha: oldCommit
      });
    }
    storage.setReviewTargetRewrittenTo("linked", newCommit);

    const since = new Date(Date.now() - 60_000).toISOString();
    const ids = storage
      .listCommitPairingCandidates({
        excludeReviewTargetId: destinationTarget.id,
        projectId: project.id,
        since
      })
      .map((target) => target.id)
      .sort();
    expect(ids).toEqual(["anchored-other-branch", sourceTarget.id].sort());

    expect(
      storage.listCommitPairingCandidates({
        excludeReviewTargetId: destinationTarget.id,
        projectId: project.id,
        since: new Date(Date.now() + 60_000).toISOString()
      })
    ).toEqual([]);
    storage.close();
  });

  it("orders candidates and rewritten reviews by last use, newest first", () => {
    const { filename, storage } = openSeeded();
    const third = {
      ...sourceTarget,
      commitSha: "c".repeat(40),
      id: "commit-c"
    } satisfies ReviewTargetRecord;
    storage.upsertReviewTarget(third);
    for (const id of [sourceTarget.id, third.id]) {
      storage.setReviewTargetAnchor(id, { branch: "b1", tipSha: oldCommit });
    }
    withRawDatabase(filename, (db) => {
      db.prepare("update review_targets set last_used_at = ? where id = ?").run(
        "2026-11-01T00:00:00.000Z",
        sourceTarget.id
      );
      db.prepare("update review_targets set last_used_at = ? where id = ?").run(
        "2026-11-02T00:00:00.000Z",
        third.id
      );
    });

    expect(
      storage
        .listCommitPairingCandidates({
          excludeReviewTargetId: destinationTarget.id,
          projectId: project.id,
          since: "2026-10-01T00:00:00.000Z"
        })
        .map((target) => target.id)
    ).toEqual([third.id, sourceTarget.id]);

    storage.setReviewTargetRewrittenTo(sourceTarget.id, newCommit);
    storage.setReviewTargetRewrittenTo(third.id, newCommit);
    expect(
      storage
        .listReviewTargetsRewrittenTo({ projectId: project.id, sha: newCommit })
        .map((target) => target.id)
    ).toEqual([third.id, sourceTarget.id]);
    expect(
      storage.listReviewTargetsRewrittenTo({ projectId: project.id, sha: oldCommit })
    ).toEqual([]);
    storage.close();
  });

  it("finds the newest-used commit review of a commit", () => {
    const { filename, storage } = openSeeded();
    const sibling = {
      ...sourceTarget,
      id: "commit-a-other-parent",
      parentSha: "9".repeat(40)
    } satisfies ReviewTargetRecord;
    storage.upsertReviewTarget(sibling);
    withRawDatabase(filename, (db) => {
      db.prepare("update review_targets set last_used_at = ? where id = ?").run(
        "2026-11-01T00:00:00.000Z",
        sourceTarget.id
      );
      db.prepare("update review_targets set last_used_at = ? where id = ?").run(
        "2026-11-02T00:00:00.000Z",
        sibling.id
      );
    });

    expect(
      storage.findCommitReviewTarget({ commitSha: oldCommit, projectId: project.id })?.id
    ).toBe(sibling.id);
    expect(
      storage.findCommitReviewTarget({ commitSha: "c".repeat(40), projectId: project.id })
    ).toBeNull();
    storage.close();
  });
});

const movedAt = "2026-11-28T10:00:00.000Z";

function required<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error("Expected a stored row.");
  return value;
}

function seedFeedback(storage: DifftrayStorage) {
  const comment = storage.createReviewComment({
    body: "Rename this.",
    diffHash: "hash-old",
    excerptJson: '{"v":1}',
    lineEnd: 4,
    lineStart: 3,
    path: "a.ts",
    projectId: project.id,
    reviewTargetId: sourceTarget.id,
    side: "additions"
  });
  const secondComment = storage.createReviewComment({
    body: "Second.",
    diffHash: "hash-old",
    lineEnd: 9,
    lineStart: 9,
    path: "a.ts",
    projectId: project.id,
    reviewTargetId: sourceTarget.id,
    side: "deletions"
  });
  const fileComment = storage.createReviewFileComment({
    body: "Split this file.",
    diffHash: "hash-old",
    path: "a.ts",
    projectId: project.id,
    reviewTargetId: sourceTarget.id
  });
  storage.markReviewed({
    contentFingerprint: "fp-1",
    lineageId: "lineage-1",
    path: "a.ts",
    projectId: project.id,
    reviewedDiffHash: "hash-old",
    reviewTargetId: sourceTarget.id
  });
  storage.markReviewed({
    path: "a.ts",
    projectId: project.id,
    reviewedDiffHash: "hash-other",
    reviewTargetId: sourceTarget.id
  });
  storage.saveReviewNote({ body: "Overall.", projectId: project.id, scopeId: "scope-a" });
  return { comment, fileComment, secondComment };
}

function commentMove(
  comment: {
    readonly id: string;
    readonly diffHash: string;
    readonly reviewTargetId: string;
  },
  overrides: Partial<{
    diffHash: string;
    excerptJson: string | null;
    lineEnd: number;
    lineStart: number;
    outdated: boolean;
  }> = {}
) {
  return {
    diffHash: "hash-new",
    excerptJson: '{"v":2}',
    fromDiffHash: comment.diffHash,
    fromReviewTargetId: comment.reviewTargetId,
    id: comment.id,
    lineEnd: 6,
    lineStart: 5,
    outdated: false,
    ...overrides
  };
}

function rawRow(
  filename: string,
  sql: string,
  ...params: readonly string[]
): Record<string, unknown> | undefined {
  let row: Record<string, unknown> | undefined;
  withRawDatabase(filename, (db) => {
    row = db.prepare(sql).get(...params) as Record<string, unknown> | undefined;
  });
  return row;
}

describe("moving review marks", () => {
  it("moves one hash of a path and leaves its other hash in place", () => {
    const { filename, storage } = openSeeded();
    seedFeedback(storage);

    storage.moveReviewMarks({
      fromReviewTargetId: sourceTarget.id,
      movedAt,
      moves: [
        { fromReviewedDiffHash: "hash-old", path: "a.ts", reviewedDiffHash: "hash-new" }
      ],
      projectId: project.id,
      toReviewTargetId: destinationTarget.id
    });

    expect(storage.listReviewMarks(destinationTarget.id)).toEqual([
      { path: "a.ts", reviewedDiffHash: "hash-new", reviewTargetId: destinationTarget.id }
    ]);
    expect(storage.listReviewMarks(sourceTarget.id)).toEqual([
      { path: "a.ts", reviewedDiffHash: "hash-other", reviewTargetId: sourceTarget.id }
    ]);
    const newId = reviewMarkId({
      path: "a.ts",
      projectId: project.id,
      reviewedDiffHash: "hash-new",
      reviewTargetId: destinationTarget.id
    });
    expect(
      rawRow(
        filename,
        "select id, lineage_id, content_fingerprint from review_marks where review_target_id = ?",
        destinationTarget.id
      )
    ).toEqual({ content_fingerprint: null, id: newId, lineage_id: null });

    const oldId = reviewMarkId({
      path: "a.ts",
      projectId: project.id,
      reviewedDiffHash: "hash-old",
      reviewTargetId: sourceTarget.id
    });
    expect(moveLogRows(filename)).toEqual([
      {
        from_json: JSON.stringify({
          id: oldId,
          review_target_id: sourceTarget.id,
          reviewed_diff_hash: "hash-old",
          lineage_id: "lineage-1",
          content_fingerprint: "fp-1"
        }),
        item_id: newId,
        kind: "mark",
        moved_at: movedAt,
        to_json: JSON.stringify({
          id: newId,
          review_target_id: destinationTarget.id,
          reviewed_diff_hash: "hash-new",
          lineage_id: null,
          content_fingerprint: null
        })
      }
    ]);

    storage.markReviewed({
      path: "a.ts",
      previousPath: "old-a.ts",
      projectId: project.id,
      reviewedDiffHash: "hash-new",
      reviewTargetId: destinationTarget.id
    });
    expect(storage.listReviewMarks(destinationTarget.id)).toEqual([
      {
        path: "a.ts",
        previousPath: "old-a.ts",
        reviewedDiffHash: "hash-new",
        reviewTargetId: destinationTarget.id
      }
    ]);
    expect(
      rawRow(
        filename,
        "select id, previous_path from review_marks where review_target_id = ?",
        destinationTarget.id
      )
    ).toEqual({ id: newId, previous_path: "old-a.ts" });
    storage.close();
  });

  it("deletes the source mark when the destination already has that path and hash", () => {
    const { filename, storage } = openSeeded();
    seedFeedback(storage);
    storage.markReviewed({
      path: "a.ts",
      projectId: project.id,
      reviewedDiffHash: "hash-new",
      reviewTargetId: destinationTarget.id
    });
    const sourceMark = rawRow(
      filename,
      "select id, reviewed_at, updated_at from review_marks where review_target_id = ? and reviewed_diff_hash = 'hash-old'",
      sourceTarget.id
    );

    storage.moveReviewMarks({
      fromReviewTargetId: sourceTarget.id,
      movedAt,
      moves: [
        { fromReviewedDiffHash: "hash-old", path: "a.ts", reviewedDiffHash: "hash-new" }
      ],
      projectId: project.id,
      toReviewTargetId: destinationTarget.id
    });

    expect(storage.listReviewMarks(destinationTarget.id)).toEqual([
      { path: "a.ts", reviewedDiffHash: "hash-new", reviewTargetId: destinationTarget.id }
    ]);
    expect(storage.listReviewMarks(sourceTarget.id)).toEqual([
      { path: "a.ts", reviewedDiffHash: "hash-other", reviewTargetId: sourceTarget.id }
    ]);
    const destinationId = reviewMarkId({
      path: "a.ts",
      projectId: project.id,
      reviewedDiffHash: "hash-new",
      reviewTargetId: destinationTarget.id
    });
    expect(moveLogRows(filename)).toEqual([
      {
        from_json: JSON.stringify({
          id: sourceMark?.id,
          review_target_id: sourceTarget.id,
          path: "a.ts",
          previous_path: null,
          reviewed_diff_hash: "hash-old",
          reviewed_at: sourceMark?.reviewed_at,
          updated_at: sourceMark?.updated_at,
          lineage_id: "lineage-1",
          content_fingerprint: "fp-1"
        }),
        item_id: destinationId,
        kind: "mark",
        moved_at: movedAt,
        to_json: JSON.stringify({ deleted: true, merged_into: destinationId })
      }
    ]);
    storage.close();
  });

  it("writes no log row for a mark that is missing or already in place", () => {
    const { filename, storage } = openSeeded();
    seedFeedback(storage);

    storage.moveReviewMarks({
      fromReviewTargetId: sourceTarget.id,
      movedAt,
      moves: [
        { fromReviewedDiffHash: "hash-missing", path: "a.ts", reviewedDiffHash: "x" },
        {
          fromReviewedDiffHash: "hash-other",
          path: "a.ts",
          reviewedDiffHash: "hash-other"
        }
      ],
      projectId: project.id,
      toReviewTargetId: sourceTarget.id
    });

    expect(storage.listReviewMarks(sourceTarget.id)).toHaveLength(2);
    expect(moveLogRows(filename)).toEqual([]);
    storage.close();
  });
});

describe("moving review comments", () => {
  it("moves a line comment without touching its body or timestamps", () => {
    const { filename, storage } = openSeeded();
    const { comment } = seedFeedback(storage);

    storage.moveReviewComments({
      movedAt,
      moves: [commentMove(comment)],
      projectId: project.id,
      toReviewTargetId: destinationTarget.id
    });

    expect(storage.getReviewComment(comment.id)).toEqual({
      ...comment,
      diffHash: "hash-new",
      excerptJson: '{"v":2}',
      lineEnd: 6,
      lineStart: 5,
      outdatedAt: null,
      reviewTargetId: destinationTarget.id
    });
    expect(moveLogRows(filename)).toEqual([
      {
        from_json: JSON.stringify({
          review_target_id: sourceTarget.id,
          diff_hash: "hash-old",
          line_start: 3,
          line_end: 4,
          excerpt_json: '{"v":1}'
        }),
        item_id: comment.id,
        kind: "comment",
        moved_at: movedAt,
        to_json: JSON.stringify({
          review_target_id: destinationTarget.id,
          diff_hash: "hash-new",
          line_start: 5,
          line_end: 6,
          excerpt_json: '{"v":2}'
        })
      }
    ]);
    storage.close();
  });

  it("sets, keeps and clears outdated_at", () => {
    const { storage } = openSeeded();
    const { comment } = seedFeedback(storage);
    const move = (outdated: boolean) => {
      storage.moveReviewComments({
        movedAt,
        moves: [
          commentMove(required(storage.getReviewComment(comment.id)), { outdated })
        ],
        projectId: project.id,
        toReviewTargetId: destinationTarget.id
      });
    };

    move(true);
    expect(storage.getReviewComment(comment.id)?.outdatedAt).toBe(movedAt);

    storage.moveReviewComments({
      movedAt: "2026-11-29T00:00:00.000Z",
      moves: [
        commentMove(required(storage.getReviewComment(comment.id)), { outdated: true })
      ],
      projectId: project.id,
      toReviewTargetId: destinationTarget.id
    });
    expect(storage.getReviewComment(comment.id)?.outdatedAt).toBe(movedAt);

    move(false);
    expect(storage.getReviewComment(comment.id)?.outdatedAt).toBeNull();
    storage.close();
  });

  it("moves a file comment the same way, without lines", () => {
    const { filename, storage } = openSeeded();
    const { fileComment } = seedFeedback(storage);

    const moveFileComment = (
      at: string,
      excerptJson: string | null,
      outdated: boolean
    ) => {
      const current = required(storage.getReviewFileComment(fileComment.id));
      storage.moveReviewFileComments({
        movedAt: at,
        moves: [
          {
            diffHash: "hash-new",
            excerptJson,
            fromDiffHash: current.diffHash,
            fromReviewTargetId: current.reviewTargetId,
            id: fileComment.id,
            outdated
          }
        ],
        projectId: project.id,
        toReviewTargetId: destinationTarget.id
      });
    };

    moveFileComment(movedAt, '{"v":2}', true);
    expect(storage.getReviewFileComment(fileComment.id)).toEqual({
      ...fileComment,
      diffHash: "hash-new",
      excerptJson: '{"v":2}',
      outdatedAt: movedAt,
      reviewTargetId: destinationTarget.id
    });
    expect(moveLogRows(filename)).toEqual([
      {
        from_json: JSON.stringify({
          review_target_id: sourceTarget.id,
          diff_hash: "hash-old",
          excerpt_json: null,
          outdated_at: null
        }),
        item_id: fileComment.id,
        kind: "file_comment",
        moved_at: movedAt,
        to_json: JSON.stringify({
          review_target_id: destinationTarget.id,
          diff_hash: "hash-new",
          excerpt_json: '{"v":2}',
          outdated_at: movedAt
        })
      }
    ]);

    moveFileComment("2026-11-29T00:00:00.000Z", '{"v":3}', true);
    expect(storage.getReviewFileComment(fileComment.id)).toMatchObject({
      excerptJson: '{"v":3}',
      outdatedAt: movedAt
    });

    moveFileComment("2026-11-30T00:00:00.000Z", '{"v":3}', false);
    expect(storage.getReviewFileComment(fileComment.id)?.outdatedAt).toBeNull();
    expect(moveLogRows(filename)).toHaveLength(3);
    storage.close();
  });

  it("writes no log row for an item whose values did not change", () => {
    const { filename, storage } = openSeeded();
    const { comment, fileComment } = seedFeedback(storage);

    storage.moveReviewComments({
      movedAt,
      moves: [
        commentMove(comment, {
          diffHash: comment.diffHash,
          excerptJson: comment.excerptJson,
          lineEnd: comment.lineEnd,
          lineStart: comment.lineStart
        })
      ],
      projectId: project.id,
      toReviewTargetId: sourceTarget.id
    });
    storage.moveReviewFileComments({
      movedAt,
      moves: [
        {
          diffHash: fileComment.diffHash,
          excerptJson: null,
          fromDiffHash: fileComment.diffHash,
          fromReviewTargetId: fileComment.reviewTargetId,
          id: fileComment.id,
          outdated: false
        }
      ],
      projectId: project.id,
      toReviewTargetId: sourceTarget.id
    });

    expect(storage.getReviewComment(comment.id)).toEqual(comment);
    expect(storage.getReviewFileComment(fileComment.id)).toEqual(fileComment);
    expect(moveLogRows(filename)).toEqual([]);
    storage.close();
  });

  it("skips an item whose row no longer has the target and hash the caller read", () => {
    const { filename, storage } = openSeeded();
    const { comment, fileComment } = seedFeedback(storage);

    storage.moveReviewComments({
      movedAt,
      moves: [{ ...commentMove(comment), fromDiffHash: "hash-stale" }],
      projectId: project.id,
      toReviewTargetId: destinationTarget.id
    });
    storage.moveReviewFileComments({
      movedAt,
      moves: [
        {
          diffHash: "hash-new",
          excerptJson: null,
          fromDiffHash: fileComment.diffHash,
          fromReviewTargetId: destinationTarget.id,
          id: fileComment.id,
          outdated: false
        }
      ],
      projectId: project.id,
      toReviewTargetId: destinationTarget.id
    });

    expect(storage.getReviewComment(comment.id)).toEqual(comment);
    expect(storage.getReviewFileComment(fileComment.id)).toEqual(fileComment);
    expect(moveLogRows(filename)).toEqual([]);
    storage.close();
  });

  it("rolls back the whole batch when a statement fails midway", () => {
    const { filename, storage } = openSeeded();
    const { comment, secondComment } = seedFeedback(storage);
    withRawDatabase(filename, (db) => {
      db.exec(`create trigger fail_second_comment before update on review_comments
        when old.id = '${secondComment.id}'
        begin select raise(abort, 'move failed'); end;`);
    });

    expect(() =>
      storage.moveReviewComments({
        movedAt,
        moves: [commentMove(comment), commentMove(secondComment)],
        projectId: project.id,
        toReviewTargetId: destinationTarget.id
      })
    ).toThrow(/move failed/);

    expect(storage.getReviewComment(comment.id)).toEqual(comment);
    expect(storage.getReviewComment(secondComment.id)).toEqual(secondComment);
    expect(moveLogRows(filename)).toEqual([]);
    storage.close();
  });
});

describe("moving the review note", () => {
  it("moves the note into an empty scope and bumps both scope revisions", () => {
    const { filename, storage } = openSeeded();
    seedFeedback(storage);
    const note = required(storage.getReviewNote("scope-a"));
    const fromSnapshot = storage.getReviewNoteSnapshot("scope-a");
    const toSnapshot = storage.getReviewNoteSnapshot("scope-b");

    expect(
      storage.moveReviewNote({
        fromScopeId: "scope-a",
        movedAt,
        projectId: project.id,
        toScopeId: "scope-b"
      })
    ).toBe(true);

    expect(storage.getReviewNote("scope-a")).toBeNull();
    expect(storage.getReviewNote("scope-b")).toEqual({ ...note, scopeId: "scope-b" });
    expect(storage.getReviewNoteSnapshot("scope-a")).toMatchObject({
      revision: fromSnapshot.revision + 1
    });
    expect(storage.getReviewNoteSnapshot("scope-b")).toMatchObject({
      revision: toSnapshot.revision + 1
    });
    expect(storage.getReviewNoteSnapshot("scope-a").token).not.toBe(fromSnapshot.token);
    expect(storage.getReviewNoteSnapshot("scope-b").token).not.toBe(toSnapshot.token);
    expect(moveLogRows(filename)).toEqual([
      {
        from_json: JSON.stringify({ scope_id: "scope-a" }),
        item_id: "scope-b",
        kind: "note",
        moved_at: movedAt,
        to_json: JSON.stringify({ scope_id: "scope-b" })
      }
    ]);
    storage.close();
  });

  it("changes nothing when the target scope already has a note", () => {
    const { filename, storage } = openSeeded();
    seedFeedback(storage);
    storage.saveReviewNote({ body: "Newer.", projectId: project.id, scopeId: "scope-b" });
    const fromSnapshot = storage.getReviewNoteSnapshot("scope-a");
    const toSnapshot = storage.getReviewNoteSnapshot("scope-b");

    expect(
      storage.moveReviewNote({
        fromScopeId: "scope-a",
        movedAt,
        projectId: project.id,
        toScopeId: "scope-b"
      })
    ).toBe(false);

    expect(storage.getReviewNoteSnapshot("scope-a")).toEqual(fromSnapshot);
    expect(storage.getReviewNoteSnapshot("scope-b")).toEqual(toSnapshot);
    expect(moveLogRows(filename)).toEqual([]);
    storage.close();
  });
});

describe("applying a commit carry", () => {
  function carryInput(
    seeded: ReturnType<typeof seedFeedback>,
    overrides: Partial<{ rewrittenToSha: string; toReviewTargetId: string }> = {}
  ) {
    return {
      comments: [commentMove(seeded.comment)],
      fileComments: [
        {
          diffHash: "hash-new",
          excerptJson: null,
          fromDiffHash: seeded.fileComment.diffHash,
          fromReviewTargetId: seeded.fileComment.reviewTargetId,
          id: seeded.fileComment.id,
          outdated: false
        }
      ],
      fromReviewTargetId: sourceTarget.id,
      marks: [
        { fromReviewedDiffHash: "hash-old", path: "a.ts", reviewedDiffHash: "hash-new" }
      ],
      movedAt,
      projectId: project.id,
      rewrittenToSha: newCommit,
      toReviewTargetId: destinationTarget.id,
      ...overrides
    };
  }

  it("moves everything and links the source in one transaction", () => {
    const { filename, storage } = openSeeded();
    const seeded = seedFeedback(storage);
    const before = feedbackRevision(filename);

    expect(storage.applyCommitCarry(carryInput(seeded))).toBe(true);

    expect(storage.listReviewMarks(destinationTarget.id)).toHaveLength(1);
    expect(storage.getReviewComment(seeded.comment.id)?.reviewTargetId).toBe(
      destinationTarget.id
    );
    expect(storage.getReviewFileComment(seeded.fileComment.id)?.reviewTargetId).toBe(
      destinationTarget.id
    );
    expect(storage.getReviewTarget(sourceTarget.id)?.rewrittenToSha).toBe(newCommit);
    expect(feedbackRevision(filename)).toBe(before + 1);
    expect(moveLogRows(filename).map((row) => row.kind)).toEqual([
      "mark",
      "comment",
      "file_comment"
    ]);
    storage.close();
  });

  it("leaves marks, comments and the link as they were when the file comment step fails", () => {
    const { filename, storage } = openSeeded();
    const seeded = seedFeedback(storage);
    const marks = storage.listReviewMarks(sourceTarget.id);
    withRawDatabase(filename, (db) => {
      db.exec(`create trigger fail_file_comment before update on review_file_comments
        begin select raise(abort, 'file comment failed'); end;`);
    });

    expect(() => storage.applyCommitCarry(carryInput(seeded))).toThrow(
      /file comment failed/
    );

    expect(storage.listReviewMarks(sourceTarget.id)).toEqual(marks);
    expect(storage.listReviewMarks(destinationTarget.id)).toEqual([]);
    expect(storage.getReviewComment(seeded.comment.id)).toEqual(seeded.comment);
    expect(storage.getReviewTarget(sourceTarget.id)).not.toHaveProperty("rewrittenToSha");
    expect(moveLogRows(filename)).toEqual([]);
    storage.close();
  });

  it("refuses a second carry from the same source to another destination", () => {
    const { filename, storage } = openSeeded();
    const seeded = seedFeedback(storage);
    const otherCommit = "c".repeat(40);
    const otherTarget = {
      ...destinationTarget,
      commitSha: otherCommit,
      id: "commit-c"
    } satisfies ReviewTargetRecord;
    storage.upsertReviewTarget(otherTarget);
    expect(storage.applyCommitCarry(carryInput(seeded))).toBe(true);
    const late = storage.createReviewComment({
      body: "Late.",
      diffHash: "hash-old",
      lineEnd: 1,
      lineStart: 1,
      path: "a.ts",
      projectId: project.id,
      reviewTargetId: sourceTarget.id,
      side: "additions"
    });
    const logCount = moveLogRows(filename).length;
    const revision = feedbackRevision(filename);

    expect(
      storage.applyCommitCarry({
        ...carryInput(seeded, {
          rewrittenToSha: otherCommit,
          toReviewTargetId: otherTarget.id
        }),
        comments: [commentMove(late)]
      })
    ).toBe(false);

    expect(storage.getReviewTarget(sourceTarget.id)?.rewrittenToSha).toBe(newCommit);
    expect(storage.getReviewComment(late.id)).toEqual(late);
    expect(storage.getReviewComment(seeded.comment.id)?.reviewTargetId).toBe(
      destinationTarget.id
    );
    expect(moveLogRows(filename)).toHaveLength(logCount);
    expect(feedbackRevision(filename)).toBe(revision);
    storage.close();
  });

  it("carries late feedback to the same destination and clears the destination's own link", () => {
    const { filename, storage } = openSeeded();
    const seeded = seedFeedback(storage);
    storage.setReviewTargetRewrittenTo(destinationTarget.id, "c".repeat(40));
    expect(storage.applyCommitCarry(carryInput(seeded))).toBe(true);
    expect(storage.getReviewTarget(destinationTarget.id)).not.toHaveProperty(
      "rewrittenToSha"
    );

    const late = storage.createReviewComment({
      body: "Late.",
      diffHash: "hash-old",
      lineEnd: 1,
      lineStart: 1,
      path: "a.ts",
      projectId: project.id,
      reviewTargetId: sourceTarget.id,
      side: "additions"
    });
    storage.saveReviewNote({ body: "Newer.", projectId: project.id, scopeId: "scope-b" });

    expect(
      storage.applyCommitCarry({
        ...carryInput(seeded),
        comments: [commentMove(late)],
        fileComments: [],
        marks: [],
        note: { fromScopeId: "scope-a", toScopeId: "scope-b" }
      })
    ).toBe(true);
    expect(storage.getReviewComment(late.id)?.reviewTargetId).toBe(destinationTarget.id);
    expect(storage.getReviewNote("scope-a")?.body).toBe("Overall.");
    expect(storage.getReviewNote("scope-b")?.body).toBe("Newer.");

    storage.deleteReviewNote("scope-b");
    const revision = feedbackRevision(filename);
    expect(
      storage.applyCommitCarry({
        ...carryInput(seeded),
        comments: [],
        fileComments: [],
        marks: [],
        note: { fromScopeId: "scope-a", toScopeId: "scope-b" }
      })
    ).toBe(true);
    expect(storage.getReviewNote("scope-a")).toBeNull();
    expect(storage.getReviewNote("scope-b")?.body).toBe("Overall.");
    expect(feedbackRevision(filename)).toBe(revision + 1);
    storage.close();
  });

  it("bumps the revision once for a carry that only changes links", () => {
    const { filename, storage } = openSeeded();
    const seeded = seedFeedback(storage);
    const empty = { ...carryInput(seeded), comments: [], fileComments: [], marks: [] };

    const beforeLink = feedbackRevision(filename);
    expect(storage.applyCommitCarry(empty)).toBe(true);
    expect(storage.getReviewTarget(sourceTarget.id)?.rewrittenToSha).toBe(newCommit);
    expect(feedbackRevision(filename)).toBe(beforeLink + 1);

    const beforeReplay = feedbackRevision(filename);
    expect(storage.applyCommitCarry(empty)).toBe(true);
    expect(feedbackRevision(filename)).toBe(beforeReplay);

    storage.setReviewTargetRewrittenTo(destinationTarget.id, "c".repeat(40));
    const beforeRetry = feedbackRevision(filename);
    expect(storage.applyCommitCarry(empty)).toBe(true);
    expect(storage.getReviewTarget(destinationTarget.id)?.rewrittenToSha).toBe(
      "c".repeat(40)
    );
    expect(feedbackRevision(filename)).toBe(beforeRetry);
    storage.close();
  });

  it("refuses a fresh link when the source's anchor tip moved since it was read", () => {
    const { storage } = openSeeded();
    const seeded = seedFeedback(storage);
    storage.initReviewTargetAnchor(sourceTarget.id, { branch: "b1", tipSha: oldCommit });
    storage.updateReviewTargetAnchorTip(sourceTarget.id, {
      expectedTipSha: oldCommit,
      tipSha: "e".repeat(40)
    });

    expect(
      storage.applyCommitCarry({ ...carryInput(seeded), expectedAnchorTipSha: oldCommit })
    ).toBe(false);
    expect(storage.getReviewTarget(sourceTarget.id)).not.toHaveProperty("rewrittenToSha");
    expect(storage.getReviewComment(seeded.comment.id)).toEqual(seeded.comment);

    expect(
      storage.applyCommitCarry({
        ...carryInput(seeded),
        comments: [],
        fileComments: [],
        marks: [],
        expectedAnchorTipSha: oldCommit,
        note: { fromScopeId: "scope-a", toScopeId: "scope-b" }
      })
    ).toBe(false);
    expect(storage.getReviewNote("scope-a")?.body).toBe("Overall.");

    expect(
      storage.applyCommitCarry({
        ...carryInput(seeded),
        expectedAnchorTipSha: "e".repeat(40)
      })
    ).toBe(true);
    expect(storage.getReviewTarget(sourceTarget.id)?.rewrittenToSha).toBe(newCommit);
    storage.close();
  });

  it("clears the destination's own link on a fresh pairing only", () => {
    const { storage } = openSeeded();
    const seeded = seedFeedback(storage);
    const successor = "c".repeat(40);
    storage.setReviewTargetRewrittenTo(destinationTarget.id, successor);

    expect(storage.applyCommitCarry(carryInput(seeded))).toBe(true);
    expect(storage.getReviewTarget(destinationTarget.id)).not.toHaveProperty(
      "rewrittenToSha"
    );

    storage.setReviewTargetRewrittenTo(destinationTarget.id, successor);
    const late = storage.createReviewComment({
      body: "Late.",
      diffHash: "hash-old",
      lineEnd: 1,
      lineStart: 1,
      path: "a.ts",
      projectId: project.id,
      reviewTargetId: sourceTarget.id,
      side: "additions"
    });
    expect(
      storage.applyCommitCarry({
        ...carryInput(seeded),
        comments: [commentMove(late)],
        fileComments: [],
        marks: []
      })
    ).toBe(true);
    expect(storage.getReviewComment(late.id)?.reviewTargetId).toBe(destinationTarget.id);
    expect(storage.getReviewTarget(destinationTarget.id)?.rewrittenToSha).toBe(successor);

    expect(
      storage.applyCommitCarry({
        ...carryInput(seeded),
        comments: [],
        fileComments: [],
        marks: [],
        note: { fromScopeId: "scope-a", toScopeId: "scope-b" }
      })
    ).toBe(true);
    expect(storage.getReviewNote("scope-b")?.body).toBe("Overall.");
    expect(storage.getReviewTarget(destinationTarget.id)?.rewrittenToSha).toBe(successor);
    storage.close();
  });
});

describe("feedback revision on moves", () => {
  it("rises by exactly 1 after a comment batch that changes one comment", () => {
    const { filename, storage } = openSeeded();
    const { comment } = seedFeedback(storage);
    const before = feedbackRevision(filename);

    storage.moveReviewComments({
      movedAt,
      moves: [commentMove(comment)],
      projectId: project.id,
      toReviewTargetId: destinationTarget.id
    });

    expect(feedbackRevision(filename)).toBe(before + 1);
    storage.close();
  });

  it("does not rise after a batch that changes nothing", () => {
    const { filename, storage } = openSeeded();
    const { comment } = seedFeedback(storage);
    const before = feedbackRevision(filename);

    storage.moveReviewComments({
      movedAt,
      moves: [{ ...commentMove(comment), fromDiffHash: "hash-stale" }],
      projectId: project.id,
      toReviewTargetId: destinationTarget.id
    });

    expect(feedbackRevision(filename)).toBe(before);
    storage.close();
  });

  it("rises after moveReviewNote", () => {
    const { filename, storage } = openSeeded();
    seedFeedback(storage);
    const before = feedbackRevision(filename);

    storage.moveReviewNote({
      fromScopeId: "scope-a",
      movedAt,
      projectId: project.id,
      toScopeId: "scope-b"
    });

    expect(feedbackRevision(filename)).toBe(before + 1);
    storage.close();
  });

  it("rises by exactly 1 after a comment batch that changes two comments", () => {
    const { filename, storage } = openSeeded();
    const { comment, secondComment } = seedFeedback(storage);
    const before = feedbackRevision(filename);

    storage.moveReviewComments({
      movedAt,
      moves: [commentMove(comment), commentMove(secondComment)],
      projectId: project.id,
      toReviewTargetId: destinationTarget.id
    });

    expect(feedbackRevision(filename)).toBe(before + 1);
    storage.close();
  });

  it("rises after a move that changes only excerpt_json", () => {
    const { filename, storage } = openSeeded();
    const { comment } = seedFeedback(storage);
    const before = feedbackRevision(filename);

    storage.moveReviewComments({
      movedAt,
      moves: [
        commentMove(comment, {
          diffHash: comment.diffHash,
          excerptJson: '{"v":3}',
          lineEnd: comment.lineEnd,
          lineStart: comment.lineStart
        })
      ],
      projectId: project.id,
      toReviewTargetId: sourceTarget.id
    });

    expect(feedbackRevision(filename)).toBe(before + 1);
    storage.close();
  });

  it("rises when another writer changes a comment's target, lines or outdated state", () => {
    const { filename, storage } = openSeeded();
    const { comment, fileComment } = seedFeedback(storage);
    const updates = [
      ["review_comments", "line_start = 7"],
      ["review_comments", "outdated_at = 'now'"],
      ["review_file_comments", `review_target_id = '${destinationTarget.id}'`],
      ["review_file_comments", "outdated_at = 'now'"]
    ] as const;
    for (const [table, assignment] of updates) {
      const before = feedbackRevision(filename);
      withRawDatabase(filename, (db) => {
        db.prepare(`update ${table} set ${assignment} where id = ?`).run(
          table === "review_comments" ? comment.id : fileComment.id
        );
      });
      expect(feedbackRevision(filename)).toBe(before + 1);
    }
    const before = feedbackRevision(filename);
    withRawDatabase(filename, (db) => {
      db.exec("update review_notes set scope_id = 'scope-z' where scope_id = 'scope-a'");
    });
    expect(feedbackRevision(filename)).toBe(before + 1);
    storage.close();
  });
});

describe("review baselines follow moved marks", () => {
  function markWithBaseline(
    storage: DifftrayStorage,
    input: {
      readonly hash: string;
      readonly path?: string;
      readonly reviewTargetId: string;
      readonly text: string;
    }
  ): void {
    expect(
      storage.verifyAndMarkReviewed({
        baseline: { oldBlobId: "blob-old", text: input.text },
        currentDiffHash: input.hash,
        displayedDiffHash: input.hash,
        path: input.path ?? "a.txt",
        projectId: project.id,
        reviewTargetId: input.reviewTargetId
      })
    ).toEqual({ marked: true });
  }

  function carry(
    storage: DifftrayStorage,
    marks: readonly {
      readonly fromReviewedDiffHash: string;
      readonly path: string;
      readonly reviewedDiffHash: string;
    }[]
  ): boolean {
    return storage.applyCommitCarry({
      comments: [],
      fileComments: [],
      fromReviewTargetId: sourceTarget.id,
      marks,
      movedAt,
      projectId: project.id,
      rewrittenToSha: newCommit,
      toReviewTargetId: destinationTarget.id
    });
  }

  function baselineOf(storage: DifftrayStorage, reviewTargetId: string, path = "a.txt") {
    return storage.findReviewBaseline({ path, reviewTargetId });
  }

  it("moves the saved text with the mark and gives it the new hash", () => {
    const { storage } = openSeeded();
    markWithBaseline(storage, {
      hash: "hash-old",
      reviewTargetId: sourceTarget.id,
      text: "reviewed\n"
    });

    expect(
      carry(storage, [
        { fromReviewedDiffHash: "hash-old", path: "a.txt", reviewedDiffHash: "hash-new" }
      ])
    ).toBe(true);

    expect(baselineOf(storage, sourceTarget.id)).toBeNull();
    expect(baselineOf(storage, destinationTarget.id)).toEqual({
      oldBlobId: "blob-old",
      reviewedDiffHash: "hash-new",
      text: "reviewed\n"
    });
    storage.close();
  });

  it("keeps the hash of a mark that did not keep its reviewed state", () => {
    const { storage } = openSeeded();
    markWithBaseline(storage, {
      hash: "hash-old",
      reviewTargetId: sourceTarget.id,
      text: "reviewed\n"
    });

    carry(storage, [
      { fromReviewedDiffHash: "hash-old", path: "a.txt", reviewedDiffHash: "hash-old" }
    ]);

    expect(baselineOf(storage, destinationTarget.id)).toMatchObject({
      reviewedDiffHash: "hash-old",
      text: "reviewed\n"
    });
    storage.close();
  });

  it("deletes the source text when the mark merges into the destination's mark", () => {
    const { storage } = openSeeded();
    markWithBaseline(storage, {
      hash: "hash-old",
      reviewTargetId: sourceTarget.id,
      text: "source\n"
    });
    markWithBaseline(storage, {
      hash: "hash-new",
      reviewTargetId: destinationTarget.id,
      text: "destination\n"
    });

    carry(storage, [
      { fromReviewedDiffHash: "hash-old", path: "a.txt", reviewedDiffHash: "hash-new" }
    ]);

    expect(baselineOf(storage, sourceTarget.id)).toBeNull();
    expect(baselineOf(storage, destinationTarget.id)).toMatchObject({
      text: "destination\n"
    });
    storage.close();
  });

  it("replaces an older destination text with the moved one", () => {
    const { storage } = openSeeded();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-20T10:00:00.000Z"));
    markWithBaseline(storage, {
      hash: "hash-destination",
      reviewTargetId: destinationTarget.id,
      text: "destination\n"
    });
    vi.setSystemTime(new Date("2026-11-21T10:00:00.000Z"));
    markWithBaseline(storage, {
      hash: "hash-old",
      reviewTargetId: sourceTarget.id,
      text: "source\n"
    });

    carry(storage, [
      { fromReviewedDiffHash: "hash-old", path: "a.txt", reviewedDiffHash: "hash-new" }
    ]);

    expect(baselineOf(storage, sourceTarget.id)).toBeNull();
    expect(baselineOf(storage, destinationTarget.id)).toEqual({
      oldBlobId: "blob-old",
      reviewedDiffHash: "hash-new",
      text: "source\n"
    });
    storage.close();
  });

  it("keeps a newer destination text and deletes the moved one", () => {
    const { storage } = openSeeded();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-20T10:00:00.000Z"));
    markWithBaseline(storage, {
      hash: "hash-old",
      reviewTargetId: sourceTarget.id,
      text: "source\n"
    });
    vi.setSystemTime(new Date("2026-11-21T10:00:00.000Z"));
    markWithBaseline(storage, {
      hash: "hash-destination",
      reviewTargetId: destinationTarget.id,
      text: "destination\n"
    });

    carry(storage, [
      { fromReviewedDiffHash: "hash-old", path: "a.txt", reviewedDiffHash: "hash-new" }
    ]);

    expect(baselineOf(storage, sourceTarget.id)).toBeNull();
    expect(baselineOf(storage, destinationTarget.id)).toEqual({
      oldBlobId: "blob-old",
      reviewedDiffHash: "hash-destination",
      text: "destination\n"
    });
    storage.close();
  });

  it("leaves the text of another path under the source target", () => {
    const { storage } = openSeeded();
    markWithBaseline(storage, {
      hash: "hash-old",
      reviewTargetId: sourceTarget.id,
      text: "a\n"
    });
    markWithBaseline(storage, {
      hash: "hash-b",
      path: "b.txt",
      reviewTargetId: sourceTarget.id,
      text: "b\n"
    });

    carry(storage, [
      { fromReviewedDiffHash: "hash-old", path: "a.txt", reviewedDiffHash: "hash-new" }
    ]);

    expect(baselineOf(storage, sourceTarget.id, "b.txt")).toMatchObject({ text: "b\n" });
    storage.close();
  });

  it("gives the text the new hash when a mark moves inside one target", () => {
    const { storage } = openSeeded();
    markWithBaseline(storage, {
      hash: "hash-old",
      reviewTargetId: sourceTarget.id,
      text: "reviewed\n"
    });

    storage.moveReviewMarks({
      fromReviewTargetId: sourceTarget.id,
      movedAt,
      moves: [
        { fromReviewedDiffHash: "hash-old", path: "a.txt", reviewedDiffHash: "hash-new" }
      ],
      projectId: project.id,
      toReviewTargetId: sourceTarget.id
    });

    expect(baselineOf(storage, sourceTarget.id)).toEqual({
      oldBlobId: "blob-old",
      reviewedDiffHash: "hash-new",
      text: "reviewed\n"
    });
    storage.close();
  });

  it("never writes the saved text into the move log", () => {
    const { filename, storage } = openSeeded();
    const text = "SINCE_REVIEW_MOVE_LOG_TEXT\n";
    markWithBaseline(storage, {
      hash: "hash-old",
      reviewTargetId: sourceTarget.id,
      text
    });
    markWithBaseline(storage, {
      hash: "hash-b",
      path: "b.txt",
      reviewTargetId: sourceTarget.id,
      text
    });
    markWithBaseline(storage, {
      hash: "hash-b-new",
      path: "b.txt",
      reviewTargetId: destinationTarget.id,
      text: "destination\n"
    });

    carry(storage, [
      { fromReviewedDiffHash: "hash-old", path: "a.txt", reviewedDiffHash: "hash-new" },
      { fromReviewedDiffHash: "hash-b", path: "b.txt", reviewedDiffHash: "hash-b-new" }
    ]);

    const rows = moveLogRows(filename);
    expect(rows).toHaveLength(2);
    expect(JSON.stringify(rows)).not.toContain("SINCE_REVIEW_MOVE_LOG_TEXT");
    storage.close();
  });

  it("leaves the source text in place when the carry is refused", () => {
    const { storage } = openSeeded();
    markWithBaseline(storage, {
      hash: "hash-old",
      reviewTargetId: sourceTarget.id,
      text: "reviewed\n"
    });
    storage.setReviewTargetRewrittenTo(sourceTarget.id, "c".repeat(40));

    expect(
      carry(storage, [
        { fromReviewedDiffHash: "hash-old", path: "a.txt", reviewedDiffHash: "hash-new" }
      ])
    ).toBe(false);

    expect(baselineOf(storage, sourceTarget.id)).toMatchObject({
      reviewedDiffHash: "hash-old",
      text: "reviewed\n"
    });
    expect(baselineOf(storage, destinationTarget.id)).toBeNull();
    storage.close();
  });
});
