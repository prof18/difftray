import type { MarkdownBlock } from "./markdown-blocks.js";
import { addedLineRanges, type LineRange } from "./patch-line-ranges.js";

/** The lines to mark as added; in a whole new or deleted file a mark says nothing. */
export function markdownAddedRanges(input: {
  readonly patch: string;
  readonly status: string;
}): readonly LineRange[] {
  if (input.status === "added" || input.status === "deleted") return [];
  return addedLineRanges(input.patch);
}

/** The blocks that hold an added line. */
export function addedBlocks(
  blocks: readonly MarkdownBlock[],
  ranges: readonly LineRange[]
): ReadonlySet<MarkdownBlock> {
  const marked = new Set<MarkdownBlock>();
  // Blocks and ranges are both in ascending line order, so the scan only moves forward.
  let index = 0;
  for (const block of blocks) {
    let range = ranges[index];
    while (range !== undefined && range.end < block.lineStart) {
      index += 1;
      range = ranges[index];
    }
    if (range !== undefined && range.start <= block.lineEnd) marked.add(block);
  }
  return marked;
}
