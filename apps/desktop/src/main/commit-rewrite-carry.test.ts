import { execFileSync } from "node:child_process";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
  EXCERPT_MAX_LINES,
  buildLineExcerpt,
  buildPatchExcerpt,
  createReviewNoteScopeId,
  createReviewTargetId,
  type CommitReviewTarget
} from "@difftray/core";
import { listBranchTips, pairRewrittenCommit } from "@difftray/git";
import {
  openStorage,
  type DifftrayStorage,
  type StoredProjectRecord
} from "@difftray/storage";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  CANDIDATE_MAX_AGE_DAYS,
  carryRewrittenCommitReview,
  followedCommitFor,
  followNoticeFor,
  followRewrittenSelection,
  pairedCandidates
} from "./commit-rewrite-carry.js";
import {
  createReviewContextService,
  loadExplicitFileDiff,
  loadExplicitReviewState,
  loadExplicitReviewTarget
} from "./review-context-service.js";
import { reviewTargetRecord } from "./view-models.js";

const roots: string[] = [];
const stores: DifftrayStorage[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  for (const store of stores.splice(0)) store.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function lines(prefix: string, count: number): string {
  return Array.from({ length: count }, (_, index) => `${prefix} ${index + 1}\n`).join("");
}

/** A repository with one commit on main, a profile database and a registered project. */
async function repoFixture() {
  const repo = realpathSync(mkdtempSync(path.join(tmpdir(), "difftray-carry-")));
  const dataDir = realpathSync(mkdtempSync(path.join(tmpdir(), "difftray-carry-db-")));
  roots.push(repo, dataDir);
  const git = (...args: string[]): string =>
    execFileSync("git", args, {
      cwd: repo,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Difftray Test",
        GIT_AUTHOR_EMAIL: "difftray@example.test",
        GIT_COMMITTER_NAME: "Difftray Test",
        GIT_COMMITTER_EMAIL: "difftray@example.test"
      },
      stdio: ["ignore", "pipe", "pipe"]
    }).trimEnd();
  const write = (files: Record<string, string>) => {
    for (const [name, text] of Object.entries(files))
      writeFileSync(path.join(repo, name), text);
  };
  const commit = (message: string, files: Record<string, string> = {}): string => {
    write(files);
    git("add", "--all");
    git("commit", "--quiet", "--allow-empty", "-m", message);
    return git("rev-parse", "HEAD");
  };
  const amend = (files: Record<string, string>): string => {
    write(files);
    git("add", "--all");
    git("commit", "--quiet", "--amend", "--no-edit");
    return git("rev-parse", "HEAD");
  };
  git("init", "--quiet", "--initial-branch=main");
  commit("base", { "base.txt": "base\n" });

  const filename = path.join(dataDir, "difftray.sqlite");
  const store = openStorage(filename);
  stores.push(store);
  const context = await createReviewContextService(store).inspect(repo, {
    kind: "working-tree"
  });
  const project = store.getProject(context.projectId) as StoredProjectRecord;
  const sql = (statement: string, ...params: (string | number)[]) => {
    const db = new DatabaseSync(filename);
    try {
      return db.prepare(statement).all(...params);
    } finally {
      db.close();
    }
  };
  const load = (commitSha: string) =>
    loadExplicitReviewState(store, project, { kind: "commit", commit: commitSha }, false);
  const target = async (commitSha: string) => {
    const reviewTarget = (await loadExplicitReviewTarget(repo, {
      kind: "commit",
      commit: commitSha
    })) as CommitReviewTarget;
    return { reviewTarget, id: createReviewTargetId(reviewTarget) };
  };
  const candidates = async (commitSha: string) => {
    const { reviewTarget, id } = await target(commitSha);
    return (await pairedCandidates(store, project, reviewTarget, id)).map(
      (candidate) => candidate.id
    );
  };
  return { repo, git, commit, amend, store, project, sql, load, target, candidates };
}

/** main with one commit, b1 with c1, b2 on top of b1 with c2 and c3 (T1.1). */
async function stackFixture() {
  const fixture = await repoFixture();
  fixture.git("checkout", "--quiet", "-b", "b1");
  const c1 = fixture.commit("c1", { "one.txt": lines("one", 20) });
  fixture.git("checkout", "--quiet", "-b", "b2");
  const c2 = fixture.commit("c2", { "two.txt": lines("two", 20) });
  const c3 = fixture.commit("c3", { "three.txt": lines("three", 20) });
  return { ...fixture, c1, c2, c3 };
}

type Loaded = Awaited<ReturnType<typeof loadExplicitReviewState>>;

function stateOf(loaded: Loaded, filePath: string) {
  const file = loaded.files.find((entry) => entry.state.path === filePath);
  if (!file) throw new Error(`No state for ${filePath}`);
  return file.state;
}

function markAll(
  store: DifftrayStorage,
  project: StoredProjectRecord,
  loaded: Loaded,
  paths: readonly string[]
) {
  for (const filePath of paths)
    store.markReviewed({
      path: filePath,
      projectId: project.id,
      reviewedDiffHash: stateOf(loaded, filePath).diffHash,
      reviewTargetId: loaded.reviewTargetId
    });
}

function lineComment(
  store: DifftrayStorage,
  project: StoredProjectRecord,
  loaded: Loaded,
  filePath: string,
  text: string,
  line: number
) {
  return store.createReviewComment({
    body: `comment on ${String(line)}`,
    diffHash: stateOf(loaded, filePath).diffHash,
    excerptJson: JSON.stringify(
      buildLineExcerpt({
        side: "additions",
        lineStart: line,
        lineEnd: line,
        text,
        maxLines: EXCERPT_MAX_LINES
      })
    ),
    lineEnd: line,
    lineStart: line,
    path: filePath,
    projectId: project.id,
    reviewTargetId: loaded.reviewTargetId,
    side: "additions"
  });
}

