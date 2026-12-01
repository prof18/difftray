import { describe, expect, it, vi } from "vitest";

import {
  createDiffsRenderModel,
  resolveWhitespaceDisplay,
  selectableReviewLineRanges
} from "./review-diff-model.js";

const base = { diffHash: "hash", filePath: "file.txt", status: "modified" as const };
const patch = (...hunks: string[]) =>
  ["--- a/file.txt", "+++ b/file.txt", ...hunks, ""].join("\n");

describe("selectableReviewLineRanges", () => {
  it("includes full source lines outside the changed hunk for context expansion", () => {
    const oldText = Array.from({ length: 100 }, (_, i) => `line ${i}`).join("\n") + "\n";
    const newText = oldText.replace("line 50\n", "changed\n");
    const model = createDiffsRenderModel({ ...base, oldText, newText, patch: "" });
    expect(model.kind).toBe("diff");
    expect(selectableReviewLineRanges(model)).toEqual({
      additions: [{ start: 1, end: 100 }],
      deletions: [{ start: 1, end: 100 }]
    });
  });

  it("uses source hunk positions rather than compact partial line indices and merges adjacent intervals", () => {
    const model = createDiffsRenderModel({
      ...base,
      patch: patch(
        "@@ -20,2 +30,2 @@",
        " same",
        "-old",
        "+new",
        "@@ -22 +32 @@",
        "-old2",
        "+new2",
        "@@ -50 +60 @@",
        "-old3",
        "+new3"
      )
    });
    expect(selectableReviewLineRanges(model)).toEqual({
      additions: [
        { start: 30, end: 32 },
        { start: 60, end: 60 }
      ],
      deletions: [
        { start: 20, end: 22 },
        { start: 50, end: 50 }
      ]
    });
  });

  it.each(["text", "text\n", "text\r\n"])("counts a newline ending once: %j", (text) => {
    const model = createDiffsRenderModel({
      ...base,
      oldText: text,
      newText: text,
      patch: ""
    });
    expect(selectableReviewLineRanges(model)).toEqual({
      additions: [{ start: 1, end: 1 }],
      deletions: [{ start: 1, end: 1 }]
    });
  });

  it("omits empty full sides", () => {
    const model = createDiffsRenderModel({
      ...base,
      status: "added",
      newText: "new\n",
      patch: ""
    });
    expect(selectableReviewLineRanges(model)).toEqual({
      additions: [{ start: 1, end: 1 }],
      deletions: []
    });
    expect(
      selectableReviewLineRanges(
        createDiffsRenderModel({ ...base, oldText: "", newText: "", patch: "" })
      )
    ).toEqual({ additions: [], deletions: [] });
  });

  it("omits zero-count partial hunk sides", () => {
    const model = createDiffsRenderModel({
      ...base,
      patch: patch("@@ -20,0 +21,2 @@", "+one", "+two")
    });
    expect(selectableReviewLineRanges(model)).toEqual({
      additions: [{ start: 21, end: 22 }],
      deletions: []
    });
  });

  it("returns no ranges for fallback models", () => {
    expect(
      selectableReviewLineRanges(
        createDiffsRenderModel({ ...base, patch: "Binary file changed (20 bytes)" })
      )
    ).toEqual({ additions: [], deletions: [] });
  });
});

const oldText = "if (x) {\nfoo();\n}\n";
const reindented = "if (x) {\n    foo();\n}\n";
const mixed = "if (x) {\n    foo();\n  bar();\n}\n";

