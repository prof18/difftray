import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import * as gitCommand from "../src/git-command.js";
import {
  commitContainment,
  listBranchTips,
  loadCommitFilePatch,
  loadCommitFilePatches,
  loadRangePairing,
  pairFromRangePairing,
  pairRewrittenCommit,
  parseRangeDiff,
  RANGE_DIFF_SLACK,
  resolveCommitAnchor
} from "../src/index.js";

const tempRoots: string[] = [];

afterEach(() => {
  for (const root of tempRoots.splice(0)) rmSync(root, { force: true, recursive: true });
});

type StackFixture = {
  readonly repo: string;
  readonly git: (...args: string[]) => string;
  readonly commit: (message: string, files?: Record<string, string>) => string;
};

/**
 * main with one commit, b1 with c1, b2 on top of b1 with c2 and c3.
 * Each commit writes its own file so patches stay independent.
 */
function stackFixture(): StackFixture & {
  readonly c1: string;
  readonly c2: string;
  readonly c3: string;
} {
  const repo = realpathSync(mkdtempSync(path.join(tmpdir(), "difftray-pairing-")));
  tempRoots.push(repo);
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
      }
    }).trimEnd();
  const commit = (message: string, files: Record<string, string> = {}): string => {
    for (const [name, text] of Object.entries(files))
      writeFileSync(path.join(repo, name), text);
    git("add", "--all");
    git("commit", "--quiet", "--allow-empty", "-m", message);
    return git("rev-parse", "HEAD");
  };
  git("init", "--quiet", "--initial-branch=main");
  commit("base", { "base.txt": "base\n" });
  git("checkout", "--quiet", "-b", "b1");
  const c1 = commit("c1", { "one.txt": lines("one", 20) });
  git("checkout", "--quiet", "-b", "b2");
  const c2 = commit("c2", { "two.txt": lines("two", 20) });
  const c3 = commit("c3", { "three.txt": lines("three", 20) });
  return { repo, git, commit, c1, c2, c3 };
}

function lines(prefix: string, count: number): string {
  return Array.from({ length: count }, (_, index) => `${prefix} ${index + 1}\n`).join("");
}

/** Amends c1 on b1 and restacks b2 onto it, as a stacked-PR tool does. */
function amendAndRestack(fixture: ReturnType<typeof stackFixture>): {
  readonly newC1: string;
  readonly newB2: string;
} {
  const { git, c1 } = fixture;
  git("checkout", "--quiet", "b1");
  writeFileSync(path.join(fixture.repo, "one.txt"), lines("one", 20) + "one extra\n");
  git("add", "--all");
  git("commit", "--quiet", "--amend", "--no-edit");
  const newC1 = git("rev-parse", "HEAD");
  git("rebase", "--quiet", "--onto", "b1", c1, "b2");
  return { newC1, newB2: git("rev-parse", "b2") };
}

function exitCode(repo: string, args: string[]): number | null {
  return spawnSync("git", args, { cwd: repo }).status;
}

