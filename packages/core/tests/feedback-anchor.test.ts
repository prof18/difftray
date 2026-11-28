import { describe, expect, it } from "vitest";

import {
  EXCERPT_MAX_LINES,
  PATCH_IDENTITY_VERSION,
  buildLineExcerpt,
  buildPatchExcerpt,
  createFilePatchIdentity,
  matchFileComment,
  matchLineComment
} from "../src/index.js";

const patch = (indexLine: string, hunkHeader: string, added: string): string =>
  [
    "diff --git a/f.txt b/f.txt",
    indexLine,
    "--- a/f.txt",
    "+++ b/f.txt",
    hunkHeader,
    " context",
    `+${added}`,
    " more context",
    ""
  ].join("\n");

describe("createFilePatchIdentity", () => {
  it("ignores index lines, hunk numbers and hunk function context", () => {
    const before = patch("index 1111111..2222222 100644", "@@ -1,2 +1,3 @@", "added");
    const after = patch(
      "index 3333333..4444444 100644",
      "@@ -40,2 +41,3 @@ function main() {",
      "added"
    );

    expect(createFilePatchIdentity(before)).toBe(createFilePatchIdentity(after));
  });

  it("changes when an added line changes", () => {
    const one = patch("index 1111111..2222222 100644", "@@ -1,2 +1,3 @@", "added");
    const two = patch("index 1111111..2222222 100644", "@@ -1,2 +1,3 @@", "changed");

    expect(createFilePatchIdentity(one)).not.toBe(createFilePatchIdentity(two));
  });

  it("returns null without a hunk, including binary changes", () => {
    expect(createFilePatchIdentity("")).toBeNull();
    expect(
      createFilePatchIdentity(
        [
          "diff --git a/x b/x",
          "index 1111111..2222222 100644",
          "Binary files a/x and b/x differ"
        ].join("\n")
      )
    ).toBeNull();
  });

  it("prefixes the digest with the identity version", () => {
    const value = createFilePatchIdentity(
      patch("index 1111111..2222222 100644", "@@ -1,2 +1,3 @@", "added")
    );

    expect(value?.startsWith(`${PATCH_IDENTITY_VERSION}:`)).toBe(true);
  });

  it("hashes a patch equally with or without its final newlines", () => {
    const text = patch("index 1111111..2222222 100644", "@@ -1,2 +1,3 @@", "added");

    expect(createFilePatchIdentity(text.trimEnd())).toBe(
      createFilePatchIdentity(`${text}\n\n`)
    );
  });

  it("keeps a carriage-return change visible", () => {
    const withCr = patch("index 1111111..2222222 100644", "@@ -1,2 +1,3 @@", "one\r");
    const without = patch("index 1111111..2222222 100644", "@@ -1,2 +1,3 @@", "one");

    expect(createFilePatchIdentity(withCr)).not.toBe(createFilePatchIdentity(without));
  });
});

const text = (count: number, overrides: Record<number, string> = {}): string =>
  Array.from({ length: count }, (_, index) => overrides[index + 1] ?? `line ${index + 1}`)
    .map((line) => `${line}\n`)
    .join("");

const excerptOf = (source: string, lineStart: number, lineEnd = lineStart) =>
  buildLineExcerpt({
    side: "additions",
    lineStart,
    lineEnd,
    text: source,
    maxLines: EXCERPT_MAX_LINES
  });

const everything = [{ start: 1, end: 1000 }];