function noteScopeOf(loaded: Loaded) {
  return createReviewNoteScopeId(loaded.reviewTarget);
}

/** A git on PATH that logs every call, so a test can count Git processes. */
function gitCallLog() {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "difftray-git-spy-")));
  roots.push(dir);
  const realGit = execFileSync("sh", ["-c", "command -v git"], {
    encoding: "utf8"
  }).trim();
  const log = path.join(dir, "calls.log");
  writeFileSync(log, "");
  const wrapper = path.join(dir, "git");
  writeFileSync(
    wrapper,
    `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\nexec '${realGit}' "$@"\n`
  );
  chmodSync(wrapper, 0o755);
  const originalPath = process.env.PATH;
  process.env.PATH = `${dir}${path.delimiter}${originalPath ?? ""}`;
  return {
    calls: () => readFileSync(log, "utf8").split("\n").filter(Boolean),
    reset: () => writeFileSync(log, ""),
    restore: () => {
      process.env.PATH = originalPath;
    }
  };
}

describe("carryRewrittenCommitReview: anchor", () => {
  it("records the anchor branch once and follows its tip forward", async () => {
    const fixture = await stackFixture();
    const first = await fixture.load(fixture.c2);

    expect(fixture.store.getReviewTarget(first.reviewTargetId)).toMatchObject({
      anchorBranch: "b2",
      anchorTipSha: fixture.c3
    });

    const c4 = fixture.commit("c4", { "four.txt": lines("four", 5) });
    await fixture.load(fixture.c2);

    expect(fixture.store.getReviewTarget(first.reviewTargetId)).toMatchObject({
      anchorBranch: "b2",
      anchorTipSha: c4
    });
  });

  it("gives a commit on no branch no anchor", async () => {
    const fixture = await stackFixture();
    fixture.git("checkout", "--quiet", "--detach", "b2");
    const loose = fixture.commit("loose", { "loose.txt": "loose\n" });
    const loaded = await fixture.load(loose);

    const row = fixture.store.getReviewTarget(loaded.reviewTargetId);
    expect(row?.anchorBranch).toBeUndefined();
    expect(row?.anchorTipSha).toBeUndefined();
  });

  it("lists the branch tips once per load, and not at all when they are passed in", async () => {
    const fixture = await stackFixture();
    const spy = vi.fn(listBranchTips);
    const loaded = await loadExplicitReviewState(
      fixture.store,
      fixture.project,
      { kind: "commit", commit: fixture.c2 },
      false,
      undefined,
      { git: { listBranchTips: spy } }
    );
    expect(spy).toHaveBeenCalledTimes(1);

    const direct = vi.fn(listBranchTips);
    const diffs = loaded.files.map((file) => file.state.diff);
    const reviewTarget = loaded.reviewTarget as CommitReviewTarget;
    await carryRewrittenCommitReview(
      fixture.store,
      fixture.project,
      reviewTarget,
      loaded.reviewTargetId,
      diffs,
      { git: { listBranchTips: direct } }
    );
    expect(direct).toHaveBeenCalledTimes(1);

    const passed = vi.fn(listBranchTips);
    await carryRewrittenCommitReview(
      fixture.store,
      fixture.project,
      reviewTarget,
      loaded.reviewTargetId,
      diffs,
      { branchTips: await listBranchTips(fixture.repo), git: { listBranchTips: passed } }
    );
    expect(passed).not.toHaveBeenCalled();
  });

  it("still returns the load when listing branch tips throws", async () => {
    const fixture = await stackFixture();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const loaded = await loadExplicitReviewState(
      fixture.store,
      fixture.project,
      { kind: "commit", commit: fixture.c2 },
      false,
      undefined,
      {
        git: {
          listBranchTips: () => Promise.reject(new Error("git failed"))
        }
      }
    );

    expect(loaded.files.map((file) => file.state.path)).toEqual(["two.txt"]);
    expect(warn).toHaveBeenCalled();
  });
});

