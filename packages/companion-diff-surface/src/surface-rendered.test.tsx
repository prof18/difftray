import type { ReviewCommentView } from "@difftray/companion-protocol";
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

const FOUR_BLOCKS = "# Title\n\nFirst paragraph\nsecond line\n\n- one\n- two\n";

function blockComment(overrides: Partial<ReviewCommentView>): ReviewCommentView {
  return {
    body: "Block comment body",
    createdAt: "2026-12-01T00:00:00.000Z",
    createdBy: { kind: "human" },
    diffHash: "hash-1",
    id: "comment-1",
    lineEnd: 4,
    lineStart: 3,
    path: "docs/a.md",
    side: "additions",
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...overrides
  };
}

function renderBlocks(overrides: Partial<DiffSurfaceAppState>): string {
  return render({
    newText: FOUR_BLOCKS,
    oldText: FOUR_BLOCKS,
    patch: "",
    ...overrides
  });
}

describe("RenderedSurface block comments", () => {
  it("shows an additions comment after its block", () => {
    const html = renderBlocks({ comments: [blockComment({})] });
    const commentAt = html.indexOf('class="diff-surface__annotation"');
    expect(commentAt).toBeGreaterThan(-1);
    expect(html).toContain("Block comment body");
    expect(html.indexOf("First paragraph")).toBeLessThan(commentAt);
    expect(commentAt).toBeLessThan(html.indexOf('data-line-start="6"'));
  });

  it("ignores deletions comments and comments on another diff", () => {
    const html = renderBlocks({
      comments: [blockComment({ side: "deletions" }), blockComment({ diffHash: "other" })]
    });
    expect(html).not.toContain("Block comment body");
  });

  it("shows a comment on a blank line under the block that covers it", () => {
    const html = renderBlocks({ comments: [blockComment({ lineEnd: 5, lineStart: 5 })] });
    const commentAt = html.indexOf("Block comment body");
    expect(html.indexOf("First paragraph")).toBeLessThan(commentAt);
    expect(commentAt).toBeLessThan(html.indexOf('data-line-start="6"'));
  });

  it("shows each comment under the block that covers its last line", () => {
    const html = renderBlocks({
      comments: [
        blockComment({ body: "On the list", id: "c-7", lineEnd: 7, lineStart: 6 }),
        blockComment({ body: "On the title", id: "c-1", lineEnd: 1, lineStart: 1 }),
        blockComment({ body: "On the paragraph", id: "c-4", lineEnd: 4, lineStart: 3 })
      ]
    });
    const at = (text: string): number => html.indexOf(text);
    expect(at("On the title")).toBeGreaterThan(at("<h1>"));
    expect(at("On the title")).toBeLessThan(at("First paragraph"));
    expect(at("On the paragraph")).toBeGreaterThan(at("First paragraph"));
    expect(at("On the paragraph")).toBeLessThan(at('data-line-start="6"'));
    expect(at("On the list")).toBeGreaterThan(at('data-line-start="7"'));
  });

  it("highlights a draft and shows it after its last block", () => {
    const html = renderBlocks({ draft: { lineEnd: 7, lineStart: 6, side: "additions" } });
    expect(html.match(/data-selected="true"/g)).toHaveLength(2);
    expect(html.indexOf("Draft comment")).toBeGreaterThan(
      html.indexOf('data-line-start="7"')
    );
  });

  it("keeps HTML files read-only", () => {
    const html = render({
      comments: [blockComment({ path: "a.html" })],
      newText: "<p>x</p>",
      path: "a.html",
      status: "added"
    });
    expect(html).not.toContain('role="button"');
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
