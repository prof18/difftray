import type { Nodes, Table } from "mdast";
import { Fragment, memo, useMemo, type ReactNode } from "react";

import { parseMarkdown, type MarkdownBlock } from "./markdown-blocks.js";
import {
  interleaveMarkdownBlocks,
  type MarkdownEntry,
  type MarkdownMarks
} from "./markdown-diff.js";
import { rangeIntersects, type LineRange } from "./patch-line-ranges.js";

const LINK_SCHEMES = ["http:", "https:", "mailto:"];
const HEADING_TAGS = ["h1", "h2", "h3", "h4", "h5", "h6"] as const;
// Deeper nodes render as their plain text, so hostile nesting cannot overflow the stack.
const MAX_RENDER_DEPTH = 64;

export type MarkdownBlockRange = {
  /** The new-side source lines whose comments show under this block. */
  readonly coverEnd: number;
  readonly coverStart: number;
  readonly lineEnd: number;
  readonly lineStart: number;
};

export type MarkdownViewProps = {
  readonly highlightedRange?: LineRange | undefined;
  readonly marks?: MarkdownMarks | undefined;
  readonly onBlockPress?: ((block: MarkdownBlockRange) => void) | undefined;
  readonly renderBlockFooter?: ((block: MarkdownBlockRange) => ReactNode) | undefined;
  readonly text: string;
};

type Context = {
  readonly definitions: ReadonlyMap<string, string>;
  readonly depth: number;
};

export function MarkdownView({
  highlightedRange,
  marks,
  onBlockPress,
  renderBlockFooter,
  text
}: MarkdownViewProps): ReactNode {
  const document = useMemo(() => parseMarkdown(text), [text]);
  const oldText = marks?.kind === "patch" ? marks.oldText : undefined;
  const oldDocument = useMemo(
    () => (oldText === undefined ? undefined : parseMarkdown(oldText)),
    [oldText]
  );
  const entries = useMemo(
    () => interleaveMarkdownBlocks(document, oldDocument, marks),
    [document, oldDocument, marks]
  );
  const ranges = useMemo(() => blockRanges(entries), [entries]);

  return (
    <div className="rendered-view rendered-view--markdown">
      {entries.map((entry, index) => {
        const definitions =
          entry.side === "old" && oldDocument !== undefined
            ? oldDocument.definitions
            : document.definitions;
        const range = ranges.get(entry.block);
        const footer = range === undefined ? null : (renderBlockFooter?.(range) ?? null);
        return (
          <Fragment key={index}>
            <MarkdownBlockView
              definitions={definitions}
              entry={entry}
              onBlockPress={onBlockPress}
              range={range}
              selected={
                range !== undefined &&
                highlightedRange !== undefined &&
                rangeIntersects([highlightedRange], range.lineStart, range.lineEnd)
              }
            />
            {footer === null ? null : (
              <div className="rendered-view__block-footer">{footer}</div>
            )}
          </Fragment>
        );
      })}
    </div>
  );
}

/** Assigns every new-side source line to exactly one new-side block. */
function blockRanges(
  entries: readonly MarkdownEntry[]
): ReadonlyMap<MarkdownBlock, MarkdownBlockRange> {
  const blocks = entries
    .filter((entry) => entry.side === "new")
    .map((entry) => entry.block);
  const ranges = new Map<MarkdownBlock, MarkdownBlockRange>();
  blocks.forEach((block, index) => {
    const next = blocks[index + 1];
    ranges.set(block, {
      coverEnd: next === undefined ? Number.MAX_SAFE_INTEGER : next.lineStart - 1,
      coverStart: index === 0 ? 1 : block.lineStart,
      lineEnd: block.lineEnd,
      lineStart: block.lineStart
    });
  });
  return ranges;
}

/**
 * Block content depends only on the parsed block and its definitions, which keep
 * their identity while the selection or the comments change, so it is memoised.
 */
const MarkdownBlockContent = memo(function MarkdownBlockContent({
  block,
  definitions
}: {
  readonly block: MarkdownBlock;
  readonly definitions: ReadonlyMap<string, string>;
}): ReactNode {
  return renderBlockContent(block, { definitions, depth: 0 });
});

/** Memoised: a selection change re-renders only the blocks it selects or clears. */
const MarkdownBlockView = memo(function MarkdownBlockView({
  definitions,
  entry,
  onBlockPress,
  range,
  selected
}: {
  readonly definitions: ReadonlyMap<string, string>;
  readonly entry: MarkdownEntry;
  readonly onBlockPress: ((block: MarkdownBlockRange) => void) | undefined;
  readonly range: MarkdownBlockRange | undefined;
  readonly selected: boolean;
}): ReactNode {
  const onPress =
    range === undefined || onBlockPress === undefined
      ? undefined
      : () => onBlockPress(range);
  const { block, change } = entry;
  const listClass = block.list === undefined ? "" : " rendered-view__block--list-item";
  const content = <MarkdownBlockContent block={block} definitions={definitions} />;
  if (entry.side === "old") {
    return (
      <div
        className={`rendered-view__block rendered-view__block--removed${listClass}`}
        data-change="removed"
        data-old-line-start={block.lineStart}
        data-old-line-end={block.lineEnd}
      >
        {content}
      </div>
    );
  }
  return (
    <div
      className={`rendered-view__block${listClass}`}
      data-line-start={block.lineStart}
      data-line-end={block.lineEnd}
      data-change={change ?? undefined}
      data-selected={selected ? "true" : undefined}
      onClick={onPress}
      onKeyDown={
        onPress === undefined
          ? undefined
          : (event) => {
              if (event.key !== "Enter" && event.key !== " ") return;
              event.preventDefault();
              onPress();
            }
      }
      role={onPress === undefined ? undefined : "button"}
      tabIndex={onPress === undefined ? undefined : 0}
    >
      {content}
    </div>
  );
});