describe("Git facts the commit pairing relies on", () => {
  it("prints range-diff pairs, changed pairs, left-only and right-only lines", () => {
    const fixture = stackFixture();
    const oldB2 = fixture.git("rev-parse", "b2");
    const { newB2 } = amendAndRestack(fixture);

    const restack = fixture.git(
      "range-diff",
      "-s",
      "--no-color",
      "--no-abbrev",
      `${oldB2}...${newB2}`
    );
    expect(restack).toMatch(/^1: {2}[0-9a-f]{40} ! 1: {2}[0-9a-f]{40} c1$/m);
    expect(restack).toMatch(/^2: {2}[0-9a-f]{40} = 2: {2}[0-9a-f]{40} c2$/m);

    fixture.git("checkout", "--quiet", "b2");
    const beforeReset = fixture.git("rev-parse", "HEAD");
    fixture.git("reset", "--quiet", "--hard", "HEAD~1");
    const replaced = fixture.commit("other", { "other.txt": "other\n" });
    const reset = fixture.git(
      "range-diff",
      "-s",
      "--no-color",
      "--no-abbrev",
      `${beforeReset}...${replaced}`
    );
    expect(reset).toMatch(/^1: {2}[0-9a-f]{40} < -: {2}-{40} c3$/m);
    expect(reset).toMatch(/^-: {2}-{40} > 1: {2}[0-9a-f]{40} other$/m);
  });

  it("right-aligns range-diff numbers once a side has ten or more commits", () => {
    const fixture = stackFixture();
    const oldB2 = fixture.git("rev-parse", "b2");
    const oldB1 = fixture.git("rev-parse", "b1");
    fixture.git("checkout", "--quiet", "main");
    for (let index = 0; index < 10; index += 1) fixture.commit(`m${index}`);
    fixture.git("rebase", "--quiet", "main", "b1");
    fixture.git("rebase", "--quiet", "--onto", "b1", oldB1, "b2");
    const newB2 = fixture.git("rev-parse", "b2");

    const output = fixture.git(
      "range-diff",
      "-s",
      "--no-color",
      "--no-abbrev",
      `${newB2}..${oldB2}`,
      `${newB2}~12..${newB2}`
    );
    expect(output).toMatch(/^ -: {2}-{40} > {2}1: {2}[0-9a-f]{40} m1$/m);
    expect(Number(fixture.git("rev-list", "--count", `${oldB2}...${newB2}`))).toBe(16);
    expect(Number(fixture.git("rev-list", "--count", `${newB2}..${oldB2}`))).toBe(3);
    expect(output).toMatch(/^ 1: {2}[0-9a-f]{40} = 10: {2}[0-9a-f]{40} c1$/m);
  });

  it("exits 0, 1 or 128 from merge-base --is-ancestor", () => {
    const fixture = stackFixture();
    const { newC1 } = amendAndRestack(fixture);

    expect(exitCode(fixture.repo, ["merge-base", "--is-ancestor", newC1, "b1"])).toBe(0);
    expect(
      exitCode(fixture.repo, ["merge-base", "--is-ancestor", fixture.c1, "b1"])
    ).toBe(1);
    expect(
      exitCode(fixture.repo, ["merge-base", "--is-ancestor", "0".repeat(40), "b1"])
    ).toBe(128);
  });

  it("lists local branches pointing at and containing a commit", () => {
    const fixture = stackFixture();
    const list = (option: string): string[] =>
      fixture
        .git("for-each-ref", option, "--format=%(refname:lstrip=2)", "refs/heads")
        .split("\n")
        .filter(Boolean);

    expect(list(`--points-at=${fixture.c1}`)).toEqual(["b1"]);
    expect(list(`--contains=${fixture.c1}`)).toEqual(["b1", "b2"]);
  });

  it("keeps the branch name with lstrip=2 when a tag shares it", () => {
    const fixture = stackFixture();
    fixture.git("tag", "b2", fixture.c1);

    expect(
      fixture.git("for-each-ref", "--format=%(refname:short)", "refs/heads/b2")
    ).toBe("heads/b2");
    expect(
      fixture.git("for-each-ref", "--format=%(refname:lstrip=2)", "refs/heads/b2")
    ).toBe("b2");
  });

  it("prints nothing from diff-tree -p when two trees are equal", () => {
    const fixture = stackFixture();

    expect(fixture.git("diff-tree", "-p", fixture.c3, fixture.c3)).toBe("");
  });
});

describe("commitContainment", () => {
  it("tells contained, orphaned and missing commits apart", async () => {
    const fixture = stackFixture();
    const { newC1 } = amendAndRestack(fixture);
    const tip = fixture.git("rev-parse", "b1");

    await expect(commitContainment(fixture.repo, fixture.c1, tip)).resolves.toBe(
      "orphaned"
    );
    await expect(commitContainment(fixture.repo, newC1, tip)).resolves.toBe("contained");
    await expect(commitContainment(fixture.repo, "0".repeat(40), tip)).resolves.toBe(
      "missing"
    );
  });

  it("answers a repeated question without running Git again", async () => {
    const fixture = stackFixture();
    const tip = fixture.git("rev-parse", "b2");
    const spy = vi.spyOn(gitCommand, "gitExitCode");

    await commitContainment(fixture.repo, fixture.c2, tip);
    await commitContainment(fixture.repo, fixture.c2, tip);

    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });
});

