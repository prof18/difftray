import { describe, expect, it } from "vitest";

import { renderedViewKind, resolveRenderedView } from "./rendered-view-kind.js";

describe("renderedViewKind", () => {
  it("matches Markdown extensions in any letter case", () => {
    expect(renderedViewKind("docs/a.md")).toBe("markdown");
    expect(renderedViewKind("A.MD")).toBe("markdown");
    expect(renderedViewKind("notes.markdown")).toBe("markdown");
  });

  it("matches HTML extensions in any letter case", () => {
    expect(renderedViewKind("plan/index.html")).toBe("html");
    expect(renderedViewKind("x.HTM")).toBe("html");
  });

  it("returns null for every other path", () => {
    for (const path of ["a.mdx", "md", "a.md.txt", "a.ts", ""]) {
      expect(renderedViewKind(path)).toBeNull();
    }
  });
});

describe("resolveRenderedView", () => {
  it("uses the new side of a modified file", () => {
    expect(
      resolveRenderedView({
        newText: "new",
        oldText: "old",
        path: "a.md",
        status: "modified"
      })
    ).toEqual({ kind: "markdown", side: "additions", text: "new" });
  });

  it("uses the old side of a deleted file", () => {
    expect(
      resolveRenderedView({ oldText: "old", path: "a.html", status: "deleted" })
    ).toEqual({
      kind: "html",
      side: "deletions",
      text: "old"
    });
  });

  it("returns null without the needed text or for another file kind", () => {
    expect(
      resolveRenderedView({ oldText: "old", path: "a.md", status: "modified" })
    ).toBeNull();
    expect(
      resolveRenderedView({
        newText: "new",
        oldText: "old",
        path: "a.ts",
        status: "modified"
      })
    ).toBeNull();
  });

  it("renders an empty file", () => {
    expect(resolveRenderedView({ newText: "", path: "a.md", status: "added" })).toEqual({
      kind: "markdown",
      side: "additions",
      text: ""
    });
  });
});
