import { createHash } from "node:crypto";

import {
  buildPatchExcerpt,
  splitTextLines,
  type FeedbackExcerpt
} from "./feedback-excerpt.js";
import type { ReviewCommentSide } from "./index.js";

export const PATCH_IDENTITY_VERSION = "difftray-file-patch-v1";

/**
 * Hashes one file's patch without blob ids and hunk positions, so a restack that
 * only moves the change keeps the same identity. A patch without a hunk (for
 * example a binary change) has no identity.
 */
export function createFilePatchIdentity(patch: string): string | null {
  // Carriage returns stay: they are part of the committed bytes.
  const lines = patch
    .replace(/\n+$/, "")
    .split("\n")
    .filter((line) => !line.startsWith("index "))
    .map((line) => (line.startsWith("@@") ? "@@" : line));
  if (!lines.some((line) => line === "@@")) return null;
  const digest = createHash("sha256").update(lines.join("\n"), "utf8").digest("hex");
  return `${PATCH_IDENTITY_VERSION}:${digest}`;
}

export type LineRange = { readonly start: number; readonly end: number };

export type MatchLineCommentInput = {
  readonly excerpt: FeedbackExcerpt | null;
  readonly lineEnd: number;
  readonly lineStart: number;
  readonly selectable: readonly LineRange[];
  readonly side: ReviewCommentSide;
  /** Full file text of the comment's side in the current diff. */
  readonly sideText: string | undefined;
};

/**
 * Where a line comment sits in the current text: every stored excerpt line,
 * commented and context, must match as one contiguous block, and the moved
 * range must stay selectable. The smallest shift wins; on a tie, the earlier.
 */
export function matchLineComment(
  input: MatchLineCommentInput
): { readonly lineStart: number; readonly lineEnd: number } | null {
  const { excerpt, sideText } = input;
  if (
    excerpt?.kind !== "lines" ||
    excerpt.truncated ||
    excerpt.side !== input.side ||
    sideText === undefined
  )
    return null;
  const block = excerpt.lines;
  const first = block[0];
  if (!first || block.some((line, index) => line.lineNumber !== first.lineNumber + index))
    return null;
  const current = splitTextLines(sideText);
  const ranges = mergeRanges(input.selectable);
  const blockAt = (offset: number) =>
    offset >= 0 &&
    offset + block.length <= current.length &&
    block.every((line, index) => current[offset + index] === line.text);
  const rangeAt = (offset: number) => {
    const delta = offset + 1 - first.lineNumber;
    const lineStart = input.lineStart + delta;
    const lineEnd = input.lineEnd + delta;
    return ranges.some((range) => range.start <= lineStart && lineEnd <= range.end)
      ? { lineStart, lineEnd }
      : null;
  };
  // Search outward from the old position, so the first hit is the smallest shift
  // and, on a tie, the earlier position.
  const origin = first.lineNumber - 1;
  for (
    let shift = 0;
    origin - shift >= 0 || origin + shift < current.length;
    shift += 1
  ) {
    for (const offset of shift === 0 ? [origin] : [origin - shift, origin + shift]) {
      if (!blockAt(offset)) continue;
      const moved = rangeAt(offset);
      if (moved) return moved;
    }
  }
  return null;
}

/** Sorted ranges with overlapping and adjacent ones joined. */
function mergeRanges(ranges: readonly LineRange[]): readonly LineRange[] {
  const merged: { start: number; end: number }[] = [];
  for (const range of [...ranges].sort((left, right) => left.start - right.start)) {
    const last = merged.at(-1);
    if (last && range.start <= last.end + 1) last.end = Math.max(last.end, range.end);
    else merged.push({ start: range.start, end: range.end });
  }
  return merged;
}

export type MatchFileCommentInput = {
  readonly excerpt: FeedbackExcerpt | null;
  /** The file's current patch, or undefined when it is not available. */
  readonly patch: string | undefined;
  /** The caller's verdict that the file's change is unchanged, used without a full excerpt. */
  readonly changeUnchanged: boolean;
};

/**
 * Whether a file comment still applies: its full stored patch excerpt must equal
 * the current one with hunk headers ignored. Without a full excerpt, the caller's
 * changeUnchanged decides.
 */
export function matchFileComment(input: MatchFileCommentInput): boolean {
  const { excerpt } = input;
  if (excerpt?.kind !== "patch" || excerpt.truncated) return input.changeUnchanged;
  const current = buildPatchExcerpt(input.patch ?? "");
  // A complete stored excerpt has at most 40 lines, so a longer patch has changed.
  if (current === null || current.truncated) return false;
  const shape = (lines: readonly string[]) =>
    lines.map((line) => (line.startsWith("@@") ? "@@" : line));
  const stored = shape(excerpt.lines);
  const now = shape(current.lines);
  return (
    stored.length === now.length && stored.every((line, index) => line === now[index])
  );
}
