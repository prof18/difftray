import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
  EXCERPT_MAX_LINES,
  buildLineExcerpt,
  createReviewTargetId,
  parseFeedbackExcerpt,
  resolveReviewStates,
  type CommitReviewTarget,
  type ReviewTarget
} from "@difftray/core";
import {
  openStorage,
  type DifftrayStorage,
  type StoredProjectRecord
} from "@difftray/storage";
import { afterEach, describe, expect, it } from "vitest";

import { carryRewrittenCommitReview } from "./commit-rewrite-carry.js";
import { reanchorStaleComments } from "./feedback-reanchor.js";
import {
  createReviewContextService,
  loadExplicitFileSummary,
  loadExplicitReviewState,
  loadTargetSummaries
} from "./review-context-service.js";
import { fileDiffFromGit, reviewTargetRecord } from "./view-models.js";

const roots: string[] = [];
const stores: DifftrayStorage[] = [];

afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function lines(prefix: string, count: number): string {
  return Array.from({ length: count }, (_, index) => `${prefix} ${index + 1}\n`).join("");
}

/**
 * The T4.3 amend scenario: c1 on b1 adds f1 and f2, with a comment far from the
 * later edit and one on the edited line; the amend rewrites line 5 of f1 and
 * inserts two lines after it.
 */
async function amendFixture() {
  const repo = realpathSync(mkdtempSync(path.join(tmpdir(), "difftray-reanchor-")));
  const dataDir = realpathSync(mkdtempSync(path.join(tmpdir(), "difftray-reanchor-db-")));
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
  const commit = (args: string[], files: Record<string, string>): string => {
    for (const [name, text] of Object.entries(files))
      writeFileSync(path.join(repo, name), text);
    git("add", "--all");
    git("commit", "--quiet", ...args);
    return git("rev-parse", "HEAD");
  };
  git("init", "--quiet", "--initial-branch=main");
  commit(["-m", "base"], { "base.txt": "base\n" });

  const filename = path.join(dataDir, "difftray.sqlite");
  const store = openStorage(filename);
  stores.push(store);
  const context = await createReviewContextService(store).inspect(repo, {
    kind: "working-tree"
  });
  const project = store.getProject(context.projectId) as StoredProjectRecord;

  git("checkout", "--quiet", "-b", "b1");
  const f1 = lines("one", 40);
  const c1 = commit(["-m", "c1"], { "f1.txt": f1, "f2.txt": lines("two", 20) });
  const old = await loadExplicitReviewState(
    store,
    project,
    { kind: "commit", commit: c1 },
    false
  );
  const f1Hash = old.files.find((file) => file.state.path === "f1.txt")?.state.diffHash;
  if (!f1Hash) throw new Error("f1 not loaded");
  const comment = (line: number) =>
    store.createReviewComment({
      body: `comment on ${String(line)}`,
      diffHash: f1Hash,
      excerptJson: JSON.stringify(
        buildLineExcerpt({
          side: "additions",
          lineStart: line,
          lineEnd: line,
          text: f1,
          maxLines: EXCERPT_MAX_LINES
        })
      ),
      lineEnd: line,
      lineStart: line,
      path: "f1.txt",
      projectId: project.id,
      reviewTargetId: old.reviewTargetId,
      side: "additions"
    });
  const far = comment(30);
  const edited = comment(5);

  const amended = f1.split("\n");
  amended.splice(4, 1, "one 5 changed", "inserted a", "inserted b");
  const newC1 = commit(["--amend", "--no-edit"], { "f1.txt": amended.join("\n") });
  const moveCount = () => {
    const db = new DatabaseSync(filename);
    try {
      return (
        db.prepare("select count(*) as count from review_feedback_moves").get() as {
          count: number;
        }
      ).count;
    } finally {
      db.close();
    }
  };
  /** Runs the carry of the new commit's load without its re-anchor step. */
  const carryOnly = async () => {
    const summaries = await loadTargetSummaries(repo, { kind: "commit", commit: newC1 });
    const reviewTarget = summaries.reviewTarget as CommitReviewTarget;
    const reviewTargetId = createReviewTargetId(reviewTarget);
    store.upsertReviewTarget(reviewTargetRecord(reviewTargetId, reviewTarget));
    const diffs = summaries.files.map(fileDiffFromGit);
    await carryRewrittenCommitReview(store, project, reviewTarget, reviewTargetId, diffs);
    const states = resolveReviewStates({
      diffs,
      marks: store.listReviewMarks(reviewTargetId),
      reviewTarget
    });
    return { reviewTarget, reviewTargetId, states };
  };
  return { repo, store, project, newC1, far, edited, moveCount, carryOnly };
}

