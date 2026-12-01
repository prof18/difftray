import {
  createReviewLineageId,
  createReviewTargetId,
  type ReviewTarget
} from "@difftray/core";
import { maxTextSnapshotBytes } from "@difftray/git";
import { openStorage, type DifftrayStorage } from "@difftray/storage";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  baselineRefs,
  baselineStaleBefore,
  captureReviewBaseline,
  isBaselineEligible,
  loadReviewedBaseline,
  type BaselineGit
} from "./review-baseline.js";
import { reviewTargetRecord } from "./view-models.js";

const workingTree = {
  headRefName: "main",
  headSha: "1111111111111111111111111111111111111111",
  kind: "working_tree",
  projectId: "project-a"
} satisfies ReviewTarget;

const branch = {
  baseRefName: "origin/main",
  baseSha: "2222222222222222222222222222222222222222",
  headRefName: "feature/review",
  headSha: "3333333333333333333333333333333333333333",
  kind: "branch",
  mergeBaseSha: "4444444444444444444444444444444444444444",
  projectId: "project-a"
} satisfies ReviewTarget;

const commit = {
  commitSha: "6666666666666666666666666666666666666666",
  commitShortSha: "6666666",
  headSha: "6666666666666666666666666666666666666666",
  kind: "commit",
  parentSha: "5555555555555555555555555555555555555555",
  projectId: "project-a"
} satisfies ReviewTarget;

const binary = { byteSize: 4, digest: "digest", kind: "binary" } as const;

function fakeGit(
  overrides: Partial<{
    blob: string | null;
    blobError: Error;
    text: string | undefined;
    textError: Error;
  }> = {}
) {
  const readBlobIdAtRef = vi.fn<BaselineGit["readBlobIdAtRef"]>(async () => {
    if (overrides.blobError) throw overrides.blobError;
    return "blob" in overrides ? (overrides.blob ?? null) : "old-blob";
  });
  const readNewSideTextSnapshot = vi.fn<BaselineGit["readNewSideTextSnapshot"]>(
    async () => {
      if (overrides.textError) throw overrides.textError;
      return "text" in overrides ? overrides.text : "reviewed\n";
    }
  );
  return { readBlobIdAtRef, readNewSideTextSnapshot };
}

function capture(
  git: BaselineGit,
  overrides: Partial<Parameters<typeof captureReviewBaseline>[0]> = {}
) {
  return captureReviewBaseline({
    currentDiffHash: async () => "hash-1",
    expectedDiffHash: "hash-1",
    git,
    path: "a.txt",
    repoPath: "/repo",
    reviewTarget: workingTree,
    status: "modified",
    ...overrides
  });
}

describe("baselineRefs", () => {
  it("reads the same sides as the diff snapshots", () => {
    expect(baselineRefs(workingTree)).toEqual({
      newRef: undefined,
      oldRef: workingTree.headSha
    });
    expect(baselineRefs(branch)).toEqual({
      newRef: branch.headSha,
      oldRef: branch.mergeBaseSha
    });
    expect(baselineRefs(commit)).toEqual({
      newRef: commit.commitSha,
      oldRef: commit.parentSha
    });
  });
});

describe("isBaselineEligible", () => {
  it("accepts regular files that still exist, for every target kind", () => {
    expect(isBaselineEligible(workingTree, { content: binary, status: "modified" })).toBe(
      true
    );
    expect(isBaselineEligible(commit, { content: binary, status: "modified" })).toBe(
      true
    );
  });

  it("rejects deleted files, symlinks, submodules and mode-only changes", () => {
    expect(isBaselineEligible(workingTree, { content: binary, status: "deleted" })).toBe(
      false
    );
    expect(
      isBaselineEligible(workingTree, {
        content: { kind: "symlink", newTarget: "b" },
        status: "modified"
      })
    ).toBe(false);
    expect(
      isBaselineEligible(workingTree, {
        content: { kind: "submodule", newCommit: "c" },
        status: "modified"
      })
    ).toBe(false);
    expect(
      isBaselineEligible(workingTree, {
        content: { kind: "mode_only" },
        status: "mode_changed"
      })
    ).toBe(false);
  });
});

