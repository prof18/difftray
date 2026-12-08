import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openStorage, type DifftrayStorage } from "@difftray/storage";
import {
  createReviewContextService,
  loadExplicitReviewState,
  loadTargetSummaries
} from "./review-context-service.js";
import { reviewMarkLineageFields } from "./review-mark-lineage.js";

const roots: string[] = [];
const stores: DifftrayStorage[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function git(root: string, ...args: string[]) {
  return execFileSync("git", ["-C", root, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"]
  }).trim();
}
function fixture() {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "difftray-agent-context-")));
  roots.push(root);
  git(root, "init", "-b", "main");
  git(root, "config", "user.email", "test@example.com");
  git(root, "config", "user.name", "Test");
  writeFileSync(path.join(root, "file.txt"), "initial\n");
  git(root, "add", ".");
  git(root, "commit", "-m", "initial");
  const store = openStorage(":memory:");
  stores.push(store);
  return { root, store, service: createReviewContextService(store) };
}

describe("explicit review contexts", () => {
  it("lists text files as text and binary files as binary", async () => {
    const { root, service } = fixture();
    const binary = (last: number) => Buffer.from([0x89, 0x50, 0, 0, last]);
    writeFileSync(path.join(root, "logo.png"), binary(1));
    writeFileSync(path.join(root, "caffè.kt"), "val a = 1\n");
    writeFileSync(path.join(root, 'caffè "1".png'), binary(1));
    writeFileSync(path.join(root, "moved.kt"), "val moved = 1\n");
    git(root, "add", ".");
    git(root, "commit", "-m", "files");
    writeFileSync(path.join(root, "file.txt"), "changed\n");
    writeFileSync(path.join(root, "logo.png"), binary(2));
    writeFileSync(path.join(root, "caffè.kt"), "val a = 2\n");
    writeFileSync(path.join(root, 'caffè "1".png'), binary(2));
    git(root, "mv", "moved.kt", "renamed.kt");
    writeFileSync(path.join(root, "new.kt"), "val b = 1\n");
    writeFileSync(path.join(root, "new.png"), binary(3));
    const kinds = async (selector: Parameters<typeof service.inspect>[1]) =>
      Object.fromEntries(
        (await service.inspect(root, selector)).files.map((file) => [
          file.path,
          file.kind
        ])
      );
    const expected = {
      "caffè.kt": "text",
      'caffè "1".png': "binary",
      "file.txt": "text",
      "logo.png": "binary",
      "new.kt": "text",
      "new.png": "binary",
      "renamed.kt": "text"
    };
    expect(await kinds({ kind: "working-tree" })).toEqual(expected);

    git(root, "add", ".");
    git(root, "commit", "-m", "change");
    expect(await kinds({ kind: "commit", commit: "HEAD" })).toEqual(expected);
  });
  it("registers distinct linked worktrees without opening tabs, freezes selected mode and visibility", async () => {
    const { root, store, service } = fixture();
    const linked = `${root}-linked`;
    roots.push(linked);
    git(root, "worktree", "add", "-b", "other", linked);
    writeFileSync(path.join(root, "file.txt"), "main edit\n");
    writeFileSync(path.join(linked, "file.txt"), "linked edit\n");
    const first = await service.inspect(root, { kind: "selected" });
    const second = await service.inspect(linked, { kind: "working-tree" });
    expect(first.projectId).not.toBe(second.projectId);
    expect(first.snapshotHash).not.toBe(second.snapshotHash);
    expect(store.listOpenProjects()).toEqual([]);
    store.updateProjectDefaultDiffTarget(first.projectId, {
      mode: "commit",
      ref: "HEAD"
    });
    store.upsertAppSettings({ ...store.getAppSettings(), showGeneratedFiles: true });
    expect((await service.validate(first.id)).snapshotHash).toBe(first.snapshotHash);
    expect(first.selector).toEqual({ kind: "working-tree" });
  });
  it("refreshes the inspected project's repository key without awaiting it", async () => {
    const { root, store } = fixture();
    const refreshed: string[] = [];
    const service = createReviewContextService(store, {
      refreshProjectRepository: (project) => {
        refreshed.push(project.id);
        return new Promise<void>(() => undefined);
      }
    });
    const failing = createReviewContextService(store, {
      refreshProjectRepository: async () => {
        throw new Error("git failed");
      }
    });

    const context = await service.inspect(root, { kind: "working-tree" });
    await failing.inspect(root, { kind: "working-tree" });

    expect(refreshed).toEqual([context.projectId]);
  });
  it("rejects content, HEAD and base-ref movement, including untracked files", async () => {
    const { root, service } = fixture();
    writeFileSync(path.join(root, "new.txt"), "one\n");
    const context = await service.inspect(root, { kind: "working-tree" });
    writeFileSync(path.join(root, "new.txt"), "two\n");
    await expect(service.validate(context.id)).rejects.toMatchObject({
      code: "stale_review"
    });
    const next = await service.inspect(root, { kind: "working-tree" });
    git(root, "add", ".");
    git(root, "commit", "-m", "next");
    await expect(service.validate(next.id)).rejects.toMatchObject({
      code: "stale_review"
    });
    git(root, "branch", "base", "HEAD~1");
    const branch = await service.inspect(root, { kind: "branch", base: "base" });
    git(root, "branch", "-f", "base", "HEAD");
    await expect(service.validate(branch.id)).rejects.toMatchObject({
      code: "stale_review"
    });
  });
  it("pins commit SHA across checkout and detects repository replacement", async () => {
    const { root, service } = fixture();
    const context = await service.inspect(root, { kind: "commit", commit: "HEAD" });
    writeFileSync(path.join(root, "file.txt"), "next\n");
    git(root, "commit", "-am", "next");
    expect((await service.validate(context.id)).reviewTargetId).toBe(
      context.reviewTargetId
    );
    const old = `${root}-old`;
    roots.push(old);
    renameSync(root, old);
    git(old, "clone", old, root);
    await expect(service.validate(context.id)).rejects.toMatchObject({
      code: "stale_review"
    });
  });
  it("retains contexts across service restart and enforces TTL and capacity", async () => {
    const { root, store } = fixture();
    let now = 100;
    const service = createReviewContextService(store, {
      now: () => now,
      ttl: 10,
      maxContexts: 1
    });
    const context = await service.inspect(root, { kind: "working-tree" });
    await expect(service.inspect(root, { kind: "working-tree" })).rejects.toMatchObject({
      code: "limit_exceeded"
    });
    const restarted = createReviewContextService(store, { now: () => now });
    expect((await restarted.validate(context.id)).id).toBe(context.id);
    now = 110;
    await expect(restarted.validate(context.id)).rejects.toMatchObject({
      code: "context_expired"
    });
    await expect(service.inspect(root, { kind: "working-tree" })).resolves.toBeDefined();
  });
  it("checks again after an asynchronous live read", async () => {
    const { root, service } = fixture();
    const context = await service.inspect(root, { kind: "working-tree" });
    await expect(
      service.withContext(context.id, { live: true }, async () => {
        writeFileSync(path.join(root, "untracked"), "changed");
        return "must not escape";
      })
    ).rejects.toMatchObject({ code: "stale_review" });
  });
  it("validates manifest reads once and rejects the next read after a change", async () => {
    const { root, service } = fixture();
    const context = await service.inspect(root, { kind: "working-tree" });
    await expect(
      service.withContext(context.id, { live: false }, async () => {
        writeFileSync(path.join(root, "untracked"), "changed");
        return "frozen manifest";
      })
    ).resolves.toBe("frozen manifest");
    await expect(
      service.withContext(context.id, { live: false }, async () => "next")
    ).rejects.toMatchObject({ code: "stale_review" });
  });
  it("rejects commit and branch contexts when uncommitted Git attributes change their diff", async () => {
    const { root, service } = fixture();
    writeFileSync(path.join(root, "file.txt"), "next\n");
    git(root, "commit", "-am", "next");
    git(root, "branch", "base", "HEAD~1");
    const branch = await service.inspect(root, { kind: "branch", base: "base" });
    const commit = await service.inspect(root, { kind: "commit", commit: "HEAD" });
    writeFileSync(path.join(root, ".gitattributes"), "file.txt binary\n");
    await expect(service.validate(branch.id)).rejects.toMatchObject({
      code: "stale_review"
    });
    await expect(service.validate(commit.id)).rejects.toMatchObject({
      code: "stale_review"
    });
  });
  it("keeps commit and branch contexts valid across working-tree edits", async () => {
    const { root, service } = fixture();
    writeFileSync(path.join(root, "file.txt"), "next\n");
    git(root, "commit", "-am", "next");
    git(root, "branch", "base", "HEAD~1");
    const branch = await service.inspect(root, { kind: "branch", base: "base" });
    const commit = await service.inspect(root, { kind: "commit", commit: "HEAD" });
    writeFileSync(path.join(root, "file.txt"), "uncommitted\n");
    writeFileSync(path.join(root, "untracked"), "new");
    expect((await service.validate(branch.id)).snapshotHash).toBe(branch.snapshotHash);
    expect((await service.validate(commit.id)).snapshotHash).toBe(commit.snapshotHash);
    git(root, "commit", "-qam", "moves HEAD");
    await expect(service.validate(branch.id)).rejects.toMatchObject({
      code: "stale_review"
    });
    expect((await service.validate(commit.id)).reviewTargetId).toBe(
      commit.reviewTargetId
    );
  });
});

