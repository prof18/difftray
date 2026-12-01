import type { MarkdownBlock, MarkdownDocument } from "./markdown-blocks.js";
import { patchLineRanges, type PatchLineRanges } from "./patch-line-ranges.js";

export type MarkdownMarks =
  | { readonly change: "added" | "removed"; readonly kind: "all" }
  | {
      readonly kind: "patch";
      readonly oldText: string | undefined;
      readonly ranges: PatchLineRanges;
    };

export type MarkdownChange = "added" | "removed";

export type MarkdownEntry = {
  readonly block: MarkdownBlock;
  readonly change: MarkdownChange | null;
  readonly side: "new" | "old";
};

export function markdownMarksFor(input: {
  readonly oldText: string | undefined;
  readonly patch: string;
  readonly status: string;
}): MarkdownMarks {
  if (input.status === "added") return { change: "added", kind: "all" };
  if (input.status === "deleted") return { change: "removed", kind: "all" };
  return { kind: "patch", oldText: input.oldText, ranges: patchLineRanges(input.patch) };
}

export function interleaveMarkdownBlocks(
  document: MarkdownDocument,
  oldDocument: MarkdownDocument | undefined,
  marks: MarkdownMarks | undefined
): MarkdownEntry[] {
  if (marks === undefined) {
    return document.blocks.map((block) => ({ block, change: null, side: "new" }));
  }
  if (marks.kind === "all") {
    const side = marks.change === "removed" ? "old" : "new";
    return document.blocks.map((block) => ({ block, change: marks.change, side }));
  }

  const { added, removed } = marks.ranges;
  const blocks = document.blocks;

  // Blocks and ranges are both in ascending line order, so every scan below
  // only moves forward and the whole interleave stays linear.
  const newEntries: MarkdownEntry[] = [];
  let addedIndex = 0;
  for (const block of blocks) {
    let range = added[addedIndex];
    while (range !== undefined && range.end < block.lineStart) {
      addedIndex += 1;
      range = added[addedIndex];
    }
    const change = range !== undefined && range.start <= block.lineEnd ? "added" : null;
    newEntries.push({ block, change, side: "new" });
  }
  if (oldDocument === undefined) return newEntries;

  const removedEntries: { readonly entry: MarkdownEntry; readonly position: number }[] =
    [];
  let removedIndex = 0;
  let position = 0;
  for (const block of oldDocument.blocks) {
    let range = removed[removedIndex];
    while (range !== undefined && range.end < block.lineStart) {
      removedIndex += 1;
      range = removed[removedIndex];
    }
    if (range === undefined || range.start > block.lineEnd) continue;
    while (
      position < blocks.length &&
      (blocks[position]?.lineEnd ?? 0) < range.newAnchor
    ) {
      position += 1;
    }
    removedEntries.push({ entry: { block, change: "removed", side: "old" }, position });
  }

  const entries: MarkdownEntry[] = [];
  let next = 0;
  const flushRemovedBefore = (index: number): void => {
    for (
      let pending = removedEntries[next];
      pending !== undefined && pending.position <= index;
    ) {
      entries.push(pending.entry);
      next += 1;
      pending = removedEntries[next];
    }
  };
  newEntries.forEach((entry, index) => {
    flushRemovedBefore(index);
    entries.push(entry);
  });
  flushRemovedBefore(newEntries.length);
  return entries;
}
