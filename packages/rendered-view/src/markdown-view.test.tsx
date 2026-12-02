import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { MarkdownMarks } from "./markdown-diff.js";
import { MarkdownView, type MarkdownBlockRange } from "./markdown-view.js";

const NEW = "# Title\n\nFirst paragraph\nsecond line\n\n- one\n- two\n";
const OLD = "# Title\n\nOld paragraph\n\n- one\n- two\n";
const MARKS: MarkdownMarks = {
  kind: "patch",
  oldText: OLD,
  ranges: {
    added: [{ end: 4, start: 3 }],
    removed: [{ end: 3, newAnchor: 3, start: 3 }]
  }
};

const hostileMarkdown = [
  "# Plan",
  "",
  "<script>window.__renderedViewXss = true</script>",
  "",
  'Inline <img src=x onerror="window.__renderedViewXss = true"> html',
  "",
  '<iframe src="https://hostile.invalid/frame"></iframe>',
  "",
  '<a href="https://hostile.invalid/link">raw link</a>',
  ""
].join("\n");

function render(text: string, marks?: MarkdownMarks): string {
  return renderToStaticMarkup(
    marks === undefined ? (
      <MarkdownView text={text} />
    ) : (
      <MarkdownView marks={marks} text={text} />
    )
  );
}