describe("resolveCommitAnchor", () => {
  it("anchors a tip, a mid-branch commit and a commit two branches contain", async () => {
    const fixture = stackFixture();
    const b2Tip = fixture.git("rev-parse", "b2");

    await expect(resolveCommitAnchor(fixture.repo, fixture.c3)).resolves.toEqual({
      branch: "b2",
      tipSha: fixture.c3
    });
    await expect(resolveCommitAnchor(fixture.repo, fixture.c2)).resolves.toEqual({
      branch: "b2",
      tipSha: b2Tip
    });
    await expect(resolveCommitAnchor(fixture.repo, fixture.c1)).resolves.toEqual({
      branch: "b1",
      tipSha: fixture.c1
    });
  });

  it("breaks a tie by the checked-out branch, then by name", async () => {
    const fixture = stackFixture();
    fixture.git("branch", "next", "b1");
    fixture.git("checkout", "--quiet", "next");

    await expect(resolveCommitAnchor(fixture.repo, fixture.c1)).resolves.toEqual({
      branch: "next",
      tipSha: fixture.c1
    });

    fixture.git("checkout", "--quiet", "--detach", "main");
    await expect(resolveCommitAnchor(fixture.repo, fixture.c1)).resolves.toEqual({
      branch: "b1",
      tipSha: fixture.c1
    });
  });

  it("returns null for a commit on no branch", async () => {
    const fixture = stackFixture();
    fixture.git("checkout", "--quiet", "--detach", "b2");
    const loose = fixture.commit("loose", { "loose.txt": "loose\n" });

    await expect(resolveCommitAnchor(fixture.repo, loose)).resolves.toBeNull();
  });

  it("keeps the branch when a tag has the same name", async () => {
    const fixture = stackFixture();
    fixture.git("tag", "b2", fixture.c1);

    await expect(resolveCommitAnchor(fixture.repo, fixture.c3)).resolves.toEqual({
      branch: "b2",
      tipSha: fixture.c3
    });
    expect((await listBranchTips(fixture.repo)).get("b2")).toBe(fixture.c3);
  });

  it("lists every local branch with its tip", async () => {
    const fixture = stackFixture();

    expect(Object.fromEntries(await listBranchTips(fixture.repo))).toEqual({
      b1: fixture.c1,
      b2: fixture.c3,
      main: fixture.git("rev-parse", "main")
    });
  });
});

describe("parseRangeDiff", () => {
  it("reads pairs, changed pairs, left-only and right-only lines", () => {
    const a = "a".repeat(40);
    const b = "b".repeat(40);
    const c = "c".repeat(40);
    const d = "d".repeat(40);
    const e = "e".repeat(40);
    const dashes = "-".repeat(40);
    const parsed = parseRangeDiff(
      [
        `1:  ${a} = 1:  ${b} first`,
        `2:  ${c} ! 2:  ${d} second`,
        `3:  ${e} < -:  ${dashes} third`
      ].join("\n")
    );

    expect([...parsed.pairs]).toEqual([
      [a, b],
      [c, d]
    ]);
    expect([...parsed.leftOnly]).toEqual([e]);
    expect(parsed.rightOnly.size).toBe(0);
  });

  it("reads right-aligned right-only lines", () => {
    const f = "f".repeat(40);
    const parsed = parseRangeDiff(` -:  ${"-".repeat(40)} > 10:  ${f} late`);

    expect([...parsed.rightOnly]).toEqual([f]);
  });
});

