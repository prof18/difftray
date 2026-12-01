import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  openStorage,
  type DifftrayStorage,
  type ProjectRecord,
  type ReviewTargetRecord,
  type VerifyAndMarkReviewedInput
} from "../src/index.js";

const project = {
  id: "project-1",
  name: "Difftray",
  path: "/work/difftray"
} satisfies ProjectRecord;

const otherProject = {
  id: "project-2",
  name: "Other",
  path: "/work/other"
} satisfies ProjectRecord;

const reviewTarget = {
  headKind: "working_tree",
  headRefName: "main",
  headRefSha: "1111111111111111111111111111111111111111",
  id: "target-1",
  mode: "working_tree",
  projectId: project.id
} satisfies ReviewTargetRecord;

const rebasedTarget = {
  ...reviewTarget,
  headRefSha: "2222222222222222222222222222222222222222",
  id: "target-2"
} satisfies ReviewTargetRecord;

const thirdTarget = {
  ...reviewTarget,
  headRefSha: "3333333333333333333333333333333333333333",
  id: "target-3"
} satisfies ReviewTargetRecord;

const otherProjectTarget = {
  ...reviewTarget,
  id: "target-other",
  projectId: otherProject.id
} satisfies ReviewTargetRecord;

const lineage = "lineage-1";

const temporaryDirectories: string[] = [];