describe("MarkdownView", () => {
  it("renders basic nodes", () => {
    const html = render("# T\n\nA *b* **c** `d` ~~e~~\n");
    expect(html).toContain("<h1>T</h1>");
    expect(html).toContain("<em>b</em>");
    expect(html).toContain("<strong>c</strong>");
    expect(html).toContain("<code>d</code>");
    expect(html).toContain("<del>e</del>");
    expect(html).toContain('class="rendered-view rendered-view--markdown"');
  });

  it("renders GFM tables and task lists", () => {
    const table = render("| a | b |\n| :-: | --: |\n| 1 | 2 |\n");
    expect(table).toContain("<thead>");
    expect(table).toContain("<tbody>");
    expect(table).toContain('data-align="center"');
    expect(table).toContain('data-align="right"');
    const tasks = render("- [x] done\n- [ ] open\n");
    const boxes = tasks.match(/<input[^>]*>/g) ?? [];
    expect(boxes).toHaveLength(2);
    expect(boxes.every((box) => box.includes("disabled"))).toBe(true);
    expect(boxes[0]).toContain("checked");
    expect(boxes[1]).not.toContain("checked");
  });

  it("puts the source line range on every block", () => {
    const html = render(NEW);
    const wrappers = html.match(/<div class="rendered-view__block[^"]*"[^>]*>/g) ?? [];
    expect(wrappers).toHaveLength(4);
    expect(wrappers[0]).toContain('data-line-start="1" data-line-end="1"');
    expect(wrappers[1]).toContain('data-line-start="3" data-line-end="4"');
    expect(wrappers[2]).toContain('data-line-start="6" data-line-end="6"');
    expect(wrappers[2]).toContain("rendered-view__block--list-item");
    expect(wrappers[3]).toContain('data-line-start="7" data-line-end="7"');
  });

  it("marks nothing without marks", () => {
    expect(render(NEW)).not.toContain("data-change");
  });

  it("marks added blocks and shows removed blocks before them", () => {
    const html = render(NEW, MARKS);
    expect(html.match(/data-change="added"/g)).toHaveLength(1);
    expect(html.match(/data-change="removed"/g)).toHaveLength(1);
    const removed =
      /<div class="rendered-view__block rendered-view__block--removed"[^>]*>/.exec(
        html
      )?.[0];
    expect(removed).toBeDefined();
    expect(removed).toContain('data-old-line-start="3"');
    expect(removed).toContain('data-old-line-end="3"');
    expect(removed).not.toContain("data-line-start");
    const removedAt = html.indexOf("Old paragraph");
    const addedAt = html.indexOf('data-change="added"');
    expect(removedAt).toBeGreaterThan(-1);
    expect(html.indexOf('data-change="removed"')).toBeLessThan(addedAt);
    expect(removedAt).toBeLessThan(addedAt);
  });

  it("renders only safe links, never with an href", () => {
    const safe = render("[a](https://example.com/x)\n");
    expect(safe).toContain('class="rendered-view__link"');
    expect(safe).toContain('title="https://example.com/x"');
    const unsafe = [
      render("[a](javascript:alert(1))\n"),
      render("[a](data:text/html,x)\n"),
      render("[a](./other.md)\n")
    ];
    for (const html of unsafe) {
      expect(html).toContain(">a<");
      expect(html).not.toContain("rendered-view__link");
    }
    for (const html of [safe, ...unsafe]) {
      expect(html).not.toContain("href");
      expect(html).not.toContain("javascript:");
    }
  });

  it("renders link references from the definitions", () => {
    const html = render("[text][ref]\n\n[ref]: https://example.com\n");
    expect(html).toContain('title="https://example.com"');
  });

  it("shows images as alt text and never loads them", () => {
    const html = render("![logo](https://hostile.invalid/a.png)\n\n![](x.png)\n");
    expect(html).toContain("[image: logo]");
    expect(html).toContain("[image]");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("hostile.invalid");
  });

  it("shows raw HTML as text", () => {
    const html = render(hostileMarkdown);
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<iframe");
    expect(html).not.toMatch(/<[a-z][^>]*\sonerror=/i);
    expect(html).not.toContain("<a ");
  });

  it("renders code blocks as escaped text with their language", () => {
    const html = render("```html\n<script>x</script>\n```\n");
    expect(html).toContain(
      '<pre data-lang="html"><code>&lt;script&gt;x&lt;/script&gt;</code></pre>'
    );
  });

  it("renders deeply nested Markdown without overflowing the stack", () => {
    const html = render(`${">".repeat(2_500)} deep text\n`);
    expect(html).toContain("deep text");
  });

  it("adds no interaction without the new props", () => {
    const html = render(NEW);
    expect(html).not.toContain('role="button"');
    expect(html).not.toContain("data-selected");
    expect(html).not.toContain("rendered-view__block-footer");
  });

  it("highlights the blocks in a range", () => {
    const html = renderToStaticMarkup(
      <MarkdownView highlightedRange={{ end: 7, start: 6 }} text={NEW} />
    );
    const selected = blockWrappers(html).filter((wrapper) =>
      wrapper.includes('data-selected="true"')
    );
    expect(selected).toHaveLength(2);
    expect(
      selected.every((wrapper) => wrapper.includes("rendered-view__block--list-item"))
    ).toBe(true);
  });

  it("makes only new-side blocks pressable", () => {
    const footer = vi.fn(() => null);
    const html = renderToStaticMarkup(
      <MarkdownView
        marks={MARKS}
        onBlockPress={() => undefined}
        renderBlockFooter={footer}
        text={NEW}
      />
    );
    for (const wrapper of blockWrappers(html)) {
      if (wrapper.includes('data-change="removed"')) {
        expect(wrapper).not.toContain("role=");
        expect(wrapper).not.toContain("tabindex");
      } else {
        expect(wrapper).toContain('role="button"');
        expect(wrapper).toContain('tabindex="0"');
      }
    }
    expect(footer).toHaveBeenCalledTimes(4);
  });

  it("renders a footer after its block with the block's cover range", () => {
    const ranges: MarkdownBlockRange[] = [];
    const html = renderToStaticMarkup(
      <MarkdownView
        renderBlockFooter={(block) => {
          ranges.push(block);
          return block.lineStart === 3 ? "F" : null;
        }}
        text={NEW}
      />
    );
    expect(ranges.map((range) => [range.coverStart, range.coverEnd])).toEqual([
      [1, 2],
      [3, 5],
      [6, 6],
      [7, Number.MAX_SAFE_INTEGER]
    ]);
    expect(html.match(/rendered-view__block-footer/g)).toHaveLength(1);
    expect(html).toMatch(
      /data-line-start="3" data-line-end="4"[^>]*><p>First paragraph\nsecond line<\/p><\/div><div class="rendered-view__block-footer">F<\/div>/
    );
  });
});

function blockWrappers(html: string): string[] {
  return html.match(/<div class="rendered-view__block[^"]*"[^>]*>/g) ?? [];
}