describe("pairedCandidates", () => {
  it("pairs an amended commit with its old review", async () => {
    const fixture = await stackFixture();
    const old = await fixture.load(fixture.c1);
    fixture.git("checkout", "--quiet", "b1");
    const newC1 = fixture.amend({ "one.txt": lines("one", 20) + "one extra\n" });

    await expect(fixture.candidates(newC1)).resolves.toEqual([old.reviewTargetId]);
  });

  it("pairs each fixed-up commit with its own old review only", async () => {
    const fixture = await stackFixture();
    const oldC2 = await fixture.load(fixture.c2);
    const oldC3 = await fixture.load(fixture.c3);
    fixture.commit("fixup! c2", { "two.txt": lines("two", 20) + "two fix\n" });
    fixture.git(
      "-c",
      "sequence.editor=true",
      "rebase",
      "--quiet",
      "-i",
      "--autosquash",
      "b1"
    );
    const newC3 = fixture.git("rev-parse", "b2");
    const newC2 = fixture.git("rev-parse", "b2~1");

    await expect(fixture.candidates(newC3)).resolves.toEqual([oldC3.reviewTargetId]);
    await expect(fixture.candidates(newC2)).resolves.toEqual([oldC2.reviewTargetId]);
  });

  it("returns nothing for a new commit on top of a reviewed tip", async () => {
    const fixture = await stackFixture();
    const old = await fixture.load(fixture.c3);
    const c4 = fixture.commit("c4", { "four.txt": lines("four", 5) });

    await expect(fixture.candidates(c4)).resolves.toEqual([]);
    expect(fixture.store.getReviewTarget(old.reviewTargetId)?.anchorTipSha).toBe(c4);
  });

  it("returns nothing after a reset and a commit with another subject", async () => {
    const fixture = await stackFixture();
    await fixture.load(fixture.c3);
    fixture.git("reset", "--quiet", "--hard", "HEAD~1");
    const other = fixture.commit("other", { "other.txt": "other\n" });

    await expect(fixture.candidates(other)).resolves.toEqual([]);
  });

  it("pairs a rewrite anchored to a branch created at it", async () => {
    const fixture = await repoFixture();
    fixture.git("checkout", "--quiet", "-b", "b1");
    const a = fixture.commit("A", { "a.txt": lines("a", 20) });
    const oldA = await fixture.load(a);
    const b = fixture.amend({ "a.txt": lines("a", 20) + "a extra\n" });
    fixture.git("branch", "b2", b);
    fixture.commit("C", { "c.txt": lines("c", 5) });

    await expect(fixture.candidates(b)).resolves.toEqual([oldA.reviewTargetId]);

    const loaded = await fixture.load(b);
    expect(fixture.store.getReviewTarget(loaded.reviewTargetId)?.anchorBranch).toBe("b2");
    expect(fixture.store.getReviewTarget(oldA.reviewTargetId)?.rewrittenToSha).toBe(b);
  });

  it("pairs a replaced tip through the subject fallback, twice through the memo", async () => {
    const fixture = await stackFixture();
    const oldC3 = await fixture.load(fixture.c3);
    fixture.git("reset", "--quiet", "--hard", "b1");
    fixture.commit("new base", { "new-base.txt": "new base\n" });
    fixture.git("cherry-pick", "--quiet", fixture.c2);
    const replaced = fixture.commit("c3", { "elsewhere.txt": lines("elsewhere", 20) });

    await expect(fixture.candidates(replaced)).resolves.toEqual([oldC3.reviewTargetId]);
    await expect(fixture.candidates(replaced)).resolves.toEqual([oldC3.reviewTargetId]);
  });

  it("never offers a review last used before the candidate age limit", async () => {
    const fixture = await stackFixture();
    const old = await fixture.load(fixture.c1);
    const longAgo = new Date(
      Date.now() - (CANDIDATE_MAX_AGE_DAYS + 1) * 24 * 60 * 60 * 1000
    ).toISOString();
    fixture.sql(
      "update review_targets set last_used_at = ? where id = ?",
      longAgo,
      old.reviewTargetId
    );
    fixture.git("checkout", "--quiet", "b1");
    const newC1 = fixture.amend({ "one.txt": lines("one", 20) + "one extra\n" });

    await expect(fixture.candidates(newC1)).resolves.toEqual([]);
  });

  it("runs no pairing Git call again for an unpaired tip on a second load", async () => {
    const fixture = await stackFixture();
    await fixture.load(fixture.c3);
    fixture.git("reset", "--quiet", "--hard", "HEAD~1");
    const other = fixture.commit("other", { "other.txt": "other\n" });
    const pairingCalls = (calls: readonly string[]) =>
      calls.filter(
        (call) =>
          call.includes("range-diff") ||
          call.includes("rev-list --parents -n 1") ||
          call.includes("show -s --format=%s")
      );
    const spy = gitCallLog();
    try {
      await fixture.load(other);
      expect(pairingCalls(spy.calls()).length).toBeGreaterThan(0);

      spy.reset();
      await fixture.load(other);
      expect(pairingCalls(spy.calls())).toEqual([]);
    } finally {
      spy.restore();
    }
  });

  it("keeps no pairing result while the repository is shallow", async () => {
    const fixture = await stackFixture();
    await fixture.load(fixture.c3);
    fixture.git("reset", "--quiet", "--hard", "HEAD~1");
    const other = fixture.commit("other", { "other.txt": "other\n" });
    const shallow = vi.fn(() => Promise.resolve(true));
    const load = () =>
      loadExplicitReviewState(
        fixture.store,
        fixture.project,
        { kind: "commit", commit: other },
        false,
        undefined,
        { git: { listBranchTips, isShallowRepository: shallow } }
      );
    const spy = gitCallLog();
    try {
      await load();
      spy.reset();
      await load();
      expect(spy.calls().filter((call) => call.includes("range-diff")).length).toBe(1);
      expect(shallow).toHaveBeenCalledTimes(2);
    } finally {
      spy.restore();
    }
  });

  it("still pairs the rewrite after an unrelated commit was loaded first", async () => {
    const fixture = await repoFixture();
    fixture.git("checkout", "--quiet", "-b", "other");
    const unrelated = fixture.commit("X", { "x.txt": lines("x", 5) });
    fixture.git("checkout", "--quiet", "main");
    fixture.git("checkout", "--quiet", "-b", "b1");
    const a = fixture.commit("A", { "a.txt": lines("a", 20) });
    const oldA = await fixture.load(a);
    const b = fixture.amend({ "a.txt": lines("a", 20) + "a extra\n" });

    await fixture.load(unrelated);
    expect(
      fixture.store.getReviewTarget(oldA.reviewTargetId)?.rewrittenToSha
    ).toBeUndefined();
    await fixture.load(b);

    expect(fixture.store.getReviewTarget(oldA.reviewTargetId)?.rewrittenToSha).toBe(b);
  });

  it("keeps the newer tip a concurrent load stored while it read the branch tips", async () => {
    const fixture = await stackFixture();
    const current = await fixture.load(fixture.c2);
    const candidate = await fixture.load(fixture.c3);
    let c5 = "";
    const slowTips = async (repoPath: string) => {
      fixture.commit("c4", { "four.txt": lines("four", 5) });
      const snapshot = await listBranchTips(repoPath);
      c5 = fixture.commit("c5", { "five.txt": lines("five", 5) });
      await fixture.load(fixture.c2);
      return snapshot;
    };

    await loadExplicitReviewState(
      fixture.store,
      fixture.project,
      { kind: "commit", commit: fixture.c2 },
      false,
      undefined,
      { git: { listBranchTips: slowTips } }
    );

    expect(fixture.store.getReviewTarget(current.reviewTargetId)?.anchorTipSha).toBe(c5);
    expect(fixture.store.getReviewTarget(candidate.reviewTargetId)?.anchorTipSha).toBe(
      c5
    );
  });

  it("does not link a review whose anchor tip moved while the load read the tips", async () => {
    const fixture = await repoFixture();
    fixture.git("checkout", "--quiet", "--detach", "main");
    const replacement = fixture.commit("A", { "x.txt": lines("x", 20) });
    fixture.git("checkout", "--quiet", "-b", "b1", "main");
    const a = fixture.commit("A", { "a.txt": lines("a", 20) });
    const oldA = await fixture.load(a);
    fixture.store.saveReviewNote({
      body: "A note",
      projectId: fixture.project.id,
      scopeId: noteScopeOf(oldA)
    });
    let descendant = "";
    const slowTips = async (repoPath: string) => {
      descendant = fixture.commit("B", { "b.txt": lines("b", 5) });
      await fixture.load(descendant);
      fixture.git("reset", "--quiet", "--hard", replacement);
      return listBranchTips(repoPath);
    };

    await loadExplicitReviewState(
      fixture.store,
      fixture.project,
      { kind: "commit", commit: replacement },
      false,
      undefined,
      { git: { listBranchTips: slowTips } }
    );

    const row = fixture.store.getReviewTarget(oldA.reviewTargetId);
    expect(row?.anchorTipSha).toBe(descendant);
    expect(row?.rewrittenToSha).toBeUndefined();
    expect(fixture.store.getReviewNote(noteScopeOf(oldA))?.body).toBe("A note");
  });

  it("runs no merge-base again for 30 orphaned candidates that never pair", async () => {
    const fixture = await stackFixture();
    fixture.git("checkout", "--quiet", "--detach", "main");
    for (let index = 0; index < 30; index += 1) {
      const sha = fixture.commit(`loose ${String(index)}`, {
        [`loose${String(index)}.txt`]: `${String(index)}\n`
      });
      const { reviewTarget, id } = await fixture.target(sha);
      fixture.store.upsertReviewTarget(reviewTargetRecord(id, reviewTarget));
      fixture.store.setReviewTargetAnchor(id, { branch: "b2", tipSha: fixture.c2 });
    }
    fixture.git("checkout", "--quiet", "b2");
    const spy = gitCallLog();
    try {
      await fixture.load(fixture.c3);
      const firstLoad = spy.calls().filter((call) => call.includes("merge-base"));
      expect(firstLoad.length).toBeGreaterThanOrEqual(30);

      spy.reset();
      await fixture.load(fixture.c3);
      expect(spy.calls().filter((call) => call.includes("merge-base"))).toEqual([]);
    } finally {
      spy.restore();
    }
  }, 30_000);
});

