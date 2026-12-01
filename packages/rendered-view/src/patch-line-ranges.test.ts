import { describe, expect, it } from "vitest";

import { patchLineRanges, rangeIntersects } from "./patch-line-ranges.js";

describe("patchLineRanges", () => {
  it("returns no ranges for an empty patch", () => {
    expect(patchLineRanges("")).toEqual({ added: [], removed: [] });
  });

  it("reads one hunk", () => {
    const patch = ["@@ -1,3 +1,4 @@", " a", "-b", "+B", "+C", " d"].join("\n");
    expect(patchLineRanges(patch)).toEqual({
      added: [{ end: 3, start: 2 }],
      removed: [{ end: 2, newAnchor: 2, start: 2 }]
    });
  });

  it("returns one range per run, in ascending order, across hunks", () => {
    const patch = [
      "@@ -1,3 +1,3 @@",
      " a",
      "-b",
      "+B",
      " c",
      "@@ -10,4 +10,5 @@",
      " j",
      "-k",
      "-l",
      "+K",
      "+L",
      "+M",
      " m"
    ].join("\n");
    expect(patchLineRanges(patch)).toEqual({
      added: [
        { end: 2, start: 2 },
        { end: 13, start: 11 }
      ],
      removed: [
        { end: 2, newAnchor: 2, start: 2 },
        { end: 12, newAnchor: 11, start: 11 }
      ]
    });
  });

  it("ignores the file header lines before the first hunk", () => {
    const patch = ["--- a/x.md", "+++ b/x.md", "@@ -1 +1 @@", "-a", "+b"].join("\n");
    expect(patchLineRanges(patch)).toEqual({
      added: [{ end: 1, start: 1 }],
      removed: [{ end: 1, newAnchor: 1, start: 1 }]
    });
  });

  it("counts header-like lines inside a hunk as changes", () => {
    const patch = ["@@ -1,2 +1,2 @@", "--- title", " a", "+++ title"].join("\n");
    expect(patchLineRanges(patch)).toEqual({
      added: [{ end: 2, start: 2 }],
      removed: [{ end: 1, newAnchor: 1, start: 1 }]
    });
  });

  it("ignores the no-newline marker", () => {
    const patch = [
      "@@ -1,2 +1,2 @@",
      " a",
      "-b",
      "\\ No newline at end of file",
      "+B",
      "\\ No newline at end of file"
    ].join("\n");
    expect(patchLineRanges(patch)).toEqual({
      added: [{ end: 2, start: 2 }],
      removed: [{ end: 2, newAnchor: 2, start: 2 }]
    });
  });

  it("reads a hunk header without counts as one line on each side", () => {
    const patch = ["@@ -1 +1 @@", "-a", "+b", "@@ -5 +5 @@", "-e", "+f"].join("\n");
    expect(patchLineRanges(patch).added).toEqual([
      { end: 1, start: 1 },
      { end: 5, start: 5 }
    ]);
  });

  it("anchors a pure removal on the line after it", () => {
    const patch = ["@@ -3,2 +2,0 @@", "-x", "-y"].join("\n");
    expect(patchLineRanges(patch)).toEqual({
      added: [],
      removed: [{ end: 4, newAnchor: 3, start: 3 }]
    });
  });
});

describe("rangeIntersects", () => {
  it("checks inclusive overlap", () => {
    expect(rangeIntersects([{ end: 3, start: 2 }], 3, 5)).toBe(true);
    expect(rangeIntersects([{ end: 3, start: 2 }], 4, 5)).toBe(false);
    expect(rangeIntersects([], 1, 5)).toBe(false);
  });
});
