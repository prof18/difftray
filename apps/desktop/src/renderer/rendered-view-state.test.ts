import { describe, expect, it } from "vitest";

import {
  renderedViewOverrideKey,
  renderedViewSourceForFile,
  resolveDiffViewMode
} from "./rendered-view-state.js";

function file(path: string, patch: string | undefined): ReviewFileView {
  return {
    additions: 1,
    deletions: 0,
    diffHash: "hash",
    diffLoaded: patch !== undefined,
    generated: false,
    invalidated: false,
    newText: "# A\n",
    oldText: "",
    path,
    ...(patch === undefined ? {} : { patch }),
    reviewable: true,
    reviewed: false,
    status: "modified",
    visible: true
  };
}

describe("renderedViewSourceForFile", () => {
  it("needs a loaded file of a rendered kind", () => {
    expect(renderedViewSourceForFile(undefined)).toBeNull();
    expect(renderedViewSourceForFile(null)).toBeNull();
    expect(renderedViewSourceForFile(file("a.md", undefined))).toBeNull();
    expect(renderedViewSourceForFile(file("a.md", "@@ -0,0 +1 @@\n+# A"))).toMatchObject({
      kind: "markdown",
      side: "additions"
    });
    expect(renderedViewSourceForFile(file("a.ts", "@@ -0,0 +1 @@\n+a"))).toBeNull();
  });
});

describe("resolveDiffViewMode", () => {
  it("keeps files that cannot be rendered as a diff", () => {
    for (const override of [undefined, "diff", "rendered"] as const) {
      for (const renderMatchingFiles of [false, true]) {
        expect(
          resolveDiffViewMode({ available: false, override, renderMatchingFiles })
        ).toBe("diff");
      }
    }
  });

  it("lets an override win over the setting", () => {
    expect(
      resolveDiffViewMode({
        available: true,
        override: "diff",
        renderMatchingFiles: true
      })
    ).toBe("diff");
  });

  it("follows the setting without an override", () => {
    expect(
      resolveDiffViewMode({
        available: true,
        override: undefined,
        renderMatchingFiles: true
      })
    ).toBe("rendered");
    expect(
      resolveDiffViewMode({
        available: true,
        override: undefined,
        renderMatchingFiles: false
      })
    ).toBe("diff");
  });
});

describe("renderedViewOverrideKey", () => {
  it("keeps project and path apart", () => {
    expect(renderedViewOverrideKey("p", "a.md")).not.toBe(
      renderedViewOverrideKey("pa", ".md")
    );
  });
});