describe("carryRewrittenCommitReview: moves", () => {
  it("moves marks, comments, the file comment and the note after an amend", async () => {
    const fixture = await repoFixture();
    fixture.git("checkout", "--quiet", "-b", "b1");
    const f1 = lines("one", 40);
    const f2 = lines("two", 20);
    const c1 = fixture.commit("c1", { "f1.txt": f1, "f2.txt": f2 });
    const old = await fixture.load(c1);
    const { store, project } = fixture;
    markAll(store, project, old, ["f1.txt", "f2.txt"]);
    const far = lineComment(store, project, old, "f1.txt", f1, 30);
    const edited = lineComment(store, project, old, "f1.txt", f1, 5);
    const f2Diff = await loadExplicitFileDiff(fixture.repo, old.reviewTarget, "f2.txt");
    const fileComment = store.createReviewFileComment({
      body: "file comment",
      diffHash: stateOf(old, "f2.txt").diffHash,
      excerptJson: JSON.stringify(
        buildPatchExcerpt(f2Diff?.content.kind === "text" ? f2Diff.content.patch : "")
      ),
      path: "f2.txt",
      projectId: project.id,
      reviewTargetId: old.reviewTargetId
    });
    store.saveReviewNote({
      body: "review note",
      projectId: project.id,
      scopeId: noteScopeOf(old)
    });

    const amendedLines = f1.split("\n");
    amendedLines.splice(4, 1, "one 5 changed", "inserted a", "inserted b");
    const newC1 = fixture.amend({ "f1.txt": amendedLines.join("\n") });
    const loaded = await fixture.load(newC1);

    expect(stateOf(loaded, "f2.txt").reviewed).toBe(true);
    expect(stateOf(loaded, "f1.txt")).toMatchObject({
      reviewed: false,
      invalidated: true
    });
    expect(
      store
        .listReviewComments(loaded.reviewTargetId)
        .map((comment) => comment.id)
        .sort()
    ).toEqual([far.id, edited.id].sort());
    expect(store.listReviewFileComments(loaded.reviewTargetId)).toMatchObject([
      { id: fileComment.id, outdatedAt: null }
    ]);
    expect(store.getReviewNote(noteScopeOf(loaded))?.body).toBe("review note");
    expect(store.getReviewNote(noteScopeOf(old))).toBeNull();
    const moved = fixture.sql("select kind, item_id from review_feedback_moves") as {
      kind: string;
      item_id: string;
    }[];
    expect(moved.filter((row) => row.kind === "mark")).toHaveLength(2);
    for (const id of [far.id, edited.id])
      expect(moved.some((row) => row.kind === "comment" && row.item_id === id)).toBe(
        true
      );
    expect(
      moved.some((row) => row.kind === "file_comment" && row.item_id === fileComment.id)
    ).toBe(true);
    expect(moved.filter((row) => row.kind === "note")).toHaveLength(1);
    expect(store.getReviewTarget(old.reviewTargetId)?.rewrittenToSha).toBe(newC1);
  });

  it("keeps a file reviewed when a lower branch changed another region of it", async () => {
    const fixture = await repoFixture();
    const text = lines("line", 60).split("\n");
    fixture.commit("shared", { "f.txt": text.join("\n") });
    fixture.git("checkout", "--quiet", "-b", "b1");
    const lowerEdit = [...text];
    lowerEdit[2] = "line 3 lower";
    const c1 = fixture.commit("c1", { "f.txt": lowerEdit.join("\n") });
    fixture.git("checkout", "--quiet", "-b", "b2");
    const upperEdit = [...lowerEdit];
    upperEdit[49] = "line 50 upper";
    const c2 = fixture.commit("c2", { "f.txt": upperEdit.join("\n") });
    const old = await fixture.load(c2);
    markAll(fixture.store, fixture.project, old, ["f.txt"]);

    fixture.git("checkout", "--quiet", "b1");
    const amendedLower = [...text];
    amendedLower[2] = "line 3 lower, amended";
    fixture.amend({ "f.txt": amendedLower.join("\n") });
    fixture.git("rebase", "--quiet", "--onto", "b1", c1, "b2");
    const newC2 = fixture.git("rev-parse", "b2");
    const loaded = await fixture.load(newC2);

    expect(stateOf(loaded, "f.txt")).toMatchObject({
      reviewed: true,
      invalidated: false
    });
  });

  it("moves late feedback written to the previous review on the next load", async () => {
    const fixture = await repoFixture();
    fixture.git("checkout", "--quiet", "-b", "b1");
    const files = {
      "f1.txt": lines("one", 10),
      "f2.txt": lines("two", 10),
      "f3.txt": lines("three", 10)
    };
    const a = fixture.commit("A", files);
    const oldA = await fixture.load(a);
    const { store, project } = fixture;
    markAll(store, project, oldA, ["f1.txt"]);
    const b = fixture.amend({ "f3.txt": lines("three", 10) + "three extra\n" });
    await fixture.load(b);

    markAll(store, project, oldA, ["f1.txt", "f2.txt"]);
    const late = lineComment(store, project, oldA, "f2.txt", files["f2.txt"], 4);
    store.saveReviewNote({
      body: "late note",
      projectId: project.id,
      scopeId: noteScopeOf(oldA)
    });
    const loaded = await fixture.load(b);

    expect(stateOf(loaded, "f1.txt").reviewed).toBe(true);
    expect(stateOf(loaded, "f2.txt").reviewed).toBe(true);
    expect(store.listReviewMarks(oldA.reviewTargetId)).toEqual([]);
    expect(store.listReviewComments(loaded.reviewTargetId).map((c) => c.id)).toEqual([
      late.id
    ]);
    expect(store.getReviewNote(noteScopeOf(loaded))?.body).toBe("late note");
  });

  it("moves a late note alone to the rewrite", async () => {
    const fixture = await repoFixture();
    fixture.git("checkout", "--quiet", "-b", "b1");
    const a = fixture.commit("A", { "f1.txt": lines("one", 10) });
    const oldA = await fixture.load(a);
    const b = fixture.amend({ "f1.txt": lines("one", 10) + "one extra\n" });
    await fixture.load(b);

    fixture.store.saveReviewNote({
      body: "late note",
      projectId: fixture.project.id,
      scopeId: noteScopeOf(oldA)
    });
    const loaded = await fixture.load(b);

    expect(fixture.store.getReviewNote(noteScopeOf(loaded))?.body).toBe("late note");
    expect(fixture.store.getReviewNote(noteScopeOf(oldA))).toBeNull();
  });

  it("moves a late note without reading the old commit", async () => {
    const fixture = await repoFixture();
    fixture.git("checkout", "--quiet", "-b", "b1");
    const a = fixture.commit("A", { "f1.txt": lines("one", 10) });
    const oldA = await fixture.load(a);
    const b = fixture.amend({ "f1.txt": lines("one", 10) + "one extra\n" });
    await fixture.load(b);
    fixture.store.saveReviewNote({
      body: "late note",
      projectId: fixture.project.id,
      scopeId: noteScopeOf(oldA)
    });

    const spy = gitCallLog();
    let loaded;
    try {
      loaded = await fixture.load(b);
      expect(spy.calls().filter((call) => call.includes(a))).toEqual([]);
    } finally {
      spy.restore();
    }
    expect(fixture.store.getReviewNote(noteScopeOf(loaded))?.body).toBe("late note");
  });

  it("leaves a note-only source alone while the rewrite holds a note", async () => {
    const fixture = await repoFixture();
    fixture.git("checkout", "--quiet", "-b", "b1");
    const a = fixture.commit("A", { "f1.txt": lines("one", 10) });
    const oldA = await fixture.load(a);
    const b = fixture.amend({ "f1.txt": lines("one", 10) + "one extra\n" });
    const loadedB = await fixture.load(b);
    const { store, project } = fixture;
    store.saveReviewNote({
      body: "B note",
      projectId: project.id,
      scopeId: noteScopeOf(loadedB)
    });
    store.saveReviewNote({
      body: "A note",
      projectId: project.id,
      scopeId: noteScopeOf(oldA)
    });
    const before = fixture.sql("select count(*) as count from review_feedback_moves");

    const spy = gitCallLog();
    try {
      await fixture.load(b);
      expect(spy.calls().filter((call) => call.includes(a))).toEqual([]);
    } finally {
      spy.restore();
    }
    expect(fixture.sql("select count(*) as count from review_feedback_moves")).toEqual(
      before
    );
    expect(store.getReviewNote(noteScopeOf(oldA))?.body).toBe("A note");
    expect(store.getReviewNote(noteScopeOf(loadedB))?.body).toBe("B note");
  });

  it("leaves late feedback two rewrites back on its review", async () => {
    const fixture = await repoFixture();
    fixture.git("checkout", "--quiet", "-b", "b1");
    const text = lines("one", 10);
    const a = fixture.commit("A", { "f1.txt": text });
    const oldA = await fixture.load(a);
    const b = fixture.amend({ "f1.txt": text + "one extra\n" });
    const loadedB = await fixture.load(b);
    const c = fixture.amend({ "f1.txt": text + "one extra\none more\n" });
    await fixture.load(c);
    expect(fixture.store.getReviewTarget(oldA.reviewTargetId)?.rewrittenToSha).toBe(b);
    expect(fixture.store.getReviewTarget(loadedB.reviewTargetId)?.rewrittenToSha).toBe(c);

    const late = lineComment(fixture.store, fixture.project, oldA, "f1.txt", text, 3);
    const loaded = await fixture.load(c);

    expect(
      fixture.store.listReviewComments(oldA.reviewTargetId).map((x) => x.id)
    ).toEqual([late.id]);
    expect(fixture.store.listReviewComments(loaded.reviewTargetId)).toEqual([]);
  });

  it("keeps a superseded review's own link when late feedback reaches it", async () => {
    const fixture = await repoFixture();
    fixture.git("checkout", "--quiet", "-b", "b1");
    const text = lines("one", 10);
    const a = fixture.commit("A", { "f1.txt": text });
    const oldA = await fixture.load(a);
    const b = fixture.amend({ "f1.txt": text + "one extra\n" });
    const loadedB = await fixture.load(b);
    const c = fixture.amend({ "f1.txt": text + "one extra\none more\n" });
    await fixture.load(c);
    const { store } = fixture;
    expect(store.getReviewTarget(loadedB.reviewTargetId)?.rewrittenToSha).toBe(c);

    const late = lineComment(store, fixture.project, oldA, "f1.txt", text, 3);
    await fixture.load(b);

    expect(store.getReviewComment(late.id)?.reviewTargetId).toBe(loadedB.reviewTargetId);
    expect(store.getReviewTarget(loadedB.reviewTargetId)?.rewrittenToSha).toBe(c);
  });

  it("moves feedback back after a reset and on to a later amend", async () => {
    const fixture = await repoFixture();
    fixture.git("checkout", "--quiet", "-b", "b1");
    const text = lines("one", 10);
    const a = fixture.commit("A", { "f1.txt": text });
    const oldA = await fixture.load(a);
    const { store, project } = fixture;
    const comment = lineComment(store, project, oldA, "f1.txt", text, 3);
    const b = fixture.amend({ "f1.txt": text + "one extra\n" });
    const loadedB = await fixture.load(b);
    expect(store.getReviewComment(comment.id)?.reviewTargetId).toBe(
      loadedB.reviewTargetId
    );

    fixture.git("reset", "--quiet", "--hard", a);
    await fixture.load(a);

    expect(store.getReviewComment(comment.id)?.reviewTargetId).toBe(oldA.reviewTargetId);
    expect(store.getReviewTarget(oldA.reviewTargetId)?.rewrittenToSha).toBeUndefined();
    expect(store.getReviewTarget(loadedB.reviewTargetId)?.rewrittenToSha).toBe(a);

    const d = fixture.amend({ "f1.txt": text + "another extra\n" });
    const loadedD = await fixture.load(d);

    expect(store.getReviewComment(comment.id)?.reviewTargetId).toBe(
      loadedD.reviewTargetId
    );
    expect(store.getReviewTarget(oldA.reviewTargetId)?.rewrittenToSha).toBe(d);
  });

  it("skips a source whose commit no longer resolves and still moves the others", async () => {
    const fixture = await repoFixture();
    fixture.git("checkout", "--quiet", "-b", "b1");
    const text = lines("one", 10);
    const a = fixture.commit("A", { "f1.txt": text });
    const oldA = await fixture.load(a);
    const b = fixture.amend({ "f1.txt": text + "one extra\n" });
    await fixture.load(b);
    const { store, project } = fixture;
    const missingSha = "d".repeat(40);
    const record = (id: string) => ({
      commitSha: missingSha,
      commitShortSha: missingSha.slice(0, 7),
      commitSubject: "A",
      headKind: "ref" as const,
      headRefSha: missingSha,
      id,
      mode: "commit" as const,
      parentSha: fixture.git("rev-parse", "main"),
      projectId: project.id
    });
    store.upsertReviewTarget(record("missing-linked"));
    store.setReviewTargetRewrittenTo("missing-linked", b);
    const stranded = store.createReviewComment({
      body: "stranded",
      diffHash: stateOf(oldA, "f1.txt").diffHash,
      lineEnd: 2,
      lineStart: 2,
      path: "f1.txt",
      projectId: project.id,
      reviewTargetId: "missing-linked",
      side: "additions"
    });
    store.upsertReviewTarget(record("missing-paired"));
    store.setReviewTargetAnchor("missing-paired", { branch: "b1", tipSha: a });
    const late = lineComment(store, project, oldA, "f1.txt", text, 3);

    const loaded = await fixture.load(b);

    expect(store.getReviewComment(late.id)?.reviewTargetId).toBe(loaded.reviewTargetId);
    expect(store.getReviewComment(stranded.id)?.reviewTargetId).toBe("missing-linked");
    expect(store.getReviewTarget("missing-paired")?.rewrittenToSha).toBeUndefined();
  });
});

