import { mapWithConcurrency } from "./concurrency.js";
import {
  gitExitCode,
  gitLines,
  gitOutput,
  gitOutputOrNull,
  gitPatchOutput,
  maxPatchBytesPerFile
} from "./git-command.js";

export type CommitContainment = "contained" | "orphaned" | "missing";

const containmentMemoLimit = 5000;
const containmentMemo = new Map<string, Exclude<CommitContainment, "missing">>();

/**
 * Whether a branch tip contains a commit. Takes the tip SHA, not the branch name,
 * so the check and a later pairing see the same tip. Ancestry between two fixed
 * SHAs never changes, so contained and orphaned answers are kept for the process.
 */
export async function commitContainment(
  repoPath: string,
  commitSha: string,
  tipSha: string,
  options: { readonly shallow?: boolean } = {}
): Promise<CommitContainment> {
  const key = `${repoPath}\0${commitSha}\0${tipSha}`;
  const known = containmentMemo.get(key);
  if (known) return known;
  // Asked before merge-base: a shallow clone can report a false "orphaned" that
  // deepening later corrects, so such an answer must not be kept.
  const shallow = options.shallow ?? (await isShallowRepository(repoPath));
  const code = await gitExitCode(repoPath, [
    "merge-base",
    "--is-ancestor",
    commitSha,
    tipSha
  ]);
  if (code !== 0 && code !== 1) return "missing";
  const result = code === 0 ? "contained" : "orphaned";
  if (result === "orphaned" && shallow) return result;
  if (containmentMemo.size >= containmentMemoLimit) containmentMemo.clear();
  containmentMemo.set(key, result);
  return result;
}

async function isShallowRepository(repoPath: string): Promise<boolean> {
  return (
    (await gitOutputOrNull(repoPath, ["rev-parse", "--is-shallow-repository"])) !==
    "false"
  );
}

export type CommitAnchor = { readonly branch: string; readonly tipSha: string };

const anchorGitConcurrency = 8;

/** Every local branch name mapped to its tip SHA. */
export async function listBranchTips(
  repoPath: string
): Promise<ReadonlyMap<string, string>> {
  const output = await gitOutput(repoPath, [
    "for-each-ref",
    "--format=%(refname:lstrip=2)%00%(objectname)",
    "refs/heads"
  ]);
  const tips = new Map<string, string>();
  for (const line of output.split("\n")) {
    const [branch, sha] = line.split("\u0000");
    if (branch && sha) tips.set(branch, sha);
  }
  return tips;
}

/**
 * The branch a commit review belongs to: a branch that points at the commit,
 * otherwise the nearest branch that contains it. Every decision uses one
 * snapshot of branch tips, so the anchor and its tip always agree.
 */
export async function resolveCommitAnchor(
  repoPath: string,
  commitSha: string,
  tips?: ReadonlyMap<string, string>
): Promise<CommitAnchor | null> {
  const branchTips = tips ?? (await listBranchTips(repoPath));
  const head = await gitOutputOrNull(repoPath, ["symbolic-ref", "--quiet", "HEAD"]);
  const checkedOut = head?.startsWith("refs/heads/")
    ? head.slice("refs/heads/".length)
    : undefined;
  const pick = (branches: readonly string[]): string | undefined =>
    checkedOut && branches.includes(checkedOut)
      ? checkedOut
      : [...branches].sort((left, right) => left.localeCompare(right))[0];

  const pointing = [...branchTips].filter(([, sha]) => sha === commitSha).map(([b]) => b);
  const pointingBranch = pick(pointing);
  if (pointingBranch) return { branch: pointingBranch, tipSha: commitSha };

  const entries = [...branchTips];
  const containment = await mapWithConcurrency(entries, anchorGitConcurrency, ([, sha]) =>
    commitContainment(repoPath, commitSha, sha)
  );
  const containing = entries.filter((_, index) => containment[index] === "contained");
  if (containing.length === 0) return null;

  const distances = await mapWithConcurrency(
    containing,
    anchorGitConcurrency,
    async ([, sha]) =>
      Number(await gitOutput(repoPath, ["rev-list", "--count", `${commitSha}..${sha}`]))
  );
  const nearest = Math.min(...distances);
  const branch = pick(
    containing.filter((_, index) => distances[index] === nearest).map(([b]) => b)
  );
  const tipSha = branch === undefined ? undefined : branchTips.get(branch);
  return branch === undefined || tipSha === undefined ? null : { branch, tipSha };
}

