import { resolveRenderedView } from "@difftray/rendered-view";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { RenderedPane } from "./rendered-pane.js";

function render(input: {
  readonly newText: string;
  readonly oldText?: string;
  readonly patch: string;
  readonly path: string;
  readonly status: string;
}): string {
  const source = resolveRenderedView(input);
  if (source === null) throw new Error("The fixture must be renderable");
  return renderToStaticMarkup(
    <RenderedPane
      filePath={input.path}
      oldText={input.oldText}
      patch={input.patch}
      source={source}
      status={input.status}
    />
  );
}

describe("RenderedPane", () => {
  it("renders Markdown read-only with added blocks", () => {
    const html = render({
      newText: "# Title\n\nAdded\n",
      oldText: "# Title\n\n",
      patch: "@@ -1,2 +1,3 @@\n # Title\n \n+Added",
      path: "docs/a.md",
      status: "modified"
    });
    expect(html).toContain('data-rendered-kind="markdown"');
    expect(html).toContain("rendered-view--markdown");
    expect(html.match(/data-change="added"/g)).toHaveLength(1);
    expect(html).not.toContain('role="button"');
  });

  it("shows a removed block from the old side", () => {
    const html = render({
      newText: "# Title\n\nNew paragraph\n",
      oldText: "# Title\n\nOld paragraph\n",
      patch: "@@ -1,3 +1,3 @@\n # Title\n \n-Old paragraph\n+New paragraph",
      path: "docs/a.md",
      status: "modified"
    });
    expect(html.match(/data-change="removed"/g)).toHaveLength(1);
    expect(html).toMatch(/data-change="removed"[^>]*><p>Old paragraph<\/p>/);
  });

  it("keeps hostile Markdown inert", () => {
    const html = render({
      newText: "<script>window.__x = true</script>\n",
      patch: "",
      path: "a.md",
      status: "added"
    });
    expect(html).not.toContain("<script");
  });

  it("renders HTML in the sealed frame", () => {
    const html = render({
      newText: "<p>x</p>",
      patch: "",
      path: "plan/index.html",
      status: "added"
    });
    expect(html).toContain('data-rendered-kind="html"');
    expect(html).toContain('sandbox=""');
    expect(html).toContain('title="plan/index.html"');
    expect(html).not.toContain("allow-");
  });
});