type LoadedReviewState = Awaited<ReturnType<typeof loadExplicitReviewState>>;

function markAll(store: DifftrayStorage, loaded: LoadedReviewState) {
  for (const { state } of loaded.files) {
    store.markReviewed({
      projectId: loaded.reviewTarget.projectId,
      reviewTargetId: loaded.reviewTargetId,
      path: state.path,
      reviewedDiffHash: state.diffHash,
      ...reviewMarkLineageFields(loaded.reviewTarget, state.diff)
    });
  }
}

function fileState(loaded: LoadedReviewState, filePath: string) {
  return loaded.files.find(({ state }) => state.path === filePath)?.state;
}

async function registeredProject(
  root: string,
  store: DifftrayStorage,
  service: ReturnType<typeof createReviewContextService>
) {
  const context = await service.inspect(root, { kind: "working-tree" });
  const project = store.getProject(context.projectId);
  if (!project) throw new Error("project was not registered");
  return project;
}

function lines(values: readonly string[]): string {
  return `${values.join("\n")}\n`;
}

function commitFeatureBranch(root: string) {
  writeFileSync(
    path.join(root, "f.txt"),
    lines(["a", "b", "c", "d", "e", "f", "g", "h"])
  );
  writeFileSync(
    path.join(root, "h.txt"),
    lines(["1", "2", "3", "4", "5", "6", "7", "8"])
  );
  writeFileSync(path.join(root, "u.txt"), lines(["one"]));
  git(root, "add", ".");
  git(root, "commit", "-m", "base files");
  git(root, "checkout", "-b", "feat");
  writeFileSync(
    path.join(root, "f.txt"),
    lines(["a", "b", "c", "d", "e", "F", "g", "h"])
  );
  writeFileSync(
    path.join(root, "h.txt"),
    lines(["1", "2", "3", "4", "5", "6", "7", "eight"])
  );
  git(root, "commit", "-am", "feature edits");
}