/** Largest number of commits that may have left the branch for a pairing to run. */
export const RANGE_DIFF_MAX_COMMITS = 30;
/** How many more first-parent commits than the left side the right side may take. */
export const RANGE_DIFF_SLACK = 10;

export type RangeDiffResult = {
  readonly pairs: ReadonlyMap<string, string>;
  readonly leftOnly: ReadonlySet<string>;
  readonly rightOnly: ReadonlySet<string>;
};

export type RangePairing = RangeDiffResult & {
  readonly leftCount: number;
  readonly rightCount: number;
};

export type RewrittenCommitInput = {
  readonly commitSha: string;
  readonly commitSubject?: string;
  readonly oldTipSha: string;
  readonly newTipSha: string;
};

const rangeDiffLine =
  /^\s*(?:\d+|-):\s+([0-9a-f]{40}|-{40})\s+([=!<>])\s+(?:\d+|-):\s+([0-9a-f]{40}|-{40})/;

/** Reads `git range-diff -s --no-abbrev` output; lines that do not match are ignored. */
export function parseRangeDiff(output: string): RangeDiffResult {
  const pairs = new Map<string, string>();
  const leftOnly = new Set<string>();
  const rightOnly = new Set<string>();
  for (const line of output.split("\n")) {
    const match = rangeDiffLine.exec(line);
    if (!match) continue;
    const [, left, kind, right] = match;
    if (!left || !right) continue;
    if (kind === "=" || kind === "!") pairs.set(left, right);
    else if (kind === "<") leftOnly.add(left);
    else if (kind === ">") rightOnly.add(right);
  }
  return { pairs, leftOnly, rightOnly };
}

/**
 * Runs range-diff between the commits that left the branch and the top
 * first-parent commits of the new tip. The right side stops at the first merge,
 * so a merged side branch of main never enters the range.
 */
export async function loadRangePairing(
  repoPath: string,
  oldTipSha: string,
  newTipSha: string
): Promise<RangePairing | null> {
  const leftCount = Number(
    await gitOutputOrNull(repoPath, [
      "rev-list",
      "--count",
      `--max-count=${String(RANGE_DIFF_MAX_COMMITS + 1)}`,
      `${newTipSha}..${oldTipSha}`
    ])
  );
  if (
    !Number.isInteger(leftCount) ||
    leftCount === 0 ||
    leftCount > RANGE_DIFF_MAX_COMMITS
  )
    return null;
  const rightCount = Number(
    await gitOutputOrNull(repoPath, [
      "rev-list",
      "--count",
      "--first-parent",
      `--max-count=${String(leftCount + RANGE_DIFF_SLACK)}`,
      `${oldTipSha}..${newTipSha}`
    ])
  );
  if (!Number.isInteger(rightCount) || rightCount === 0) return null;
  const k = Math.min(rightCount, leftCount + RANGE_DIFF_SLACK);
  const walk = await gitLines(repoPath, [
    "rev-list",
    "--first-parent",
    "--parents",
    `--max-count=${String(k)}`,
    newTipSha
  ]);
  let rightBase: string | undefined;
  for (const line of walk) {
    const [sha, ...parents] = line.split(" ");
    if (parents.length >= 2) {
      rightBase = sha;
      break;
    }
  }
  if (rightBase === undefined) {
    const last = walk.at(-1)?.split(" ") ?? [];
    rightBase = last[1];
    if (rightBase === undefined) return null;
  }
  const output = await gitOutputOrNull(repoPath, [
    "range-diff",
    "-s",
    "--no-color",
    "--no-abbrev",
    `${newTipSha}..${oldTipSha}`,
    `${rightBase}..${newTipSha}`
  ]);
  if (output === null) return null;
  return { ...parseRangeDiff(output), leftCount, rightCount };
}