describe("createDiffsRenderModel with ignoreWhitespace", () => {
  it("keeps the canonical diff when the option is absent", () => {
    const model = createDiffsRenderModel({
      ...base,
      oldText,
      newText: reindented,
      patch: ""
    });
    expect(model.kind).toBe("diff");
    if (model.kind !== "diff") return;
    expect(model.fileDiff.cacheKey).toBe("hash");
    expect(model.whitespaceIgnored).toBeUndefined();
    expect(model.fileDiff.hunks).toHaveLength(1);
  });

  it("returns the whitespace-only empty state", () => {
    const model = createDiffsRenderModel({
      ...base,
      ignoreWhitespace: true,
      oldText,
      newText: reindented,
      patch: ""
    });
    expect(model).toEqual({
      detail: "",
      hint: "Turn off ignoring whitespace to see these changes.",
      kind: "fallback",
      title: "Only whitespace changed",
      whitespaceOnly: true
    });
  });

  it("turns re-indented lines into context and keeps real changes", () => {
    const model = createDiffsRenderModel({
      ...base,
      ignoreWhitespace: true,
      oldText,
      newText: mixed,
      patch: ""
    });
    expect(model.kind).toBe("diff");
    if (model.kind !== "diff") return;
    expect(model.whitespaceIgnored).toBe(true);
    expect(model.fileDiff.cacheKey).toBe("hash:ignore-whitespace");
    expect(model.fileDiff.hunks.map((h) => [h.additionLines, h.deletionLines])).toEqual([
      [1, 0]
    ]);
    expect(model.fileDiff.additionLines[1]).toBe("    foo();\n");
  });

  it("does not report identical snapshots as whitespace-only", () => {
    const model = createDiffsRenderModel({
      ...base,
      ignoreWhitespace: true,
      oldText,
      newText: oldText,
      patch: "",
      status: "renamed"
    });
    expect(model.kind).toBe("diff");
  });

  it("ignores the option on the patch path", () => {
    const model = createDiffsRenderModel({
      ...base,
      ignoreWhitespace: true,
      patch: patch("@@ -1 +1 @@", "-foo();", "+    foo();")
    });
    expect(model.kind).toBe("diff");
    if (model.kind !== "diff") return;
    expect(model.whitespaceIgnored).toBeUndefined();
    expect(model.fileDiff.cacheKey).toBe("hash");
  });
});

