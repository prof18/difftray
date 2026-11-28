import { describe, expect, it } from "vitest";

import { PATCH_IDENTITY_VERSION, createFilePatchIdentity } from "../src/index.js";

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
