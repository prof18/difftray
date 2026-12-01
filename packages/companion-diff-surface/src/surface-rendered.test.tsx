import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { resolveRenderedView } from "@difftray/rendered-view";

import type { DiffSurfaceAppState } from "./surface-app.js";
import { RenderedSurface } from "./surface-rendered.js";

const CAPTION = "Static preview: scripts and linked files are not loaded.";
const OLD = "# Title\n\nOld paragraph\n";
const NEW = "# Title\n\nNew paragraph\n";
const REPLACE_LINE_3 = [
  "diff --git a/a.md b/a.md",
  "--- a/a.md",
  "+++ b/a.md",
  "@@ -1,3 +1,3 @@",
  " # Title",
  " ",
  "-Old paragraph",
  "+New paragraph"
].join("\n");

function render(overrides: Partial<DiffSurfaceAppState>): string {
  const value = state(overrides);
  const source = resolveRenderedView(value);
  if (source === null) throw new Error("The fixture must be renderable");
  return renderToStaticMarkup(<RenderedSurface source={source} state={value} />);
}

function blockWrappers(html: string): string[] {
  return html.match(/<div class="rendered-view__block[^"]*"[^>]*>/g) ?? [];
}

describe("RenderedSurface", () => {
  it("marks the added lines of a modified Markdown file", () => {
    const html = render({
      newText: "# Title\n\nAdded\n",
      oldText: "# Title\n\n",
      patch: "@@ -1,2 +1,3 @@\n # Title\n \n+Added"
    });
    expect(html).toContain('data-view-mode="rendered"');
    expect(html).toContain('data-rendered-kind="markdown"');
    expect(html).toContain("rendered-view--markdown");
    expect(html.match(/data-change="added"/g)).toHaveLength(1);
  });

  it("shows a replaced line from the old side", () => {
    const html = render({ newText: NEW, oldText: OLD, patch: REPLACE_LINE_3 });
    expect(html.match(/data-change="removed"/g)).toHaveLength(1);
    expect(html).toMatch(/data-change="removed"[^>]*><p>Old paragraph<\/p>/);
  });

  it("marks every block of an added file", () => {
    const html = render({ newText: NEW, patch: REPLACE_LINE_3, status: "added" });
    const wrappers = blockWrappers(html);
    expect(wrappers.length).toBeGreaterThan(0);
    expect(wrappers.every((wrapper) => wrapper.includes('data-change="added"'))).toBe(
      true
    );
    expect(html).not.toContain('data-change="removed"');
  });

  it("marks every block of a deleted file as removed", () => {
    const html = render({ oldText: OLD, patch: "", status: "deleted" });
    const wrappers = blockWrappers(html);
    expect(wrappers.length).toBeGreaterThan(0);
    expect(wrappers.every((wrapper) => wrapper.includes('data-change="removed"'))).toBe(
      true
    );
  });

  it("keeps hostile Markdown inert", () => {
    const html = render({ newText: "<script>window.__x = true</script>\n", oldText: "" });
    expect(html).not.toContain("<script");
  });

  it("renders HTML files in a sealed frame with a caption", () => {
    const html = render({ newText: "<p>x</p>", path: "a.html", status: "added" });
    expect(html).toContain('data-rendered-kind="html"');
    expect(html).toContain('sandbox=""');
    expect(html).toContain(CAPTION);
    expect(render({ newText: NEW, oldText: OLD, patch: REPLACE_LINE_3 })).not.toContain(
      CAPTION
    );
  });

  it("shows the file header only when asked", () => {
    const shown = render({ newText: NEW, oldText: OLD, patch: REPLACE_LINE_3 });
    expect(shown).toContain("diff-surface__path");
    expect(shown).toContain("docs/a.md");
    const hidden = render({
      newText: NEW,
      oldText: OLD,
      patch: REPLACE_LINE_3,
      showFileHeader: false
    });
    expect(hidden).not.toContain("diff-surface__path");
    expect(hidden).not.toContain("docs/a.md");
  });
});

function state(overrides: Partial<DiffSurfaceAppState>): DiffSurfaceAppState {
  return {
    comments: [],
    diffHash: "hash-1",
    diffMode: "unified",
    draft: null,
    ignoreWhitespace: false,
    patch: REPLACE_LINE_3,
    path: "docs/a.md",
    showFileHeader: true,
    status: "modified",
    theme: {
      accent: "#a34d2d",
      addedBackground: "rgba(56, 142, 60, 0.16)",
      addedForeground: "#2f7d32",
      background: "#fbfaf7",
      commentMarker: "#a34d2d",
      draftHighlight: "rgba(163, 77, 45, 0.18)",
      fontSizePx: 13,
      foreground: "#151515",
      foregroundMuted: "#68645f",
      removedBackground: "rgba(198, 40, 40, 0.14)",
      removedForeground: "#b3261e",
      scheme: "light"
    },
    wrapLines: true,
    ...overrides
  };
}