afterEach(() => {
  vi.useRealTimers();
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

function temporaryDatabasePath(): string {
  const directory = mkdtempSync(path.join(tmpdir(), "difftray-baseline-"));
  temporaryDirectories.push(directory);
  return path.join(directory, "difftray.sqlite");
}

function seed(storage: DifftrayStorage): DifftrayStorage {
  storage.upsertProject(project);
  storage.upsertProject(otherProject);
  storage.upsertReviewTarget(reviewTarget);
  storage.upsertReviewTarget(rebasedTarget);
  storage.upsertReviewTarget(thirdTarget);
  storage.upsertReviewTarget(otherProjectTarget);
  return storage;
}

function openSeeded(): DifftrayStorage {
  return seed(openStorage(":memory:"));
}

function markInput(
  overrides: Partial<VerifyAndMarkReviewedInput> = {}
): VerifyAndMarkReviewedInput {
  return {
    currentDiffHash: "hash-1",
    displayedDiffHash: "hash-1",
    path: "a.txt",
    projectId: project.id,
    reviewTargetId: reviewTarget.id,
    ...overrides
  };
}

describe("review baselines", () => {
  it("saves the text of a mark with a baseline", () => {
    const storage = openSeeded();
    expect(
      storage.verifyAndMarkReviewed(
        markInput({ baseline: { oldBlobId: "blob-1", text: "one\n" } })
      )
    ).toEqual({ marked: true });

    expect(
      storage.findReviewBaseline({ path: "a.txt", reviewTargetId: reviewTarget.id })
    ).toEqual({ oldBlobId: "blob-1", reviewedDiffHash: "hash-1", text: "one\n" });
  });

  it("replaces the row on a second mark of the same target and path", () => {
    const storage = openSeeded();
    storage.verifyAndMarkReviewed(
      markInput({ baseline: { oldBlobId: "blob-1", text: "one\n" } })
    );
    storage.verifyAndMarkReviewed(
      markInput({
        baseline: { oldBlobId: null, text: "two\n" },
        currentDiffHash: "hash-2",
        displayedDiffHash: "hash-2"
      })
    );

    expect(
      storage.findReviewBaseline({ path: "a.txt", reviewTargetId: reviewTarget.id })
    ).toEqual({ oldBlobId: null, reviewedDiffHash: "hash-2", text: "two\n" });
  });

  it("deletes the row on a mark without a baseline", () => {
    const storage = openSeeded();
    storage.verifyAndMarkReviewed(
      markInput({ baseline: { oldBlobId: null, text: "one\n" } })
    );
    storage.verifyAndMarkReviewed(
      markInput({ currentDiffHash: "hash-2", displayedDiffHash: "hash-2" })
    );

    expect(
      storage.findReviewBaseline({ path: "a.txt", reviewTargetId: reviewTarget.id })
    ).toBeNull();
  });

  it("leaves the row unchanged on a stale mark", () => {
    const storage = openSeeded();
    storage.verifyAndMarkReviewed(
      markInput({ baseline: { oldBlobId: null, text: "one\n" } })
    );

    expect(
      storage.verifyAndMarkReviewed(
        markInput({
          baseline: { oldBlobId: null, text: "two\n" },
          currentDiffHash: "hash-2",
          displayedDiffHash: "hash-3"
        })
      )
    ).toEqual({ marked: false, reason: "stale_diff" });
    expect(
      storage.findReviewBaseline({ path: "a.txt", reviewTargetId: reviewTarget.id })
    ).toEqual({ oldBlobId: null, reviewedDiffHash: "hash-1", text: "one\n" });
  });

  it("keeps one row per lineage and path", () => {
    const storage = openSeeded();
    storage.verifyAndMarkReviewed(
      markInput({ baseline: { oldBlobId: null, text: "first\n" }, lineageId: lineage })
    );
    storage.verifyAndMarkReviewed(
      markInput({
        baseline: { oldBlobId: null, text: "other path\n" },
        lineageId: lineage,
        path: "b.txt"
      })
    );
    storage.verifyAndMarkReviewed(
      markInput({
        baseline: { oldBlobId: null, text: "second\n" },
        currentDiffHash: "hash-2",
        displayedDiffHash: "hash-2",
        lineageId: lineage,
        reviewTargetId: rebasedTarget.id
      })
    );

    expect(
      storage.findReviewBaseline({
        lineageId: lineage,
        path: "a.txt",
        reviewTargetId: reviewTarget.id
      })
    ).toEqual({ oldBlobId: null, reviewedDiffHash: "hash-2", text: "second\n" });
    expect(
      storage.findReviewBaseline({ path: "a.txt", reviewTargetId: reviewTarget.id })
    ).toBeNull();
    expect(
      storage.findReviewBaseline({ path: "b.txt", reviewTargetId: reviewTarget.id })
    ).toMatchObject({ text: "other path\n" });
  });

  it("prefers the current target's row over the lineage row", () => {
    const storage = openSeeded();
    storage.verifyAndMarkReviewed(
      markInput({
        baseline: { oldBlobId: null, text: "lineage" },
        lineageId: lineage,
        reviewTargetId: rebasedTarget.id
      })
    );
    storage.verifyAndMarkReviewed(
      markInput({ baseline: { oldBlobId: null, text: "own" } })
    );

    expect(
      storage.findReviewBaseline({
        lineageId: lineage,
        path: "a.txt",
        reviewTargetId: reviewTarget.id
      })
    ).toMatchObject({ text: "own" });
  });

  it("returns null without a lineage when the target has no row", () => {
    const storage = openSeeded();
    storage.verifyAndMarkReviewed(
      markInput({
        baseline: { oldBlobId: null, text: "lineage" },
        lineageId: lineage,
        reviewTargetId: rebasedTarget.id
      })
    );

    expect(
      storage.findReviewBaseline({ path: "a.txt", reviewTargetId: reviewTarget.id })
    ).toBeNull();
  });

  it("deletes the row on an unmark with the marked hash only", () => {
    const storage = openSeeded();
    storage.verifyAndMarkReviewed(
      markInput({ baseline: { oldBlobId: null, text: "one\n" } })
    );

    storage.verifyAndUnmarkReviewed(
      markInput({ currentDiffHash: "hash-other", displayedDiffHash: "hash-other" })
    );
    expect(
      storage.findReviewBaseline({ path: "a.txt", reviewTargetId: reviewTarget.id })
    ).not.toBeNull();

    storage.verifyAndUnmarkReviewed(markInput());
    expect(
      storage.findReviewBaseline({ path: "a.txt", reviewTargetId: reviewTarget.id })
    ).toBeNull();
  });

  it("deletes lineage rows with the same content fingerprint on an unmark", () => {
    const storage = openSeeded();
    storage.verifyAndMarkReviewed(
      markInput({
        baseline: { oldBlobId: null, text: "one\n" },
        contentFingerprint: "fingerprint-1",
        lineageId: lineage,
        reviewTargetId: rebasedTarget.id
      })
    );

    storage.verifyAndUnmarkReviewed(
      markInput({
        contentFingerprint: "fingerprint-1",
        currentDiffHash: "hash-9",
        displayedDiffHash: "hash-9",
        lineageId: lineage
      })
    );

    expect(
      storage.findReviewBaseline({
        lineageId: lineage,
        path: "a.txt",
        reviewTargetId: reviewTarget.id
      })
    ).toBeNull();
  });

  it("deletes the rows when the project is forgotten", () => {
    const storage = openSeeded();
    storage.verifyAndMarkReviewed(
      markInput({ baseline: { oldBlobId: null, text: "one\n" } })
    );

    storage.forgetProject(project.id);

    expect(
      storage.findReviewBaseline({ path: "a.txt", reviewTargetId: reviewTarget.id })
    ).toBeNull();
  });

  it("keeps the row when the database is opened again", () => {
    const filename = temporaryDatabasePath();
    const first = seed(openStorage(filename));
    first.verifyAndMarkReviewed(
      markInput({ baseline: { oldBlobId: "blob-1", text: "one\n" } })
    );
    first.close();

    const second = openStorage(filename);
    expect(
      second.findReviewBaseline({ path: "a.txt", reviewTargetId: reviewTarget.id })
    ).toEqual({ oldBlobId: "blob-1", reviewedDiffHash: "hash-1", text: "one\n" });
    second.close();
  });
});

describe("reconcileReviewBaselines", () => {
  const loadStartedAt = "2026-12-01T12:00:00.000Z";
  const staleBefore = "2026-11-01T12:00:00.000Z";

  function markAt(
    storage: DifftrayStorage,
    time: string,
    overrides: Partial<VerifyAndMarkReviewedInput>
  ): void {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(time));
    storage.verifyAndMarkReviewed(
      markInput({ baseline: { oldBlobId: null, text: "text\n" }, ...overrides })
    );
    vi.useRealTimers();
  }

  function reconcile(
    storage: DifftrayStorage,
    diffPaths: readonly string[]
  ): ReadonlySet<string> {
    return storage.reconcileReviewBaselines({
      diffPaths: new Set(diffPaths),
      lineageId: lineage,
      loadStartedAt,
      projectId: project.id,
      reviewTargetId: reviewTarget.id,
      staleBefore
    });
  }

  it("returns the paths with a row for the current target or lineage", () => {
    const storage = openSeeded();
    markAt(storage, "2026-12-01T11:00:00.000Z", { path: "a.txt" });
    markAt(storage, "2026-12-01T11:00:00.000Z", {
      lineageId: lineage,
      path: "b.txt",
      reviewTargetId: rebasedTarget.id
    });

    expect([...reconcile(storage, ["a.txt", "b.txt"])].sort()).toEqual([
      "a.txt",
      "b.txt"
    ]);
  });

  it("deletes rows of paths that left the diff before the load started", () => {
    const storage = openSeeded();
    markAt(storage, "2026-12-01T11:00:00.000Z", { path: "a.txt" });
    markAt(storage, "2026-12-01T11:00:00.000Z", {
      lineageId: lineage,
      path: "b.txt",
      reviewTargetId: rebasedTarget.id
    });

    expect([...reconcile(storage, [])]).toEqual([]);
    expect(
      storage.findReviewBaseline({ path: "a.txt", reviewTargetId: reviewTarget.id })
    ).toBeNull();
    expect(
      storage.findReviewBaseline({
        lineageId: lineage,
        path: "b.txt",
        reviewTargetId: reviewTarget.id
      })
    ).toBeNull();
  });

  it("keeps rows written at or after the load started", () => {
    const storage = openSeeded();
    markAt(storage, loadStartedAt, { path: "a.txt" });

    expect([...reconcile(storage, [])]).toEqual(["a.txt"]);
    expect(
      storage.findReviewBaseline({ path: "a.txt", reviewTargetId: reviewTarget.id })
    ).not.toBeNull();
  });

  it("deletes stale rows of other targets and lineages only", () => {
    const storage = openSeeded();
    markAt(storage, "2026-10-01T00:00:00.000Z", {
      path: "old.txt",
      reviewTargetId: thirdTarget.id
    });
    markAt(storage, staleBefore, {
      path: "recent.txt",
      reviewTargetId: thirdTarget.id
    });
    markAt(storage, "2026-10-01T00:00:00.000Z", {
      path: "other.txt",
      projectId: otherProject.id,
      reviewTargetId: otherProjectTarget.id
    });

    expect([...reconcile(storage, [])]).toEqual([]);
    expect(
      storage.findReviewBaseline({ path: "old.txt", reviewTargetId: thirdTarget.id })
    ).toBeNull();
    expect(
      storage.findReviewBaseline({ path: "recent.txt", reviewTargetId: thirdTarget.id })
    ).not.toBeNull();
    expect(
      storage.findReviewBaseline({
        path: "other.txt",
        reviewTargetId: otherProjectTarget.id
      })
    ).not.toBeNull();
  });
});