describe("review progress across history rewrites", () => {
  it("keeps unchanged files reviewed after a rebase and flags changed ones", async () => {
    const { root, store, service } = fixture();
    commitFeatureBranch(root);
    const project = await registeredProject(root, store, service);
    const selector = { kind: "branch", base: "main" } as const;
    const first = await loadExplicitReviewState(store, project, selector, false);
    markAll(store, first);

    git(root, "checkout", "main");
    writeFileSync(path.join(root, "u.txt"), lines(["two"]));
    writeFileSync(
      path.join(root, "h.txt"),
      lines(["top", "1", "2", "3", "4", "5", "6", "7", "8"])
    );
    git(root, "commit", "-am", "upstream edits");
    git(root, "checkout", "feat");
    git(root, "rebase", "main");

    const rebased = await loadExplicitReviewState(store, project, selector, false);
    expect(rebased.reviewTargetId).not.toBe(first.reviewTargetId);
    expect(fileState(rebased, "f.txt")).toMatchObject({
      invalidated: false,
      reviewed: true
    });
    expect(fileState(rebased, "h.txt")).toMatchObject({
      invalidated: true,
      reviewed: false
    });
    expect(rebased.progress.reviewedVisibleFiles).toBe(1);
  });

  it("keeps a working-tree file reviewed after an unrelated commit", async () => {
    const { root, store, service } = fixture();
    writeFileSync(path.join(root, "file.txt"), "changed\n");
    writeFileSync(path.join(root, "other.txt"), "other\n");
    const project = await registeredProject(root, store, service);
    const selector = { kind: "working-tree" } as const;
    markAll(store, await loadExplicitReviewState(store, project, selector, false));

    git(root, "add", "other.txt");
    git(root, "commit", "-m", "other");

    const next = await loadExplicitReviewState(store, project, selector, false);
    expect(fileState(next, "file.txt")).toMatchObject({ reviewed: true });
  });

  it("treats a new edit after a committed review as unreviewed, not changed", async () => {
    const { root, store, service } = fixture();
    writeFileSync(path.join(root, "file.txt"), "reviewed edit\n");
    const project = await registeredProject(root, store, service);
    const selector = { kind: "working-tree" } as const;
    markAll(store, await loadExplicitReviewState(store, project, selector, false));

    git(root, "commit", "-qam", "commit the reviewed edit");
    const clean = await loadExplicitReviewState(store, project, selector, false);
    expect(fileState(clean, "file.txt")).toBeUndefined();

    git(root, "commit", "-q", "--allow-empty", "-m", "later work");
    writeFileSync(path.join(root, "file.txt"), "a new, unreviewed edit\n");

    const edited = await loadExplicitReviewState(store, project, selector, false);
    expect(fileState(edited, "file.txt")).toMatchObject({
      invalidated: false,
      reviewed: false
    });
  });

  it("does not carry review to another branch", async () => {
    const { root, store, service } = fixture();
    commitFeatureBranch(root);
    const project = await registeredProject(root, store, service);
    const selector = { kind: "branch", base: "main" } as const;
    markAll(store, await loadExplicitReviewState(store, project, selector, false));

    git(root, "checkout", "-b", "feat2", "feat");

    const other = await loadExplicitReviewState(store, project, selector, false);
    for (const filePath of ["f.txt", "h.txt"]) {
      expect(fileState(other, filePath)).toMatchObject({
        invalidated: false,
        reviewed: false
      });
    }
  });
});

