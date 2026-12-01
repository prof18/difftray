export type RenderedViewKind = "html" | "markdown";
export type RenderedViewSide = "additions" | "deletions";

export type RenderedViewSource = {
  readonly kind: RenderedViewKind;
  readonly side: RenderedViewSide;
  readonly text: string;
};

export function renderedViewKind(path: string): RenderedViewKind | null {
  const lower = path.toLowerCase();
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) return "markdown";
  if (lower.endsWith(".html") || lower.endsWith(".htm")) return "html";
  return null;
}

export function resolveRenderedView(input: {
  readonly newText?: string | undefined;
  readonly oldText?: string | undefined;
  readonly path: string;
  readonly status: string;
}): RenderedViewSource | null {
  const kind = renderedViewKind(input.path);
  const deleted = input.status === "deleted";
  const text = deleted ? input.oldText : input.newText;
  if (kind === null || text === undefined) return null;
  return { kind, side: deleted ? "deletions" : "additions", text };
}