describe("followRewrittenSelection", () => {
  type Fixture = Awaited<ReturnType<typeof repoFixture>>;

  const selectCommit = (fixture: Fixture, ref: string) =>
    fixture.store.updateProjectDefaultDiffTarget(fixture.project.id, {
      mode: "commit",
      ref
    });
  const selected = (fixture: Fixture) =>
    fixture.store.getProject(fixture.project.id) as StoredProjectRecord;
  const follow = (
    fixture: Fixture,
    options?: Parameters<typeof followRewrittenSelection>[2]
  ) => followRewrittenSelection(fixture.store, selected(fixture), options);

  /** The stack fixture with c1 selected and loaded once, then amended on b1. */
  async function amendedSelection() {
    const fixture = await stackFixture();
    selectCommit(fixture, fixture.c1);
    const oldC1 = await fixture.load(fixture.c1);
    fixture.git("checkout", "--quiet", "b1");
    const newC1 = fixture.amend({ "one.txt": lines("one", 21) });
    return { ...fixture, oldC1, newC1 };
  }

  /** b1 with one commit A, selected and loaded once. */
  async function singleSelection() {
    const fixture = await repoFixture();
    fixture.git("checkout", "--quiet", "-b", "b1");
    const text = lines("a", 10);
    const a = fixture.commit("A", { "a.txt": text });
    selectCommit(fixture, a);
    const oldA = await fixture.load(a);
    return { ...fixture, a, oldA, text };
  }

  it("does not follow a selected review older than the candidate window", async () => {
    const fixture = await amendedSelection();
    const longAgo = new Date(
      Date.now() - (CANDIDATE_MAX_AGE_DAYS + 1) * 24 * 60 * 60 * 1000
    ).toISOString();
    fixture.sql(
      "update review_targets set last_used_at = ? where id = ?",
      longAgo,
      fixture.oldC1.reviewTargetId
    );

    const result = await follow(fixture);

    // The carry would skip a review this old, so following would leave its
    // feedback behind; the selection stays until a load refreshes the review.
    expect(result.followed).toBeUndefined();
    expect(selected(fixture).defaultCommitRef).toBe(fixture.c1);

    await fixture.load(fixture.c1);
    const after = await follow(fixture);
    expect(after.followed?.toSha).toBe(fixture.newC1);
  });

  it("follows an amended selected commit and records a notice", async () => {
    const fixture = await amendedSelection();

    const result = await follow(fixture);

    expect(result.project.defaultCommitRef).toBe(fixture.newC1);
    expect(result.followed).toMatchObject({
      fromShortSha: fixture.c1.slice(0, 12),
      toShortSha: fixture.newC1.slice(0, 12),
      toSha: fixture.newC1
    });
    expect(result.branchTips?.get("b1")).toBe(fixture.newC1);
    expect(selected(fixture).defaultCommitRef).toBe(fixture.newC1);
    expect(followNoticeFor(fixture.project.id)).toMatchObject({
      fromShortSha: fixture.c1.slice(0, 12),
      toShortSha: fixture.newC1.slice(0, 12),
      toSha: fixture.newC1
    });
  });

  it("gives the notice only to a load of the follow's destination", async () => {
    const fixture = await amendedSelection();
    await follow(fixture);
    const followed = await fixture.load(fixture.newC1);
    selectCommit(fixture, fixture.c2);
    const other = await fixture.load(fixture.c2);

    expect(followedCommitFor(fixture.project.id, followed.reviewTarget)).toEqual({
      fromShortSha: fixture.c1.slice(0, 12),
      toShortSha: fixture.newC1.slice(0, 12),
      toSha: fixture.newC1,
      occurrenceId: followNoticeFor(fixture.project.id)?.occurrenceId
    });
    expect(followedCommitFor(fixture.project.id, other.reviewTarget)).toBeUndefined();
  });

  it("follows a selected SHA typed in upper case", async () => {
    const fixture = await amendedSelection();
    const typed = fixture.c1.toUpperCase();
    selectCommit(fixture, typed);

    const result = await follow(fixture);

    expect(result.project.defaultCommitRef).toBe(fixture.newC1);
    expect(result.followed?.fromShortSha).toBe(fixture.c1.slice(0, 12));
  });

  it("never follows a symbolic selection", async () => {
    const fixture = await amendedSelection();
    selectCommit(fixture, "HEAD");

    const result = await follow(fixture);

    expect(result.followed).toBeUndefined();
    expect(selected(fixture).defaultCommitRef).toBe("HEAD");
  });

  it("does not follow when a new commit lands on top of the selection", async () => {
    const fixture = await stackFixture();
    selectCommit(fixture, fixture.c1);
    await fixture.load(fixture.c1);
    fixture.git("checkout", "--quiet", "b1");
    fixture.commit("c1b", { "extra.txt": "extra\n" });

    const result = await follow(fixture);

    expect(result.followed).toBeUndefined();
    expect(selected(fixture).defaultCommitRef).toBe(fixture.c1);
  });

  it("does not follow after a reset to the parent", async () => {
    const fixture = await stackFixture();
    selectCommit(fixture, fixture.c1);
    await fixture.load(fixture.c1);
    fixture.git("checkout", "--quiet", "b1");
    fixture.git("reset", "--quiet", "--hard", "main");

    const result = await follow(fixture);

    expect(result.followed).toBeUndefined();
    expect(selected(fixture).defaultCommitRef).toBe(fixture.c1);
  });

  it("follows when the rewrite was loaded explicitly first", async () => {
    const fixture = await amendedSelection();
    await fixture.load(fixture.newC1);
    expect(
      fixture.store.getReviewTarget(fixture.oldC1.reviewTargetId)?.rewrittenToSha
    ).toBe(fixture.newC1);

    const result = await follow(fixture);

    expect(result.project.defaultCommitRef).toBe(fixture.newC1);
    expect(result.followed?.toShortSha).toBe(fixture.newC1.slice(0, 12));
  });

  it("follows the stored link and then pairing to the newest rewrite", async () => {
    const fixture = await amendedSelection();
    await fixture.load(fixture.newC1);
    const newestC1 = fixture.amend({ "one.txt": lines("one", 22) });

    const result = await follow(fixture);

    expect(result.project.defaultCommitRef).toBe(newestC1);
    expect(result.followed).toMatchObject({
      fromShortSha: fixture.c1.slice(0, 12),
      toShortSha: newestC1.slice(0, 12)
    });
  });

  it("keeps a selection the user changed while the follow read Git", async () => {
    const fixture = await amendedSelection();

    const result = await follow(fixture, {
      pair: async (...args) => {
        fixture.store.updateProjectDefaultDiffTarget(fixture.project.id, {
          mode: "working_tree"
        });
        return pairRewrittenCommit(...args);
      }
    });

    expect(result.followed).toBeUndefined();
    expect(result.project.defaultDiffTargetMode).toBe("working_tree");
    expect(selected(fixture).defaultDiffTargetMode).toBe("working_tree");
  });

  it("does not overwrite another commit selected while the follow read Git", async () => {
    const fixture = await amendedSelection();

    const result = await follow(fixture, {
      pair: async (...args) => {
        selectCommit(fixture, fixture.c2);
        return pairRewrittenCommit(...args);
      }
    });

    expect(result.followed).toBeUndefined();
    expect(result.project.defaultCommitRef).toBe(fixture.c2);
    expect(selected(fixture).defaultCommitRef).toBe(fixture.c2);
  });

  it("keeps the notice for 30 seconds", async () => {
    const fixture = await amendedSelection();
    await follow(fixture);
    const notice = followNoticeFor(fixture.project.id);
    if (!notice) throw new Error("No follow notice");

    expect(followNoticeFor(fixture.project.id, notice.at + 29_999)).toEqual(notice);
    expect(followNoticeFor(fixture.project.id, notice.at + 30_000)).toBeUndefined();
  });

  it("changes nothing while the follow is held", async () => {
    const fixture = await amendedSelection();

    const result = await follow(fixture, { isFollowHeld: () => true });

    expect(result.followed).toBeUndefined();
    expect(selected(fixture).defaultCommitRef).toBe(fixture.c1);
  });

  it("writes nothing when the hold starts while the follow reads Git", async () => {
    const fixture = await amendedSelection();
    let held = false;

    const result = await follow(fixture, {
      isFollowHeld: () => held,
      pair: async (...args) => {
        held = true;
        return pairRewrittenCommit(...args);
      }
    });

    expect(result.followed).toBeUndefined();
    expect(selected(fixture).defaultCommitRef).toBe(fixture.c1);
  });

  it("follows a newly selected commit that already has a rewrite", async () => {
    const fixture = await amendedSelection();
    selectCommit(fixture, fixture.c2);
    await fixture.load(fixture.newC1);
    selectCommit(fixture, fixture.c1);

    const result = await follow(fixture);

    expect(result.project.defaultCommitRef).toBe(fixture.newC1);
  });

  it("follows after an amend and a restack with no load between them", async () => {
    const fixture = await amendedSelection();
    fixture.git("rebase", "--quiet", "--onto", "b1", fixture.c1, "b2");

    const result = await follow(fixture);

    expect(result.project.defaultCommitRef).toBe(fixture.newC1);
  });

  it("leaves the selection when the linked rewrite was garbage-collected", async () => {
    const fixture = await singleSelection();
    fixture.amend({ "a.txt": fixture.text + "a extra\n" });
    fixture.store.setReviewTargetRewrittenTo(fixture.oldA.reviewTargetId, "f".repeat(40));

    const result = await follow(fixture);

    expect(result.followed).toBeUndefined();
    expect(selected(fixture).defaultCommitRef).toBe(fixture.a);
    await expect(fixture.load(fixture.a)).resolves.toMatchObject({
      reviewTarget: { commitSha: fixture.a }
    });
  });

  it("stops at a rewrite that is still on its own branch", async () => {
    const fixture = await singleSelection();
    const b = fixture.amend({ "a.txt": fixture.text + "a extra\n" });
    fixture.git("branch", "b2", b);
    fixture.commit("C", { "c.txt": lines("c", 5) });
    const loadedB = await fixture.load(b);
    expect(fixture.store.getReviewTarget(loadedB.reviewTargetId)?.anchorBranch).toBe(
      "b2"
    );
    expect(
      fixture.store.getReviewTarget(fixture.oldA.reviewTargetId)?.rewrittenToSha
    ).toBe(b);
    fixture.git("reset", "--quiet", "--hard", "main");
    fixture.commit("D", { "d.txt": lines("d", 5) });

    const result = await follow(fixture);

    expect(result.project.defaultCommitRef).toBe(b);
  });

  it("reads only the branch tips while the anchor tip is unchanged", async () => {
    const fixture = await singleSelection();
    await follow(fixture);
    const spy = gitCallLog();
    try {
      const result = await follow(fixture);
      expect(result.followed).toBeUndefined();
      expect(spy.calls()).toHaveLength(1);
      expect(spy.calls()[0]).toContain("for-each-ref");
    } finally {
      spy.restore();
    }
  });

  it("neither follows nor loops after the branch was reset back", async () => {
    const fixture = await singleSelection();
    const b = fixture.amend({ "a.txt": fixture.text + "a extra\n" });
    await fixture.load(b);
    fixture.git("reset", "--quiet", "--hard", fixture.a);
    await fixture.load(fixture.a);

    const fromA = await follow(fixture);
    expect(fromA.followed).toBeUndefined();
    expect(selected(fixture).defaultCommitRef).toBe(fixture.a);

    selectCommit(fixture, b);
    const fromB = await follow(fixture);
    expect(fromB.project.defaultCommitRef).toBe(fixture.a);
  });
});