describe("loadTargetSummaries", () => {
  it("returns the target and file summaries with counts without touching storage", async () => {
    const { root } = fixture();
    writeFileSync(path.join(root, "file.txt"), "changed\nsecond\n");
    writeFileSync(path.join(root, "new.txt"), "one\ntwo\nthree\n");

    const workingTree = await loadTargetSummaries(root, { kind: "working-tree" });
    expect(workingTree.reviewTarget).toMatchObject({
      kind: "working_tree",
      projectId: root,
      headRefName: "main"
    });
    expect(
      workingTree.files.map(({ newPath, additions, deletions }) => ({
        newPath,
        additions,
        deletions
      }))
    ).toEqual([
      { newPath: "file.txt", additions: 2, deletions: 1 },
      { newPath: "new.txt", additions: 3, deletions: 0 }
    ]);

    git(root, "add", ".");
    git(root, "commit", "-m", "second");
    const commit = await loadTargetSummaries(root, { kind: "commit", commit: "HEAD" });
    expect(commit.reviewTarget.kind).toBe("commit");
    expect(commit.files.map((file) => file.newPath)).toEqual(["file.txt", "new.txt"]);
    const branch = await loadTargetSummaries(root, { kind: "branch", base: "HEAD~1" });
    expect(branch.reviewTarget.kind).toBe("branch");
    expect(branch.files).toHaveLength(2);
  });
});