describe("captureReviewBaseline", () => {
  it("returns the text and the old blob id when the hash still matches", async () => {
    const git = fakeGit();
    await expect(capture(git)).resolves.toEqual({
      oldBlobId: "old-blob",
      text: "reviewed\n"
    });
    expect(git.readNewSideTextSnapshot).toHaveBeenCalledWith("/repo", undefined, "a.txt");
    expect(git.readBlobIdAtRef).toHaveBeenCalledWith(
      "/repo",
      workingTree.headSha,
      "a.txt"
    );
  });

  it("reads the old blob at the previous path of a rename", async () => {
    const git = fakeGit();
    await capture(git, { previousPath: "old.txt", status: "renamed" });
    expect(git.readBlobIdAtRef).toHaveBeenCalledWith(
      "/repo",
      workingTree.headSha,
      "old.txt"
    );
  });

  it("reads a commit target at the commit and its parent", async () => {
    const git = fakeGit();
    await capture(git, { reviewTarget: commit });
    expect(git.readNewSideTextSnapshot).toHaveBeenCalledWith(
      "/repo",
      commit.commitSha,
      "a.txt"
    );
    expect(git.readBlobIdAtRef).toHaveBeenCalledWith("/repo", commit.parentSha, "a.txt");
  });

  it("skips the blob read for an added file", async () => {
    const git = fakeGit();
    await expect(capture(git, { status: "added" })).resolves.toEqual({
      oldBlobId: null,
      text: "reviewed\n"
    });
    expect(git.readBlobIdAtRef).not.toHaveBeenCalled();
  });

  it("returns undefined for a text over the size limit", async () => {
    const git = fakeGit({ text: "x".repeat(maxTextSnapshotBytes + 1) });
    await expect(capture(git)).resolves.toBeUndefined();
  });

  it("returns undefined without a text", async () => {
    await expect(capture(fakeGit({ text: undefined }))).resolves.toBeUndefined();
  });

  it("returns undefined when the file no longer hashes as marked", async () => {
    await expect(
      capture(fakeGit(), { currentDiffHash: async () => "hash-2" })
    ).resolves.toBeUndefined();
    await expect(
      capture(fakeGit(), { currentDiffHash: async () => undefined })
    ).resolves.toBeUndefined();
  });

  it("returns undefined when a reader fails", async () => {
    await expect(
      capture(fakeGit({ textError: new Error("read failed") }))
    ).resolves.toBeUndefined();
    await expect(
      capture(fakeGit({ blobError: new Error("rev-parse failed") }))
    ).resolves.toBeUndefined();
  });
});

describe("baselineStaleBefore", () => {
  it("is thirty days before the load", () => {
    expect(baselineStaleBefore("2026-12-31T00:00:00.000Z")).toBe(
      "2026-12-01T00:00:00.000Z"
    );
  });
});

