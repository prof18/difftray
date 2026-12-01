import { describe, expect, it } from "vitest";

import { parseMarkdown, type MarkdownDocument } from "./markdown-blocks.js";
import {
  interleaveMarkdownBlocks,
  markdownMarksFor,
  type MarkdownMarks
} from "./markdown-diff.js";
import { patchLineRanges } from "./patch-line-ranges.js";

const NEW = "# Title\n\nFirst paragraph\nsecond line\n\n- one\n- two\n";
const OLD = "# Title\n\nOld paragraph\n\n- one\n- two\n";
const RANGES = {
  added: [{ end: 4, start: 3 }],
  removed: [{ end: 3, newAnchor: 3, start: 3 }]
};

function summary(entries: ReturnType<typeof interleaveMarkdownBlocks>) {
  return entries.map((entry) => ({
    change: entry.change,
    lines: [entry.block.lineStart, entry.block.lineEnd],
    side: entry.side,
    type: entry.block.node.type
  }));
}

describe("markdownMarksFor", () => {
  it("marks every block of an added or deleted file", () => {
    expect(markdownMarksFor({ oldText: undefined, patch: "", status: "added" })).toEqual({
      change: "added",
      kind: "all"
    });
    expect(markdownMarksFor({ oldText: OLD, patch: "", status: "deleted" })).toEqual({
      change: "removed",
      kind: "all"
    });
  });

  it("reads the patch of any other file", () => {
    const patch = ["@@ -1,3 +1,4 @@", " a", "-b", "+B", "+C", " d"].join("\n");
    expect(markdownMarksFor({ oldText: OLD, patch, status: "modified" })).toEqual({
      kind: "patch",
      oldText: OLD,
      ranges: patchLineRanges(patch)
    });
  });
});

describe("interleaveMarkdownBlocks", () => {
  const marks: MarkdownMarks = { kind: "patch", oldText: OLD, ranges: RANGES };

  it("places removed old blocks before the block at their anchor", () => {
    expect(
      summary(interleaveMarkdownBlocks(parseMarkdown(NEW), parseMarkdown(OLD), marks))
    ).toEqual([
      { change: null, lines: [1, 1], side: "new", type: "heading" },
      { change: "removed", lines: [3, 3], side: "old", type: "paragraph" },
      { change: "added", lines: [3, 4], side: "new", type: "paragraph" },
      { change: null, lines: [6, 6], side: "new", type: "listItem" },
      { change: null, lines: [7, 7], side: "new", type: "listItem" }
    ]);
  });

  it("places a removed block after the last block when no block reaches its anchor", () => {
    const late: MarkdownMarks = {
      kind: "patch",
      oldText: OLD,
      ranges: { added: [], removed: [{ end: 3, newAnchor: 99, start: 3 }] }
    };
    const entries = interleaveMarkdownBlocks(
      parseMarkdown(NEW),
      parseMarkdown(OLD),
      late
    );
    expect(entries.at(-1)?.side).toBe("old");
    expect(entries.at(-1)?.change).toBe("removed");
  });

  it("shows no removed block without old text", () => {
    const noOld: MarkdownMarks = { kind: "patch", oldText: undefined, ranges: RANGES };
    const entries = interleaveMarkdownBlocks(parseMarkdown(NEW), undefined, noOld);
    expect(entries.every((entry) => entry.side === "new")).toBe(true);
    expect(entries).toHaveLength(4);
  });

  it("marks every block for an added or deleted file", () => {
    const added = interleaveMarkdownBlocks(parseMarkdown(NEW), undefined, {
      change: "added",
      kind: "all"
    });
    expect(added.every((entry) => entry.side === "new" && entry.change === "added")).toBe(
      true
    );
    const removed = interleaveMarkdownBlocks(parseMarkdown(OLD), undefined, {
      change: "removed",
      kind: "all"
    });
    expect(
      removed.every((entry) => entry.side === "old" && entry.change === "removed")
    ).toBe(true);
  });

  it("handles a very large removed group", () => {
    const count = 200_000;
    const entries = interleaveMarkdownBlocks(
      syntheticDocument(1),
      syntheticDocument(count),
      {
        kind: "patch",
        oldText: "",
        ranges: {
          added: [{ end: 1, start: 1 }],
          removed: [{ end: count, newAnchor: 1, start: 1 }]
        }
      }
    );
    expect(entries).toHaveLength(count + 1);
    expect(entries.at(-1)?.side).toBe("new");
  });

  it("interleaves many alternating changes in linear time", () => {
    const count = 50_000;
    const added = Array.from({ length: count }, (_, index) => ({
      end: index * 2 + 1,
      start: index * 2 + 1
    }));
    const removed = added.map((range) => ({ ...range, newAnchor: range.start }));
    const started = performance.now();
    const entries = interleaveMarkdownBlocks(
      syntheticDocument(count * 2),
      syntheticDocument(count * 2),
      { kind: "patch", oldText: "", ranges: { added, removed } }
    );
    expect(performance.now() - started).toBeLessThan(1000);
    expect(entries).toHaveLength(count * 3);
    expect(entries.slice(0, 4).map((entry) => [entry.side, entry.change])).toEqual([
      ["old", "removed"],
      ["new", "added"],
      ["new", null],
      ["old", "removed"]
    ]);
  });
});

/** One single-line paragraph block per line, without parsing. */
function syntheticDocument(lines: number): MarkdownDocument {
  return {
    blocks: Array.from({ length: lines }, (_, index) => ({
      lineEnd: index + 1,
      lineStart: index + 1,
      node: { children: [], type: "paragraph" as const }
    })),
    definitions: new Map()
  };
}