describe("selected contexts after a rewrite", () => {
  /** A commit on b1, selected and inspected once, then amended. */
  async function amendedSelection(
    options: Parameters<typeof createReviewContextService>[1] = {}
  ) {
    const { root, store } = fixture();
    const service = createReviewContextService(store, options);
    git(root, "checkout", "--quiet", "-b", "b1");
    writeFileSync(path.join(root, "feature.txt"), "feature\n");
    git(root, "add", ".");
    git(root, "commit", "-m", "feature");
    const oldSha = git(root, "rev-parse", "HEAD");
    const registered = await service.inspect(root, { kind: "working-tree" });
    store.updateProjectDefaultDiffTarget(registered.projectId, {
      mode: "commit",
      ref: oldSha
    });
    const first = await service.inspect(root, { kind: "selected" });
    expect(first.selector).toEqual({ kind: "commit", commit: oldSha });
    writeFileSync(path.join(root, "feature.txt"), "feature amended\n");
    git(root, "add", ".");
    git(root, "commit", "--quiet", "--amend", "--no-edit");
    const newSha = git(root, "rev-parse", "HEAD");
    return { root, store, service, oldSha, newSha, projectId: registered.projectId };
  }

  it("resolves the selected context to the rewrite of the selected commit", async () => {
    const { root, service, newSha, store, projectId } = await amendedSelection();

    const second = await service.inspect(root, { kind: "selected" });

    expect(second.selector).toEqual({ kind: "commit", commit: newSha });
    expect(store.getProject(projectId)?.defaultCommitRef).toBe(newSha);
  });

  it("keeps the selected commit while a follow is held", async () => {
    const { root, service, oldSha } = await amendedSelection({
      isFollowHeld: () => true
    });

    const second = await service.inspect(root, { kind: "selected" });

    expect(second.selector).toEqual({ kind: "commit", commit: oldSha });
  });

  it("reports a follow through onFollowed", async () => {
    const followed: string[] = [];
    const { root, service, projectId } = await amendedSelection({
      onFollowed: (id) => followed.push(id)
    });

    await service.inspect(root, { kind: "selected" });

    expect(followed).toEqual([projectId]);
  });

  it("never follows an explicit commit selector", async () => {
    const { root, service, oldSha, store, projectId } = await amendedSelection();

    const context = await service.inspect(root, { kind: "commit", commit: oldSha });

    expect(context.selector).toEqual({ kind: "commit", commit: oldSha });
    expect(store.getProject(projectId)?.defaultCommitRef).toBe(oldSha);
  });
});