describe("resolveWhitespaceDisplay", () => {
  const longOld = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`).join("\n") + "\n";
  const longNew = longOld
    .replace("line 5\n", "  line 5\n") // whitespace-only, far from the real change
    .replace("line 30\n", "changed 30\n"); // the real change
  const canonical = () =>
    createDiffsRenderModel({ ...base, oldText: longOld, newText: longNew, patch: "" });
  const ignored = createDiffsRenderModel({
    ...base,
    ignoreWhitespace: true,
    oldText: longOld,
    newText: longNew,
    patch: ""
  });

  it("keeps the ignored model without anchors", () => {
    const thunk = vi.fn(canonical);
    const display = resolveWhitespaceDisplay({ anchors: [], canonical: thunk, ignored });
    expect(display.model).toBe(ignored);
    expect(display.notice).toBeUndefined();
    expect(thunk).not.toHaveBeenCalled();
  });

  it("keeps the ignored model when every anchor is inside a hunk", () => {
    const thunk = vi.fn(canonical);
    const display = resolveWhitespaceDisplay({
      anchors: [{ lineNumber: 30, side: "additions" }],
      canonical: thunk,
      ignored
    });
    expect(display.model).toBe(ignored);
    expect(display.notice).toBeUndefined();
    expect(thunk).not.toHaveBeenCalled();
  });

  it("falls back to the canonical diff for an addition anchor outside every hunk", () => {
    const display = resolveWhitespaceDisplay({
      anchors: [{ lineNumber: 5, side: "additions" }],
      canonical,
      ignored
    });
    expect(display.notice).toBe("comments");
    expect(display.model.kind).toBe("diff");
    if (display.model.kind !== "diff") return;
    expect(display.model.whitespaceIgnored).toBeUndefined();
    expect(display.model.fileDiff.cacheKey).toBe("hash");
  });

  it("falls back to the canonical diff for a deletion anchor outside every hunk", () => {
    const display = resolveWhitespaceDisplay({
      anchors: [{ lineNumber: 5, side: "deletions" }],
      canonical,
      ignored
    });
    expect(display.notice).toBe("comments");
  });

  it("keeps the ignored model when the canonical diff would not show the anchor either", () => {
    // Line 20 is unchanged and far from both changes, e.g. a comment on an expanded gap.
    const display = resolveWhitespaceDisplay({
      anchors: [{ lineNumber: 20, side: "additions" }],
      canonical,
      ignored
    });
    expect(display.model).toBe(ignored);
    expect(display.notice).toBeUndefined();
  });

  it("falls back to the canonical diff when a range starts on a whitespace-only line", () => {
    // Lines 22-25 are re-indented next to the real change on line 30, so the canonical
    // diff has one hunk and the ignored diff only shows lines 27-33.
    const rangeNew = longOld
      .replace(/line (2[2-5])\n/g, "  line $1\n")
      .replace("line 30\n", "changed 30\n");
    const rangeIgnored = createDiffsRenderModel({
      ...base,
      ignoreWhitespace: true,
      oldText: longOld,
      newText: rangeNew,
      patch: ""
    });
    const rangeCanonical = () =>
      createDiffsRenderModel({ ...base, oldText: longOld, newText: rangeNew, patch: "" });

    const display = resolveWhitespaceDisplay({
      anchors: [{ lineNumber: 30, lineStart: 22, side: "additions" }],
      canonical: rangeCanonical,
      ignored: rangeIgnored
    });

    expect(display.notice).toBe("comments");
    expect(display.model).not.toBe(rangeIgnored);
  });

  it("falls back to the canonical diff for a range whose ends only changed whitespace", () => {
    // Lines 5 and 35 are re-indented and nothing else changed, so the ignored model is
    // the empty state and the canonical diff shows both ends but not the middle.
    const endsNew = longOld
      .replace("line 5\n", "  line 5\n")
      .replace("line 35\n", "  line 35\n");
    const endsIgnored = createDiffsRenderModel({
      ...base,
      ignoreWhitespace: true,
      oldText: longOld,
      newText: endsNew,
      patch: ""
    });
    const endsCanonical = () =>
      createDiffsRenderModel({ ...base, oldText: longOld, newText: endsNew, patch: "" });

    const display = resolveWhitespaceDisplay({
      anchors: [{ lineNumber: 35, lineStart: 5, side: "additions" }],
      canonical: endsCanonical,
      ignored: endsIgnored
    });

    expect(display.notice).toBe("comments");
    expect(display.model.kind).toBe("diff");
  });

  it("keeps the ignored model when the canonical diff hides the same range lines", () => {
    // Lines 15-26 are unchanged, so both diffs collapse them; only line 30 changed.
    const display = resolveWhitespaceDisplay({
      anchors: [{ lineNumber: 30, lineStart: 15, side: "additions" }],
      canonical,
      ignored
    });

    expect(display.model).toBe(ignored);
    expect(display.notice).toBeUndefined();
  });

  it("keeps the whitespace-only state without anchors and falls back with one", () => {
    const wsOnly = createDiffsRenderModel({
      ...base,
      ignoreWhitespace: true,
      oldText,
      newText: reindented,
      patch: ""
    });
    const wsCanonical = () =>
      createDiffsRenderModel({ ...base, oldText, newText: reindented, patch: "" });
    expect(
      resolveWhitespaceDisplay({ anchors: [], canonical: wsCanonical, ignored: wsOnly })
    ).toEqual({ model: wsOnly });
    const display = resolveWhitespaceDisplay({
      anchors: [{ lineNumber: 2, side: "additions" }],
      canonical: wsCanonical,
      ignored: wsOnly
    });
    expect(display.notice).toBe("comments");
    expect(display.model.kind).toBe("diff");
  });

  it("marks a patch-only model as partial", () => {
    const thunk = vi.fn(canonical);
    const patchOnly = createDiffsRenderModel({
      ...base,
      ignoreWhitespace: true,
      patch: patch("@@ -1 +1 @@", "-foo();", "+    foo();")
    });
    const display = resolveWhitespaceDisplay({
      anchors: [],
      canonical: thunk,
      ignored: patchOnly
    });
    expect(display).toEqual({ model: patchOnly, notice: "partial" });
    expect(thunk).not.toHaveBeenCalled();
  });

  it("keeps a binary fallback without a notice", () => {
    const thunk = vi.fn(canonical);
    const binary = createDiffsRenderModel({
      ...base,
      ignoreWhitespace: true,
      patch: "Binary file changed (20 bytes)"
    });
    const display = resolveWhitespaceDisplay({
      anchors: [{ lineNumber: 1, side: "additions" }],
      canonical: thunk,
      ignored: binary
    });
    expect(display).toEqual({ model: binary });
    expect(thunk).not.toHaveBeenCalled();
  });
});

describe("bounded since-review parse", () => {
  function unrelatedText(seed: number): string {
    let s = seed;
    const lines: string[] = [];
    for (let index = 0; index < 5_000; index += 1) {
      s = (s * 1103515245 + 12345) & 0x7fffffff;
      lines.push(`line ${String(s % 1000000)}`);
    }
    return `${lines.join("\n")}\n`;
  }

  it("falls back when the parse hits the time bound", () => {
    const startedAt = performance.now();
    const model = createDiffsRenderModel({
      ...base,
      newText: unrelatedText(2),
      oldText: unrelatedText(1),
      parseTimeoutMs: 200,
      patch: ""
    });

    expect(model.kind).toBe("fallback");
    expect(performance.now() - startedAt).toBeLessThan(2_000);
  });

  it("parses small texts with and without the bound", () => {
    const small = { ...base, newText: "b\n", oldText: "a\n", patch: "" };

    expect(createDiffsRenderModel({ ...small, parseTimeoutMs: 200 }).kind).toBe("diff");
    expect(createDiffsRenderModel(small).kind).toBe("diff");
  });
});
