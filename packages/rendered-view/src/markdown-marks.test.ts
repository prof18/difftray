import { describe, expect, it } from "vitest";

import { parseMarkdown, type MarkdownBlock } from "./markdown-blocks.js";
import { addedBlocks, markdownAddedRanges } from "./markdown-marks.js";

const TEXT = "# Title\n\nFirst paragraph\nsecond line\n\n- one\n- two\n";
const PATCH = ["@@ -1,3 +1,4 @@", " a", "-b", "+B", "+C", " d"].join("\n");

describe("markdownAddedRanges", () => {
  it("reads the added lines of a changed file", () => {
    expect(markdownAddedRanges({ patch: PATCH, status: "modified" })).toEqual([
      { end: 3, start: 2 }
    ]);
  });

  it("marks nothing in an added or deleted file", () => {
    expect(markdownAddedRanges({ patch: PATCH, status: "added" })).toEqual([]);
    expect(markdownAddedRanges({ patch: PATCH, status: "deleted" })).toEqual([]);
  });
});

describe("addedBlocks", () => {
  const { blocks } = parseMarkdown(TEXT);
  const lines = (ranges: Parameters<typeof addedBlocks>[1]) =>
    [...addedBlocks(blocks, ranges)].map((block) => block.lineStart);

  it("returns the blocks that hold an added line", () => {
    expect(lines([{ end: 4, start: 4 }])).toEqual([3]);
    expect(lines([{ end: 6, start: 4 }])).toEqual([3, 6]);
  });

  it("ignores added lines between blocks", () => {
    expect(lines([{ end: 5, start: 5 }])).toEqual([]);
    expect(lines([])).toEqual([]);
  });

  it("marks many alternating changes in linear time", () => {
    const count = 50_000;
    const many: MarkdownBlock[] = Array.from({ length: count * 2 }, (_, index) => ({
      lineEnd: index + 1,
      lineStart: index + 1,
      node: { children: [], type: "paragraph" as const }
    }));
    const ranges = Array.from({ length: count }, (_, index) => ({
      end: index * 2 + 1,
      start: index * 2 + 1
    }));
    const started = performance.now();
    const marked = addedBlocks(many, ranges);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(marked.size).toBe(count);
  });
});