describe("matchLineComment", () => {
  const match = (
    excerpt: ReturnType<typeof excerptOf>,
    sideText: string | undefined,
    lineStart: number,
    lineEnd = lineStart,
    selectable = everything
  ) =>
    matchLineComment({
      excerpt,
      lineStart,
      lineEnd,
      selectable,
      side: "additions",
      sideText
    });

  it("keeps the range when the text is unchanged", () => {
    const source = text(20);

    expect(match(excerptOf(source, 10, 11), source, 10, 11)).toEqual({
      lineStart: 10,
      lineEnd: 11
    });
  });

  it("shifts the range by the lines inserted above it", () => {
    const source = text(20);
    const shifted = `new a\nnew b\n${source}`;

    expect(match(excerptOf(source, 10), shifted, 10)).toEqual({
      lineStart: 12,
      lineEnd: 12
    });
  });

  it("returns null when a context line or a commented line changed", () => {
    const source = text(20);

    expect(match(excerptOf(source, 10), text(20, { 8: "edited" }), 10)).toBeNull();
    expect(match(excerptOf(source, 10), text(20, { 10: "edited" }), 10)).toBeNull();
  });

  it("picks the identical block nearest the old position", () => {
    const block = ["a", "b", "c", "x", "d", "e", "f"];
    const filler = (prefix: string, count: number) =>
      Array.from({ length: count }, (_, index) => `${prefix}${index}`);
    const source = [...filler("p", 9), ...block, ...filler("q", 20)].join("\n") + "\n";
    const excerpt = excerptOf(source, 13);
    const twoBlocks = (above: number, between: number) =>
      [
        ...filler("p", above),
        ...block,
        ...filler("m", between),
        ...block,
        ...filler("q", 5)
      ].join("\n") + "\n";

    expect(match(excerpt, twoBlocks(7, 20), 13)).toEqual({ lineStart: 11, lineEnd: 11 });
    expect(match(excerpt, twoBlocks(12, 30), 13)).toEqual({ lineStart: 16, lineEnd: 16 });
    // The farther block comes first here, so a first-match matcher would fail.
    expect(match(excerpt, twoBlocks(0, 5), 13)).toEqual({ lineStart: 16, lineEnd: 16 });
  });

  it("accepts a range that spans two adjacent selectable ranges", () => {
    const source = text(20);

    expect(
      match(excerptOf(source, 5, 6), source, 5, 6, [
        { start: 6, end: 12 },
        { start: 1, end: 5 }
      ])
    ).toEqual({ lineStart: 5, lineEnd: 6 });
  });

  it("returns null when the match is outside the selectable ranges", () => {
    const source = text(20);

    expect(
      match(excerptOf(source, 10), source, 10, 10, [{ start: 1, end: 5 }])
    ).toBeNull();
  });

  it("returns null for a truncated, missing or other-side excerpt, or no text", () => {
    const source = text(20);
    const truncated = buildLineExcerpt({
      side: "additions",
      lineStart: 10,
      lineEnd: 10,
      text: source,
      maxLines: 2
    });
    const deletions = buildLineExcerpt({
      side: "deletions",
      lineStart: 10,
      lineEnd: 10,
      text: source,
      maxLines: EXCERPT_MAX_LINES
    });

    expect(match(truncated, source, 10)).toBeNull();
    expect(match(null, source, 10)).toBeNull();
    expect(match(deletions, source, 10)).toBeNull();
    expect(match(excerptOf(source, 10), undefined, 10)).toBeNull();
  });

  it("matches an excerpt at line 1 with less context above", () => {
    const source = text(20);

    expect(match(excerptOf(source, 1), `new\n${source}`, 1)).toEqual({
      lineStart: 2,
      lineEnd: 2
    });
  });
});

const filePatch = (header: string, added: readonly string[]): string =>
  ["diff --git a/f.txt b/f.txt", "--- a/f.txt", "+++ b/f.txt", header, " context"]
    .concat(added.map((line) => `+${line}`))
    .join("\n") + "\n";

describe("matchFileComment", () => {
  const stored = buildPatchExcerpt(filePatch("@@ -1,2 +1,3 @@", ["added"]));

  it("matches a patch that differs only in hunk header numbers", () => {
    expect(
      matchFileComment({
        excerpt: stored,
        patch: filePatch("@@ -30,2 +31,3 @@ fn", ["added"]),
        changeUnchanged: false
      })
    ).toBe(true);
  });

  it("does not match a patch with a changed added line", () => {
    expect(
      matchFileComment({
        excerpt: stored,
        patch: filePatch("@@ -1,2 +1,3 @@", ["edited"]),
        changeUnchanged: true
      })
    ).toBe(false);
  });

  it("falls back to changeUnchanged for a truncated or missing excerpt", () => {
    const truncated = buildPatchExcerpt(
      filePatch(
        "@@ -1,2 +1,60 @@",
        Array.from({ length: 60 }, (_, i) => `l${i}`)
      )
    );
    const patch = filePatch("@@ -1,2 +1,3 @@", ["other"]);

    expect(truncated?.truncated).toBe(true);
    expect(matchFileComment({ excerpt: truncated, patch, changeUnchanged: true })).toBe(
      true
    );
    expect(matchFileComment({ excerpt: truncated, patch, changeUnchanged: false })).toBe(
      false
    );
    expect(matchFileComment({ excerpt: null, patch, changeUnchanged: true })).toBe(true);
    expect(matchFileComment({ excerpt: null, patch, changeUnchanged: false })).toBe(
      false
    );
  });

  it("does not match a current patch without a hunk", () => {
    expect(
      matchFileComment({
        excerpt: stored,
        patch: "Binary files differ\n",
        changeUnchanged: true
      })
    ).toBe(false);
  });

  it("does not match when a complete 40-line excerpt now has a hunk after it", () => {
    const forty = Array.from({ length: 38 }, (_, i) => `l${i}`);
    const full = buildPatchExcerpt(filePatch("@@ -1,2 +1,39 @@", forty));
    const longer =
      filePatch("@@ -1,2 +1,39 @@", forty) + "@@ -90,1 +91,2 @@\n context\n+late\n";

    expect(full?.truncated).toBe(false);
    expect(full?.lines).toHaveLength(40);
    expect(
      matchFileComment({ excerpt: full, patch: longer, changeUnchanged: true })
    ).toBe(false);
  });
});