describe("loadReviewedBaseline", () => {
  const stores: DifftrayStorage[] = [];
  afterEach(() => {
    for (const store of stores.splice(0)) store.close();
  });

  const rebased = {
    ...branch,
    baseSha: "7777777777777777777777777777777777777777",
    headSha: "8888888888888888888888888888888888888888",
    mergeBaseSha: "9999999999999999999999999999999999999999"
  } satisfies ReviewTarget;
  const amended = {
    ...commit,
    commitSha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    commitShortSha: "aaaaaaa",
    headSha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  } satisfies ReviewTarget;
  const branchId = createReviewTargetId(branch);

  function seeded(): DifftrayStorage {
    const storage = openStorage(":memory:");
    stores.push(storage);
    storage.upsertProject({ id: "project-a", name: "Project A", path: "/repo" });
    for (const target of [branch, rebased, commit, amended]) {
      storage.upsertReviewTarget(
        reviewTargetRecord(createReviewTargetId(target), target)
      );
    }
    return storage;
  }

  function mark(
    storage: DifftrayStorage,
    target: ReviewTarget,
    oldBlobId: string | null,
    text = "reviewed\n"
  ): void {
    const lineageId = createReviewLineageId(target);
    storage.verifyAndMarkReviewed({
      baseline: { oldBlobId, text },
      currentDiffHash: "hash-0",
      displayedDiffHash: "hash-0",
      ...(lineageId ? { lineageId } : {}),
      path: "a.txt",
      projectId: "project-a",
      reviewTargetId: createReviewTargetId(target)
    });
  }

  function load(
    storage: DifftrayStorage,
    overrides: Partial<Parameters<typeof loadReviewedBaseline>[0]> = {}
  ) {
    const readBlobIdAtRef = vi.fn<BaselineGit["readBlobIdAtRef"]>(async () => "blob-1");
    const currentFile = vi.fn(async () => ({
      baselineEligible: true,
      diffHash: "hash-1"
    }));
    const result = loadReviewedBaseline({
      currentFile,
      expectedDiffHash: "hash-1",
      expectedReviewTargetId: branchId,
      git: { readBlobIdAtRef },
      path: "a.txt",
      repoPath: "/repo",
      reviewTarget: branch,
      reviewTargetId: branchId,
      storage,
      ...overrides
    });
    return { currentFile, readBlobIdAtRef, result };
  }

  it("reports whether the old side changed since the review", async () => {
    const storage = seeded();
    mark(storage, branch, "blob-1");

    await expect(load(storage).result).resolves.toEqual({
      baseChanged: false,
      reviewedDiffHash: "hash-0",
      text: "reviewed\n"
    });
    const changed = load(storage, {
      git: { readBlobIdAtRef: async () => "blob-2" }
    });
    await expect(changed.result).resolves.toMatchObject({ baseChanged: true });
  });

  it("treats a missing old side at both times as unchanged", async () => {
    const storage = seeded();
    mark(storage, branch, null);

    await expect(
      load(storage, { git: { readBlobIdAtRef: async () => null } }).result
    ).resolves.toMatchObject({ baseChanged: false });
  });

  it("reads the old blob at the target's old ref and the previous path", async () => {
    const storage = seeded();
    mark(storage, branch, "blob-1");

    const { readBlobIdAtRef, result } = load(storage, { previousPath: "old.txt" });
    await result;

    expect(readBlobIdAtRef).toHaveBeenCalledWith("/repo", branch.mergeBaseSha, "old.txt");
  });

  it("returns null without a saved text", async () => {
    await expect(load(seeded()).result).resolves.toBeNull();
  });

  it("returns the text a carried mark moved to a commit target", async () => {
    const storage = seeded();
    mark(storage, commit, null);
    storage.moveReviewMarks({
      fromReviewTargetId: createReviewTargetId(commit),
      movedAt: "2026-12-01T00:00:00.000Z",
      moves: [
        { fromReviewedDiffHash: "hash-0", path: "a.txt", reviewedDiffHash: "hash-0" }
      ],
      projectId: "project-a",
      toReviewTargetId: createReviewTargetId(amended)
    });

    await expect(
      load(storage, {
        expectedReviewTargetId: createReviewTargetId(amended),
        reviewTarget: amended,
        reviewTargetId: createReviewTargetId(amended)
      }).result
    ).resolves.toMatchObject({ text: "reviewed\n" });
  });

  it("returns null for another target than the client shows, before any read", async () => {
    const storage = seeded();
    mark(storage, branch, "blob-1");

    const other = load(storage, { expectedReviewTargetId: "other-target" });
    await expect(other.result).resolves.toBeNull();
    expect(other.currentFile).not.toHaveBeenCalled();
    expect(other.readBlobIdAtRef).not.toHaveBeenCalled();
  });

  it("returns null when the file left the diff, changed or is not eligible", async () => {
    const storage = seeded();
    mark(storage, branch, "blob-1");

    for (const current of [
      null,
      { baselineEligible: true, diffHash: "hash-2" },
      { baselineEligible: false, diffHash: "hash-1" }
    ]) {
      const attempt = load(storage, { currentFile: async () => current });
      await expect(attempt.result).resolves.toBeNull();
      expect(attempt.readBlobIdAtRef).not.toHaveBeenCalled();
    }
  });

  it("falls back to the text saved under another target of the lineage", async () => {
    const storage = seeded();
    mark(storage, branch, "blob-1", "lineage text\n");
    const rebasedId = createReviewTargetId(rebased);

    await expect(
      load(storage, {
        expectedReviewTargetId: rebasedId,
        reviewTarget: rebased,
        reviewTargetId: rebasedId
      }).result
    ).resolves.toMatchObject({ text: "lineage text\n" });
  });
});
