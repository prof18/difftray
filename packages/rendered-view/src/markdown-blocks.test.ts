import type { Paragraph } from "mdast";
import { describe, expect, it } from "vitest";

import { parseMarkdown } from "./markdown-blocks.js";

describe("parseMarkdown", () => {
  it("returns one block per top-level node with 1-based line ranges", () => {
    const { blocks } = parseMarkdown(
      "# Title\n\nFirst paragraph\nsecond line\n\n- one\n- two\n"
    );
    expect(blocks.map((block) => [block.lineStart, block.lineEnd])).toEqual([
      [1, 1],
      [3, 4],
      [6, 6],
      [7, 7]
    ]);
    expect(blocks.map((block) => block.node.type)).toEqual([
      "heading",
      "paragraph",
      "listItem",
      "listItem"
    ]);
  });

  it("splits a top-level list into one block per item with its number", () => {
    const { blocks } = parseMarkdown(
      "# Title\n\nFirst paragraph\nsecond line\n\n- one\n- two\n"
    );
    expect(blocks[2]?.list).toEqual({ number: 1, ordered: false });
    expect(blocks[3]?.list).toEqual({ number: 2, ordered: false });
  });

  it("numbers ordered list items from the list start", () => {
    const { blocks } = parseMarkdown("3. a\n4. b\n");
    expect(blocks.map((block) => block.list)).toEqual([
      { number: 3, ordered: true },
      { number: 4, ordered: true }
    ]);
  });

  it("collects definitions and gives them no block", () => {
    const document = parseMarkdown("[ref]: https://example.com\n\n[text][ref]\n");
    expect(document.blocks).toHaveLength(1);
    expect(document.blocks[0]?.node.type).toBe("paragraph");
    expect(document.definitions.get("ref")).toBe("https://example.com");
  });

  it("keeps the first of two definitions with the same identifier", () => {
    const document = parseMarkdown(
      "[Ref  One]: https://a.example\n[ref one]: https://b.example\n\n[text][REF one]\n"
    );
    expect(document.definitions.size).toBe(1);
    const paragraph = document.blocks[0]?.node as Paragraph;
    const reference = paragraph.children[0];
    expect(reference?.type).toBe("linkReference");
    if (reference?.type !== "linkReference") return;
    expect(document.definitions.get(reference.identifier)).toBe("https://a.example");
  });

  it("never ends a block on the empty line after the last newline", () => {
    expect(parseMarkdown("```\ncode\n").blocks.map((block) => block.lineEnd)).toEqual([
      2
    ]);
  });

  it("shows the source as one code block when the parser gives up", () => {
    const text = `${">".repeat(20_000)} deep\nsecond line\n`;
    const { blocks } = parseMarkdown(text);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ lineEnd: 2, lineStart: 1 });
    expect(blocks[0]?.node).toMatchObject({ type: "code", value: text });
  });

  it("returns no blocks for empty text", () => {
    expect(parseMarkdown("").blocks).toEqual([]);
  });
});