function renderBlockContent(block: MarkdownBlock, context: Context): ReactNode {
  if (block.list === undefined) return renderNode(block.node, context, false, 0);
  const item = renderNode(block.node, context, false, 0);
  return block.list.ordered ? <ol start={block.list.number}>{item}</ol> : <ul>{item}</ul>;
}

function renderChildren(node: Nodes, context: Context, inline: boolean): ReactNode[] {
  if (!("children" in node)) return [];
  const childContext = { ...context, depth: context.depth + 1 };
  return node.children.map((child, index) =>
    renderNode(child, childContext, inline, index)
  );
}

function renderNode(
  node: Nodes,
  context: Context,
  inline: boolean,
  key: number
): ReactNode {
  if (context.depth > MAX_RENDER_DEPTH) return plainText(node);
  switch (node.type) {
    case "heading": {
      const Tag = HEADING_TAGS[node.depth - 1] ?? "h6";
      return <Tag key={key}>{renderChildren(node, context, true)}</Tag>;
    }
    case "paragraph":
      return <p key={key}>{renderChildren(node, context, true)}</p>;
    case "blockquote":
      return <blockquote key={key}>{renderChildren(node, context, false)}</blockquote>;
    case "thematicBreak":
      return <hr key={key} />;
    case "break":
      return <br key={key} />;
    case "text":
      return node.value;
    case "emphasis":
      return <em key={key}>{renderChildren(node, context, true)}</em>;
    case "strong":
      return <strong key={key}>{renderChildren(node, context, true)}</strong>;
    case "delete":
      return <del key={key}>{renderChildren(node, context, true)}</del>;
    case "inlineCode":
      return <code key={key}>{node.value}</code>;
    case "code":
      return (
        <pre data-lang={node.lang ?? undefined} key={key}>
          <code>{node.value}</code>
        </pre>
      );
    case "list": {
      const items = renderChildren(node, context, false);
      return node.ordered === true ? (
        <ol key={key} start={node.start ?? 1}>
          {items}
        </ol>
      ) : (
        <ul key={key}>{items}</ul>
      );
    }
    case "listItem":
      return (
        <li key={key}>
          {typeof node.checked === "boolean" ? (
            <input checked={node.checked} disabled readOnly type="checkbox" />
          ) : null}
          {renderChildren(node, context, false)}
        </li>
      );
    case "table":
      return renderTable(node, context, key);
    case "link":
      return renderLink(node.url, renderChildren(node, context, true), key);
    case "linkReference":
      return renderLink(
        context.definitions.get(node.identifier),
        renderChildren(node, context, true),
        key
      );
    case "image":
    case "imageReference":
      return (
        <span className="rendered-view__image-alt" key={key}>
          {node.alt ? `[image: ${node.alt}]` : "[image]"}
        </span>
      );
    case "html":
      return inline ? (
        <code className="rendered-view__raw-html" key={key}>
          {node.value}
        </code>
      ) : (
        <pre className="rendered-view__raw-html" key={key}>
          <code>{node.value}</code>
        </pre>
      );
    case "footnoteReference":
      return <sup key={key}>[{node.label ?? node.identifier}]</sup>;
    case "footnoteDefinition":
      return (
        <div className="rendered-view__footnote" key={key}>
          <sup>[{node.label ?? node.identifier}]</sup>
          {renderChildren(node, context, false)}
        </div>
      );
    default:
      if ("children" in node) return renderChildren(node, context, inline);
      if ("value" in node && typeof node.value === "string") return node.value;
      return null;
  }
}

/** The text values of a subtree, collected without recursion. */
function plainText(root: Nodes): string {
  const parts: string[] = [];
  const stack: Nodes[] = [root];
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if ("value" in node && typeof node.value === "string") parts.push(node.value);
    if ("children" in node) {
      for (let index = node.children.length - 1; index >= 0; index -= 1) {
        const child = node.children[index];
        if (child !== undefined) stack.push(child);
      }
    }
  }
  return parts.join(" ");
}

function renderLink(
  url: string | undefined,
  children: ReactNode[],
  key: number
): ReactNode {
  const lower = url?.toLowerCase() ?? "";
  if (url === undefined || !LINK_SCHEMES.some((scheme) => lower.startsWith(scheme))) {
    return children;
  }
  return (
    <span className="rendered-view__link" key={key} title={url}>
      {children}
    </span>
  );
}

function renderTable(node: Table, context: Context, key: number): ReactNode {
  const [head, ...body] = node.children;
  const cells = (row: NonNullable<typeof head>, header: boolean) =>
    row.children.map((cell, column) => {
      const align = node.align?.[column] ?? null;
      const Tag = header ? "th" : "td";
      return (
        <Tag data-align={align ?? undefined} key={column}>
          {renderChildren(cell, context, true)}
        </Tag>
      );
    });
  return (
    <table key={key}>
      {head === undefined ? null : (
        <thead>
          <tr>{cells(head, true)}</tr>
        </thead>
      )}
      {body.length === 0 ? null : (
        <tbody>
          {body.map((row, index) => (
            <tr key={index}>{cells(row, false)}</tr>
          ))}
        </tbody>
      )}
    </table>
  );
}