describe("pairRewrittenCommit", () => {
  const pair = (
    fixture: StackFixture,
    commitSha: string,
    oldTipSha: string,
    newTipSha: string,
    commitSubject?: string
  ) =>
    pairRewrittenCommit(fixture.repo, {
      commitSha,
      oldTipSha,
      newTipSha,
      ...(commitSubject === undefined ? {} : { commitSubject })
    });

  it("pairs every commit of a restacked stack with its copy", async () => {
    const fixture = stackFixture();
    const oldB2 = fixture.git("rev-parse", "b2");
    const { newC1, newB2 } = amendAndRestack(fixture);
    const newC2 = fixture.git("rev-parse", "b2~1");

    await expect(pair(fixture, fixture.c2, oldB2, newB2)).resolves.toBe(newC2);
    await expect(pair(fixture, fixture.c3, oldB2, newB2)).resolves.toBe(newB2);
    await expect(pair(fixture, fixture.c1, fixture.c1, newC1, "c1")).resolves.toBe(newC1);
  });

  it("pairs a fixed-up commit with its own rewrite", async () => {
    const fixture = stackFixture();
    fixture.git("checkout", "--quiet", "b2");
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
    const newB2 = fixture.git("rev-parse", "b2");
    const newC2 = fixture.git("rev-parse", "b2~1");

    await expect(pair(fixture, fixture.c2, fixture.c3, newB2)).resolves.toBe(newC2);
    await expect(pair(fixture, fixture.c3, fixture.c3, newB2)).resolves.toBe(newB2);
  });

  it("pairs a heavily amended tip through the subject fallback", async () => {
    const fixture = stackFixture();
    fixture.git("checkout", "--quiet", "b1");
    writeFileSync(path.join(fixture.repo, "one.txt"), lines("rewritten", 20));
    fixture.git("add", "--all");
    fixture.git("commit", "--quiet", "--amend", "--no-edit");
    const newC1 = fixture.git("rev-parse", "HEAD");

    await expect(pair(fixture, fixture.c1, fixture.c1, newC1, "c1")).resolves.toBe(newC1);
  });

  it("does not pair a reset over several commits, but pairs a replaced tip", async () => {
    const fixture = stackFixture();
    fixture.git("checkout", "--quiet", "b2");
    fixture.git("reset", "--quiet", "--hard", "HEAD~2");
    const dropped = fixture.commit("c3", { "elsewhere.txt": lines("elsewhere", 20) });

    await expect(
      pair(fixture, fixture.c3, fixture.c3, dropped, "c3")
    ).resolves.toBeNull();

    fixture.git("reset", "--quiet", "--hard", "b1");
    fixture.commit("new base", { "new-base.txt": "new base\n" });
    fixture.git("cherry-pick", "--quiet", fixture.c2);
    expect(fixture.git("rev-parse", "HEAD")).not.toBe(fixture.c2);
    const replaced = fixture.commit("c3", { "elsewhere.txt": lines("elsewhere", 20) });

    await expect(pair(fixture, fixture.c3, fixture.c3, replaced, "c3")).resolves.toBe(
      replaced
    );
  });

  it("keeps a merged side branch of main out of the right side", async () => {
    const fixture = stackFixture();
    const oldB1 = fixture.git("rev-parse", "b1");
    const oldB2 = fixture.git("rev-parse", "b2");
    fixture.git("checkout", "--quiet", "-b", "side", "main");
    const side = new Set<string>();
    for (let index = 0; index < 50; index += 1)
      side.add(fixture.commit(`side ${index}`, { [`side${index}.txt`]: `${index}\n` }));
    fixture.git("checkout", "--quiet", "main");
    fixture.git("merge", "--quiet", "--no-ff", "-m", "merge side", "side");
    fixture.git("rebase", "--quiet", "main", "b1");
    fixture.git("rebase", "--quiet", "--onto", "b1", oldB1, "b2");
    const newB2 = fixture.git("rev-parse", "b2");

    await expect(pair(fixture, fixture.c2, oldB2, newB2)).resolves.toBe(
      fixture.git("rev-parse", "b2~1")
    );
    const ranged = await loadRangePairing(fixture.repo, oldB2, newB2);
    expect([...(ranged?.rightOnly ?? [])].some((sha) => side.has(sha))).toBe(false);
  }, 60_000);

  it("never pairs a merge commit or a rewritten root commit", async () => {
    const fixture = stackFixture();
    fixture.git("checkout", "--quiet", "-b", "side", "main");
    fixture.commit("side", { "side.txt": "side\n" });
    fixture.git("checkout", "--quiet", "b2");
    fixture.git("merge", "--quiet", "--no-ff", "-m", "merge side", "side");
    expect(
      fixture.git("rev-list", "--parents", "-n", "1", "HEAD").split(" ")
    ).toHaveLength(3);
    fixture.git("commit", "--quiet", "--allow-empty", "-m", "after");
    const merge = fixture.git("rev-parse", "HEAD~1");
    const oldTip = fixture.git("rev-parse", "HEAD");
    fixture.git("commit", "--quiet", "--amend", "--allow-empty", "-m", "after again");

    await expect(
      pair(fixture, merge, oldTip, fixture.git("rev-parse", "HEAD"))
    ).resolves.toBeNull();

    const root = stackFixture();
    root.git("checkout", "--quiet", "main");
    const oldRoot = root.git("rev-parse", "HEAD");
    writeFileSync(path.join(root.repo, "base.txt"), "changed base\n");
    root.git("add", "--all");
    root.git("commit", "--quiet", "--amend", "--no-edit");
    const newRoot = root.git("rev-parse", "HEAD");
    expect(newRoot).not.toBe(oldRoot);

    await expect(pair(root, oldRoot, oldRoot, newRoot, "base")).resolves.toBeNull();
  });

  it("does not pair a reset followed by an unrelated commit", async () => {
    const fixture = stackFixture();
    fixture.git("checkout", "--quiet", "b2");
    fixture.git("reset", "--quiet", "--hard", "HEAD~1");
    const other = fixture.commit("other", { "other.txt": "other\n" });

    await expect(pair(fixture, fixture.c3, fixture.c3, other, "c3")).resolves.toBeNull();
  });

  it("pairs after main moved by 250 commits and bounds the right side", async () => {
    const fixture = stackFixture();
    const oldB1 = fixture.git("rev-parse", "b1");
    const oldB2 = fixture.git("rev-parse", "b2");
    fixture.git("checkout", "--quiet", "main");
    for (let index = 0; index < 250; index += 1) fixture.commit(`n ${index}`);
    fixture.git("rebase", "--quiet", "main", "b1");
    fixture.git("rebase", "--quiet", "--onto", "b1", oldB1, "b2");
    const newB2 = fixture.git("rev-parse", "b2");

    await expect(pair(fixture, fixture.c2, oldB2, newB2)).resolves.toBe(
      fixture.git("rev-parse", "b2~1")
    );
    const ranged = await loadRangePairing(fixture.repo, oldB2, newB2);
    expect(ranged?.rightCount).toBeLessThanOrEqual(
      (ranged?.leftCount ?? 0) + RANGE_DIFF_SLACK
    );
  }, 120_000);

  it("gives up when more commits left the branch than the cap", async () => {
    const fixture = stackFixture();
    fixture.git("checkout", "--quiet", "b1");
    for (let index = 0; index < 31; index += 1) fixture.commit(`many ${index}`);
    const oldTip = fixture.git("rev-parse", "HEAD");
    fixture.git("reset", "--quiet", "--hard", fixture.c1);
    const newTip = fixture.commit("many 30", { "new.txt": "new\n" });

    await expect(pair(fixture, oldTip, oldTip, newTip, "many 30")).resolves.toBeNull();
  });

  it("returns null for an old tip that is not a commit", async () => {
    const fixture = stackFixture();

    await expect(
      pair(fixture, "0".repeat(40), "0".repeat(40), fixture.c3, "c3")
    ).resolves.toBeNull();
  });
});