describe("reanchorStaleComments", () => {
  it("moves a comment to its shifted lines and marks the edited one outdated", async () => {
    const fixture = await amendFixture();
    const { store } = fixture;
    const loaded = await loadExplicitReviewState(
      store,
      fixture.project,
      { kind: "commit", commit: fixture.newC1 },
      false
    );
    const f1Hash = loaded.files.find((file) => file.state.path === "f1.txt")?.state
      .diffHash;

    const far = store.getReviewComment(fixture.far.id);
    expect(far).toMatchObject({
      reviewTargetId: loaded.reviewTargetId,
      diffHash: f1Hash,
      lineStart: 32,
      lineEnd: 32,
      outdatedAt: null
    });
    const excerpt = parseFeedbackExcerpt(far?.excerptJson);
    expect(
      excerpt?.kind === "lines" ? excerpt.lines.map((line) => line.lineNumber) : []
    ).toEqual([29, 30, 31, 32, 33, 34, 35]);

    const edited = store.getReviewComment(fixture.edited.id);
    expect(edited).toMatchObject({
      reviewTargetId: loaded.reviewTargetId,
      diffHash: f1Hash,
      lineStart: 5,
      lineEnd: 5,
      excerptJson: fixture.edited.excerptJson
    });
    expect(edited?.outdatedAt).not.toBeNull();
  });

  it("changes nothing on a second load", async () => {
    const fixture = await amendFixture();
    const selector = { kind: "commit" as const, commit: fixture.newC1 };
    await loadExplicitReviewState(fixture.store, fixture.project, selector, false);
    const before = fixture.moveCount();
    const comments = fixture.store.listReviewComments(
      fixture.store.getReviewComment(fixture.far.id)?.reviewTargetId ?? ""
    );

    await loadExplicitReviewState(fixture.store, fixture.project, selector, false);

    expect(fixture.moveCount()).toBe(before);
    expect(fixture.store.listReviewComments(comments[0]?.reviewTargetId ?? "")).toEqual(
      comments
    );
  });

  it("leaves the comments untouched when the summary changes between the reads", async () => {
    const fixture = await amendFixture();
    const { reviewTarget, reviewTargetId, states } = await fixture.carryOnly();
    const stale = fixture.store.listReviewComments(reviewTargetId);
    expect(stale).toHaveLength(2);
    const calls = new Map<string, number>();
    const loadSummary = (
      projectPath: string,
      target: ReviewTarget,
      filePath: string,
      previousPath?: string
    ) => {
      const count = (calls.get(filePath) ?? 0) + 1;
      calls.set(filePath, count);
      return count === 1
        ? loadExplicitFileSummary(projectPath, target, filePath, previousPath)
        : loadExplicitFileSummary(projectPath, target, "f2.txt");
    };

    await reanchorStaleComments(
      fixture.store,
      fixture.project,
      reviewTarget,
      reviewTargetId,
      states,
      { loadSummary }
    );

    expect(calls.get("f1.txt")).toBe(2);
    expect(fixture.store.listReviewComments(reviewTargetId)).toEqual(stale);
  });

  it("re-anchors through the real summary and file reads", async () => {
    const fixture = await amendFixture();
    const { reviewTarget, reviewTargetId, states } = await fixture.carryOnly();
    const f1 = states.find((state) => state.path === "f1.txt");

    await reanchorStaleComments(
      fixture.store,
      fixture.project,
      reviewTarget,
      reviewTargetId,
      states
    );

    expect(fixture.store.getReviewComment(fixture.far.id)).toMatchObject({
      diffHash: f1?.diffHash,
      lineStart: 32,
      outdatedAt: null
    });
  });
});