/** Looks the reviewed commit up in a range-diff result, with the replaced-tip fallback. */
export async function pairFromRangePairing(
  repoPath: string,
  result: RangePairing,
  input: RewrittenCommitInput
): Promise<string | null> {
  // Merges are invisible to range-diff and a root has no base, so neither carries.
  // The parent check runs only on a path that would return a pairing.
  const isPlainCommit = async () => (await parentCount(repoPath, input.commitSha)) === 1;
  const paired = result.pairs.get(input.commitSha);
  if (paired) return (await isPlainCommit()) ? paired : null;
  if (
    input.commitSha !== input.oldTipSha ||
    result.leftOnly.size !== 1 ||
    !result.leftOnly.has(input.commitSha) ||
    // range-diff leaves merges out; a merge that left the branch must not hide here.
    result.pairs.size + result.leftOnly.size !== result.leftCount ||
    !result.rightOnly.has(input.newTipSha) ||
    !(await isPlainCommit()) ||
    (await parentCount(repoPath, input.newTipSha)) !== 1
  )
    return null;
  const subject = await gitOutputOrNull(repoPath, [
    "show",
    "-s",
    "--format=%s",
    input.newTipSha
  ]);
  return subject !== null && subject === input.commitSubject ? input.newTipSha : null;
}

/** The rewrite of an orphaned commit between two tips of its branch, or null. */
export async function pairRewrittenCommit(
  repoPath: string,
  input: RewrittenCommitInput
): Promise<string | null> {
  const result = await loadRangePairing(repoPath, input.oldTipSha, input.newTipSha);
  return result ? pairFromRangePairing(repoPath, result, input) : null;
}

/** The number of parents of a commit, or null when it does not resolve. */
async function parentCount(repoPath: string, sha: string): Promise<number | null> {
  const line = await gitOutputOrNull(repoPath, ["rev-list", "--parents", "-n", "1", sha]);
  return line === null ? null : line.split(" ").length - 1;
}

const filePatchArgs = ["diff-tree", "-p", "--no-color", "--no-ext-diff", "-M"] as const;

/**
 * Every file patch of a commit, keyed by new path, from one diff-tree call.
 * Returns null when the whole commit is over the patch cap. Paths Git quotes in
 * patch headers are left out; read those with loadCommitFilePatch.
 */
export async function loadCommitFilePatches(
  repoPath: string,
  parentSha: string,
  commitSha: string
): Promise<ReadonlyMap<string, string> | null> {
  const output = await gitPatchOutput(repoPath, [...filePatchArgs, parentSha, commitSha]);
  if (output === undefined || Buffer.byteLength(output) > maxPatchBytesPerFile)
    return null;
  const patches = new Map<string, string>();
  // Split only after a newline: a bare carriage return inside a hunk line is content.
  for (const segment of output.split(/(?<=\n)(?=diff --git )/)) {
    const path = patchSegmentPath(segment);
    // A type change (file to symlink) prints two segments for one path; keep both.
    if (path !== null) patches.set(path, (patches.get(path) ?? "") + segment);
  }
  return patches;
}

/** One file's patch of a commit, or null when it is over the patch cap. */
export async function loadCommitFilePatch(
  repoPath: string,
  parentSha: string,
  commitSha: string,
  path: string,
  previousPath?: string
): Promise<string | null> {
  const paths = [
    ...(previousPath === undefined ? [] : [`:(literal)${previousPath}`]),
    `:(literal)${path}`
  ];
  const output = await gitPatchOutput(repoPath, [
    ...filePatchArgs,
    parentSha,
    commitSha,
    "--",
    ...paths
  ]);
  return output === undefined || Buffer.byteLength(output) > maxPatchBytesPerFile
    ? null
    : output;
}

function patchSegmentPath(segment: string): string | null {
  const segmentLines = segment.split("\n");
  const header = segmentLines[0] ?? "";
  if (!header.startsWith("diff --git ") || header.includes('"')) return null;
  // Only the extended header names paths; hunk lines can contain any text.
  const firstHunk = segmentLines.findIndex((line) => line.startsWith("@@"));
  const headerLines = firstHunk < 0 ? segmentLines : segmentLines.slice(0, firstHunk);
  const renamed = headerLines.find((line) => line.startsWith("rename to "));
  if (renamed) return renamed.slice("rename to ".length);
  const added = headerLines.find((line) => line.startsWith("+++ b/"));
  if (added) return added.slice("+++ b/".length).replace(/\t$/, "");
  const marker = header.lastIndexOf(" b/");
  return marker < 0 ? null : header.slice(marker + " b/".length);
}