/** The same normalisation as createFilePatchIdentity in @difftray/core. */
function patchShape(patch: string | null | undefined): string | null {
  if (!patch) return null;
  return patch
    .replace(/\n+$/, "")
    .split("\n")
    .filter((line) => !line.startsWith("index "))
    .map((line) => (line.startsWith("@@") ? "@@" : line))
    .join("\n");
}

describe("loadCommitFilePatches", () => {
  it("keeps a file's patch shape across a restack", async () => {
    const fixture = stackFixture();
    const before = await loadCommitFilePatches(fixture.repo, fixture.c1, fixture.c2);
    amendAndRestack(fixture);
    const newC2 = fixture.git("rev-parse", "b2~1");
    const after = await loadCommitFilePatches(
      fixture.repo,
      fixture.git("rev-parse", `${newC2}~1`),
      newC2
    );

    expect(patchShape(before?.get("two.txt"))).not.toBeNull();
    expect(patchShape(after?.get("two.txt"))).toBe(patchShape(before?.get("two.txt")));
  });

  it("returns null over the patch cap while each file still loads alone", async () => {
    const fixture = stackFixture();
    fixture.git("checkout", "--quiet", "b2");
    const parent = fixture.git("rev-parse", "HEAD");
    const big = fixture.commit("big", {
      "big-a.txt": lines("a".repeat(60), 24_000),
      "big-b.txt": lines("b".repeat(60), 16_000)
    });

    await expect(loadCommitFilePatches(fixture.repo, parent, big)).resolves.toBeNull();
    expect(
      (await loadCommitFilePatch(fixture.repo, parent, big, "big-a.txt"))?.length
    ).toBeGreaterThan(1_000_000);
    expect(
      (await loadCommitFilePatch(fixture.repo, parent, big, "big-b.txt"))?.length
    ).toBeGreaterThan(900_000);
  });

  it("leaves a quoted path to the per-path read", async () => {
    const fixture = stackFixture();
    fixture.git("checkout", "--quiet", "b2");
    const parent = fixture.git("rev-parse", "HEAD");
    const tabbed = fixture.commit("tab", { "tab\tname.txt": "tab\n" });

    const patches = await loadCommitFilePatches(fixture.repo, parent, tabbed);
    expect(patches?.has("tab\tname.txt")).toBe(false);
    expect(
      await loadCommitFilePatch(fixture.repo, parent, tabbed, "tab\tname.txt")
    ).toContain("+tab");
  });

  it("keeps trailing spaces and matches a file from any segment", async () => {
    const fixture = stackFixture();
    fixture.git("checkout", "--quiet", "b2");
    const parent = fixture.git("rev-parse", "HEAD");
    const spaced = fixture.commit("spaced", {
      "a.txt": "first\n",
      "z.txt": "last line  \n"
    });

    const patches = await loadCommitFilePatches(fixture.repo, parent, spaced);
    expect(patches?.get("z.txt")).toContain("+last line  ");
    expect(patchShape(patches?.get("a.txt"))).toBe(
      patchShape(await loadCommitFilePatch(fixture.repo, parent, spaced, "a.txt"))
    );
    expect(patchShape(patches?.get("z.txt"))).toBe(
      patchShape(await loadCommitFilePatch(fixture.repo, parent, spaced, "z.txt"))
    );
  });
});

