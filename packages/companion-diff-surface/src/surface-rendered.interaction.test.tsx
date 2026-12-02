/** @vitest-environment jsdom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ReviewCommentView } from "@difftray/companion-protocol";
import { resolveRenderedView } from "@difftray/rendered-view";

import type { DiffSurfaceAppState } from "./surface-app.js";
import type { DiffSurfaceMessage } from "./surface-bridge.js";
import { RenderedSurface } from "./surface-rendered.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const FOUR_BLOCKS = "# Title\n\nFirst paragraph\nsecond line\n\n- one\n- two\n";

const container = document.createElement("div");
document.body.appendChild(container);
const root = createRoot(container);

afterEach(() => {
  act(() => root.render(null));
});

function surfaceState(overrides: Partial<DiffSurfaceAppState>): DiffSurfaceAppState {
  return {
    comments: [],
    diffHash: "hash-1",
    diffMode: "unified",
    draft: null,
    ignoreWhitespace: false,
    newText: FOUR_BLOCKS,
    oldText: FOUR_BLOCKS,
    patch: "",
    path: "a.md",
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

function show(
  overrides: Partial<DiffSurfaceAppState> = {},
  onSurfaceMessage?: (message: DiffSurfaceMessage) => void
): HTMLElement {
  const state = surfaceState(overrides);
  const source = resolveRenderedView(state);
  if (source === null) throw new Error("The fixture must be renderable");
  act(() =>
    root.render(
      <RenderedSurface
        onSurfaceMessage={onSurfaceMessage}
        source={source}
        state={state}
      />
    )
  );
  const main = container.querySelector("main");
  if (main === null) throw new Error("Missing main element");
  return main;
}

function element(selector: string): HTMLElement {
  const found = container.querySelector<HTMLElement>(selector);
  if (found === null) throw new Error(`Missing ${selector}`);
  return found;
}

function selectionGroup(): HTMLElement | null {
  return container.querySelector('[role="group"][aria-label="Comment selection"]');
}

function button(name: string): HTMLButtonElement {
  const found = Array.from(container.querySelectorAll("button")).find(
    (candidate) => candidate.textContent === name
  );
  if (found === undefined) throw new Error(`Missing button ${name}`);
  return found;
}

describe("RenderedSurface interaction", () => {
  it("starts a different file at the top", () => {
    const first = show({ diffHash: "a", path: "docs/a.md" });
    first.scrollTop = 400;
    expect(show({ diffHash: "a", path: "docs/a.md" })).toBe(first);
    expect(show({ diffHash: "b", path: "docs/b.md" })).not.toBe(first);
  });

  it("selects a block and shows the comment bar", () => {
    const main = show();

    act(() => element('[data-line-start="3"]').click());

    expect(selectionGroup()).not.toBeNull();
    expect(main.getAttribute("data-has-selection")).toBe("true");
  });

  it("cancels a selection without a message", () => {
    const onSurfaceMessage = vi.fn();
    show({}, onSurfaceMessage);

    act(() => element('[data-line-start="3"]').click());
    act(() => button("Cancel").click());

    expect(selectionGroup()).toBeNull();
    expect(onSurfaceMessage).not.toHaveBeenCalled();
  });

  it("posts the selected block's lines as a line comment", () => {
    const onSurfaceMessage = vi.fn();
    show({}, onSurfaceMessage);

    act(() => element('[data-line-start="3"]').click());
    act(() => button("Comment").click());

    expect(onSurfaceMessage).toHaveBeenCalledTimes(1);
    expect(onSurfaceMessage).toHaveBeenCalledWith({
      kind: "line_selected",
      lineEnd: 4,
      lineStart: 3,
      preview: { path: "a.md", text: "First paragraph\nsecond line" },
      side: "additions",
      snippet: [
        { lineNumber: 3, text: "First paragraph" },
        { lineNumber: 4, text: "second line" }
      ]
    });
    expect(selectionGroup()).toBeNull();
  });

  it("moves keyboard focus to Comment and back to the block on Cancel", () => {
    show();
    const paragraph = element('[data-line-start="3"]');
    paragraph.focus();

    act(() => {
      paragraph.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, key: "Enter" })
      );
    });
    expect(document.activeElement).toBe(button("Comment"));

    act(() => button("Cancel").click());
    expect(document.activeElement).toBe(element('[data-line-start="3"]'));
  });

  it("clears the selection on a second press of the same block", () => {
    show();

    act(() => element('[data-line-start="3"]').click());
    act(() => element('[data-line-start="3"]').click());

    expect(selectionGroup()).toBeNull();
  });

  it("offers no comment on a deleted file", () => {
    const deleted: DiffSurfaceAppState = { ...surfaceState({ status: "deleted" }) };
    delete (deleted as { newText?: string }).newText;
    const source = resolveRenderedView(deleted);
    if (source === null) throw new Error("The fixture must be renderable");
    act(() => root.render(<RenderedSurface source={source} state={deleted} />));

    expect(container.querySelector('[role="button"]')).toBeNull();
    act(() => element(".rendered-view__block").click());
    expect(selectionGroup()).toBeNull();
  });

  it("opens a comment without selecting its block", () => {
    const onSurfaceMessage = vi.fn();
    const comment: ReviewCommentView = {
      body: "Block comment body",
      createdAt: "2026-12-01T00:00:00.000Z",
      createdBy: { kind: "human" },
      diffHash: "hash-1",
      id: "comment-1",
      lineEnd: 4,
      lineStart: 3,
      path: "a.md",
      side: "additions",
      updatedAt: "2026-12-01T00:00:00.000Z"
    };
    show({ comments: [comment] }, onSurfaceMessage);

    act(() => element('[data-comment-id="comment-1"]').click());

    expect(onSurfaceMessage).toHaveBeenCalledWith({
      commentId: "comment-1",
      kind: "comment_tapped"
    });
    expect(selectionGroup()).toBeNull();
  });
});
