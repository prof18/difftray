import type { ListItem, Nodes, Root, RootContent } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";

export type MarkdownBlock = {
  readonly lineEnd: number;
  readonly lineStart: number;
  readonly list?: { readonly number: number; readonly ordered: boolean };
  readonly node: ListItem | RootContent;
};

export type MarkdownDocument = {
  readonly blocks: readonly MarkdownBlock[];
  readonly definitions: ReadonlyMap<string, string>;
};

export function parseMarkdown(text: string): MarkdownDocument {
  let root: Root;
  try {
    root = fromMarkdown(text, {
      extensions: [gfm()],
      mdastExtensions: [gfmFromMarkdown()]
    });
  } catch (error) {
    // Hostile nesting can overflow the parser's stack; show the source instead.
    if (!(error instanceof RangeError)) throw error;
    return { blocks: [sourceBlock(text)], definitions: new Map() };
  }
  return { blocks: blocksOf(root), definitions: definitionsOf(root) };
}

function sourceBlock(text: string): MarkdownBlock {
  const lines = text.split("\n");
  const lineEnd = Math.max(1, text.endsWith("\n") ? lines.length - 1 : lines.length);
  return { lineEnd, lineStart: 1, node: { type: "code", value: text } };
}

function blocksOf(root: Root): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  for (const node of root.children) {
    if (node.type === "definition") continue;
    if (node.type === "list") {
      const ordered = node.ordered === true;
      const start = node.start ?? 1;
      node.children.forEach((item, index) => {
        blocks.push({
          ...linesOf(item),
          list: { number: start + index, ordered },
          node: item
        });
      });
      continue;
    }
    blocks.push({ ...linesOf(node), node });
  }
  return blocks;
}

function linesOf(node: Nodes): { lineEnd: number; lineStart: number } {
  const lineStart = node.position?.start.line ?? 1;
  const end = node.position?.end;
  if (end === undefined) return { lineEnd: lineStart, lineStart };
  // An end at column 1 covers no character of that line, as for an unclosed fence.
  const lineEnd = end.column === 1 && end.line > lineStart ? end.line - 1 : end.line;
  return { lineEnd, lineStart };
}

function definitionsOf(root: Root): Map<string, string> {
  const definitions = new Map<string, string>();
  const visit = (node: Nodes): void => {
    if (node.type === "definition" && !definitions.has(node.identifier)) {
      definitions.set(node.identifier, node.url);
    }
    if ("children" in node) {
      for (const child of node.children) visit(child);
    }
  };
  visit(root);
  return definitions;
}