/** A stack where c2 edits code.txt far below a function line that the amended c1 renames. */
function contextFixture(): StackFixture & {
  readonly oldB2: string;
  readonly newB2: string;
} {
  const fixture = stackFixture();
  const body = Array.from({ length: 30 }, (_, index) => `    x = ${index + 1};\n`);
  fixture.git("checkout", "--quiet", "b1");
  writeFileSync(path.join(fixture.repo, "code.txt"), `int foo() {\n${body.join("")}}\n`);
  fixture.git("add", "--all");
  fixture.git("commit", "--quiet", "--amend", "--no-edit");
  const lowerBefore = fixture.git("rev-parse", "HEAD");
  fixture.git("checkout", "--quiet", "b2");
  fixture.git("rebase", "--quiet", "--onto", lowerBefore, fixture.c1, "b2");
  const edited = [...body];
  edited[27] = "    x = 280;\n";
  writeFileSync(
    path.join(fixture.repo, "code.txt"),
    `int foo() {\n${edited.join("")}}\n`
  );
  fixture.git("add", "--all");
  fixture.git("commit", "--quiet", "-m", "edit body");
  const oldB2 = fixture.git("rev-parse", "b2");
  fixture.git("checkout", "--quiet", "b1");
  writeFileSync(path.join(fixture.repo, "code.txt"), `int bar() {\n${body.join("")}}\n`);
  fixture.git("add", "--all");
  fixture.git("commit", "--quiet", "--amend", "--no-edit");
  fixture.git("rebase", "--quiet", "--onto", "b1", lowerBefore, "b2");
  return { ...fixture, oldB2, newB2: fixture.git("rev-parse", "b2") };
}

