import type { ReviewTarget } from "@difftray/core";
import { maxTextSnapshotBytes } from "@difftray/git";
import { describe, expect, it, vi } from "vitest";

import {
  baselineRefs,
  baselineStaleBefore,
  captureReviewBaseline,
  isBaselineEligible,
  type BaselineGit
} from "./review-baseline.js";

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