describe("reviewed baselines", () => {
  const selector = { kind: "working-tree" } as const;

  async function markedEdit(
    options: { readonly baseline: boolean } = { baseline: true }
  ) {
    const { root, store, service } = fixture();
    const project = await registeredProject(root, store, service);
    writeFileSync(path.join(root, "file.txt"), "edit 1\n");
    const loaded = await loadExplicitReviewState(store, project, selector, false);
    const state = fileState(loaded, "file.txt");
    if (!state) throw new Error("file.txt missing");
    expect(
      store.verifyAndMarkReviewed({
        ...reviewMarkLineageFields(loaded.reviewTarget, state.diff),
        ...(options.baseline ? { baseline: { oldBlobId: null, text: "edit 1\n" } } : {}),
        currentDiffHash: state.diffHash,
        displayedDiffHash: state.diffHash,
        path: "file.txt",
        projectId: project.id,
        reviewTargetId: loaded.reviewTargetId
      })
    ).toEqual({ marked: true });
    return { loaded, project, root, store };
  }

  function entry(loaded: LoadedReviewState, filePath: string) {
    return loaded.files.find(({ state }) => state.path === filePath);
  }

  it("offers the since-review view for an edited file with a saved text", async () => {
    const { project, root, store } = await markedEdit();
    writeFileSync(path.join(root, "file.txt"), "edit 2\n");

    const next = await loadExplicitReviewState(store, project, selector, false);

    expect(entry(next, "file.txt")?.state.invalidated).toBe(true);
    expect(entry(next, "file.txt")?.sinceReviewAvailable).toBe(true);
  });

  it("does not offer it while the file stays reviewed", async () => {
    const { project, store } = await markedEdit();

    const next = await loadExplicitReviewState(store, project, selector, false);

    expect(entry(next, "file.txt")).not.toHaveProperty("sinceReviewAvailable");
  });

  it("does not offer it when the mark has no saved text", async () => {
    const { project, root, store } = await markedEdit({ baseline: false });
    writeFileSync(path.join(root, "file.txt"), "edit 2\n");

    const next = await loadExplicitReviewState(store, project, selector, false);

    expect(entry(next, "file.txt")).not.toHaveProperty("sinceReviewAvailable");
  });

  it("deletes the saved text when the file leaves the diff", async () => {
    const { loaded, project, root, store } = await markedEdit();
    await new Promise((resolve) => setTimeout(resolve, 5));
    writeFileSync(path.join(root, "file.txt"), "initial\n");

    await loadExplicitReviewState(store, project, selector, false);

    expect(
      store.findReviewBaseline({
        path: "file.txt",
        reviewTargetId: loaded.reviewTargetId
      })
    ).toBeNull();
  });

  it("keeps offering it on a new working-tree target of the same lineage", async () => {
    const { project, root, store } = await markedEdit();
    git(root, "commit", "-am", "edit 1");
    writeFileSync(path.join(root, "file.txt"), "edit 2\n");

    const next = await loadExplicitReviewState(store, project, selector, false);

    expect(entry(next, "file.txt")?.sinceReviewAvailable).toBe(true);
  });

  it("carries a commit review's text through an amend", async () => {
    const { root, store } = fixture();
    const service = createReviewContextService(store);
    git(root, "checkout", "--quiet", "-b", "b1");
    writeFileSync(path.join(root, "feature.txt"), "feature\n");
    git(root, "add", ".");
    git(root, "commit", "-m", "feature");
    const oldSha = git(root, "rev-parse", "HEAD");
    const project = await registeredProject(root, store, service);
    const before = await loadExplicitReviewState(
      store,
      project,
      { kind: "commit", commit: oldSha },
      false
    );
    const state = fileState(before, "feature.txt");
    if (!state) throw new Error("feature.txt missing");
    store.verifyAndMarkReviewed({
      ...reviewMarkLineageFields(before.reviewTarget, state.diff),
      baseline: { oldBlobId: null, text: "feature\n" },
      currentDiffHash: state.diffHash,
      displayedDiffHash: state.diffHash,
      path: "feature.txt",
      projectId: project.id,
      reviewTargetId: before.reviewTargetId
    });
    writeFileSync(path.join(root, "feature.txt"), "feature amended\n");
    git(root, "add", ".");
    git(root, "commit", "--quiet", "--amend", "--no-edit");
    const newSha = git(root, "rev-parse", "HEAD");

    const after = await loadExplicitReviewState(
      store,
      project,
      { kind: "commit", commit: newSha },
      false
    );

    expect(entry(after, "feature.txt")?.state.invalidated).toBe(true);
    expect(entry(after, "feature.txt")?.sinceReviewAvailable).toBe(true);
    expect(
      store.findReviewBaseline({
        path: "feature.txt",
        reviewTargetId: after.reviewTargetId
      })
    ).toMatchObject({ text: "feature\n" });
  });
});