describe("patch identity facts", () => {
  it("shows ! for a restack that only changed the hunk-header context", async () => {
    const fixture = contextFixture();
    const output = fixture.git(
      "range-diff",
      "-s",
      "--no-color",
      "--no-abbrev",
      `${fixture.oldB2}...${fixture.newB2}`
    );
    expect(output).toMatch(
      /^\s*\d+: {2}[0-9a-f]{40} ! +\d+: {2}[0-9a-f]{40} edit body$/m
    );

    const before = await loadCommitFilePatches(
      fixture.repo,
      fixture.git("rev-parse", `${fixture.oldB2}~1`),
      fixture.oldB2
    );
    const after = await loadCommitFilePatches(
      fixture.repo,
      fixture.git("rev-parse", `${fixture.newB2}~1`),
      fixture.newB2
    );
    expect(before?.get("code.txt")).not.toBe(after?.get("code.txt"));
    expect(patchShape(after?.get("code.txt"))).toBe(patchShape(before?.get("code.txt")));
  });

  it("does not let hunk text or a quoted path claim another file's patch", async () => {
    const fixture = stackFixture();
    fixture.git("checkout", "--quiet", "b2");
    const parent = fixture.git("rev-parse", "HEAD");
    const commit = fixture.commit("tricky", {
      "tab\tname.txt": "++ b/real.txt\n",
      "real.txt": "real\n"
    });

    const patches = await loadCommitFilePatches(fixture.repo, parent, commit);
    expect(patches?.get("real.txt")).toContain("+real");
    expect(patches?.get("real.txt")?.match(/^diff --git /gm)).toHaveLength(1);
    expect(patches?.get("real.txt")).not.toContain("tab");
  });

  it("keeps a carriage return before diff --git inside a hunk line", async () => {
    const fixture = stackFixture();
    fixture.git("checkout", "--quiet", "b2");
    const parent = fixture.git("rev-parse", "HEAD");
    const commit = fixture.commit("cr", {
      "a.txt": "x\rdiff --git a/real.txt b/real.txt\n",
      "real.txt": "real\n"
    });

    const patches = await loadCommitFilePatches(fixture.repo, parent, commit);
    expect(patches?.get("a.txt")).toContain("\rdiff --git a/real.txt");
    expect(patches?.get("real.txt")?.match(/diff --git /g)).toHaveLength(1);
  });

  it("keeps both segments of a file that became a symlink", async () => {
    const fixture = stackFixture();
    fixture.git("checkout", "--quiet", "b2");
    const parent = fixture.git("rev-parse", "HEAD");
    rmSync(path.join(fixture.repo, "two.txt"));
    symlinkSync("one.txt", path.join(fixture.repo, "two.txt"));
    const commit = fixture.commit("link");

    const patch = (await loadCommitFilePatches(fixture.repo, parent, commit))?.get(
      "two.txt"
    );
    expect(patch).toContain("deleted file mode");
    expect(patch).toContain("new file mode 120000");
  });
});

describe("pairFromRangePairing", () => {
  it("never pairs a root commit, even when range-diff paired it", async () => {
    const fixture = stackFixture();
    const root = fixture.git("rev-list", "--max-parents=0", "HEAD");
    const replacement = fixture.c2;

    await expect(
      pairFromRangePairing(
        fixture.repo,
        {
          pairs: new Map([[root, replacement]]),
          leftOnly: new Set<string>(),
          rightOnly: new Set([replacement]),
          leftCount: 1,
          rightCount: 1
        },
        {
          commitSha: root,
          oldTipSha: root,
          newTipSha: replacement,
          commitSubject: "base"
        }
      )
    ).resolves.toBeNull();
  });

  it("refuses the tip fallback when a merge left the branch unseen", async () => {
    const fixture = stackFixture();
    const tip = fixture.c3;
    const result = {
      pairs: new Map<string, string>(),
      leftOnly: new Set([tip]),
      rightOnly: new Set([fixture.c2]),
      leftCount: 2,
      rightCount: 1
    };

    await expect(
      pairFromRangePairing(fixture.repo, result, {
        commitSha: tip,
        oldTipSha: tip,
        newTipSha: fixture.c2,
        commitSubject: "c2"
      })
    ).resolves.toBeNull();
  });
});

describe("Git calls spared on the hot path", () => {
  it("skips the shallow check when the caller already knows the answer", async () => {
    const fixture = stackFixture();
    const tip = fixture.git("rev-parse", "b2");
    const spy = vi.spyOn(gitCommand, "gitOutputOrNull");
    const shallowChecks = () =>
      spy.mock.calls.filter(([, args]) => args.includes("--is-shallow-repository"))
        .length;

    const { newC1 } = amendAndRestack(fixture);
    await commitContainment(fixture.repo, fixture.c1, newC1, { shallow: false });
    expect(shallowChecks()).toBe(0);
    await commitContainment(fixture.repo, fixture.c2, tip);
    expect(shallowChecks()).toBe(1);
    spy.mockRestore();
  });

  it("answers a candidate that cannot pair without running Git", async () => {
    const fixture = stackFixture();
    const spy = vi.spyOn(gitCommand, "gitOutputOrNull");

    await expect(
      pairFromRangePairing(
        fixture.repo,
        {
          pairs: new Map<string, string>(),
          leftOnly: new Set([fixture.c3]),
          rightOnly: new Set<string>(),
          leftCount: 1,
          rightCount: 1
        },
        { commitSha: fixture.c2, oldTipSha: fixture.c3, newTipSha: fixture.c1 }
      )
    ).resolves.toBeNull();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
