/** @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  OUTDATED_GROUP_LABEL,
  OutdatedComments,
  type OutdatedCommentsProps
} from "./outdated-comments.js";

describe("OutdatedComments interactions", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
      true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("renders nothing without outdated items", () => {
    renderGroup();

    expect(container.innerHTML).toBe("");
  });

  it("starts collapsed with the count of the outdated items passed in", () => {
    const comments = [lineComment()];
    const fileComments = [fileComment()];
    renderGroup({ comments, fileComments });

    expect(OUTDATED_GROUP_LABEL).toBe("Outdated");
    expect(toggle().textContent).toBe(
      `Outdated (${String(comments.length + fileComments.length)})`
    );
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(container.textContent).not.toContain("Rename this.");
    expect(container.querySelector("pre")).toBeNull();
  });

  it("shows each body, location, excerpt and a delete button when expanded", () => {
    const onDelete = vi.fn();
    renderGroup({
      comments: [lineComment()],
      fileComments: [fileComment()],
      onDelete
    });

    act(() => {
      toggle().click();
    });

    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(container.textContent).toContain("Rename this.");
    expect(container.textContent).toContain("Split this file.");
    expect(container.textContent).toContain("New lines 4-5");
    expect(container.textContent).toContain("Whole file");
    const excerpts = [...container.querySelectorAll("pre")].map(
      (element) => element.textContent
    );
    expect(excerpts).toEqual([
      "@@ -1 +1 @@\n-old\n+new",
      "  4 const before = 1;\n> 5 const value = 2;"
    ]);
    const deleteButtons = container.querySelectorAll<HTMLButtonElement>(
      '[aria-label="Delete outdated comment"]'
    );
    expect(deleteButtons).toHaveLength(2);

    act(() => {
      deleteButtons[0]?.click();
    });
    act(() => {
      deleteButtons[1]?.click();
    });

    expect(onDelete.mock.calls).toEqual([
      ["file_comment", "file-comment-1"],
      ["comment", "comment-1"]
    ]);
  });

  it("leaves out the code block of an item whose stored excerpt is missing", () => {
    renderGroup({
      comments: [{ ...lineComment(), outdated: { excerpt: [] } }]
    });

    act(() => {
      toggle().click();
    });

    expect(container.textContent).toContain("Rename this.");
    expect(container.querySelector("pre")).toBeNull();
  });

  function renderGroup(patch: Partial<OutdatedCommentsProps> = {}): void {
    act(() => {
      root.render(
        <OutdatedComments comments={[]} fileComments={[]} onDelete={vi.fn()} {...patch} />
      );
    });
  }

  function toggle(): HTMLButtonElement {
    const element = container.querySelector("button[aria-expanded]");
    if (!(element instanceof HTMLButtonElement)) {
      throw new Error("Missing outdated group toggle");
    }
    return element;
  }
});

function lineComment(): ReviewCommentView {
  return {
    body: "Rename this.",
    createdAt: "2026-01-01T00:00:00.000Z",
    diffHash: "hash-1",
    id: "comment-1",
    lineEnd: 5,
    lineStart: 4,
    outdated: {
      excerpt: [
        { kind: "context", lineNumber: 4, text: "const before = 1;" },
        { kind: "commented", lineNumber: 5, text: "const value = 2;" }
      ]
    },
    path: "src/App.tsx",
    side: "additions",
    updatedAt: "2026-01-01T00:00:00.000Z"
  };
}

function fileComment(): ReviewFileCommentView {
  return {
    body: "Split this file.",
    createdAt: "2026-01-01T00:00:00.000Z",
    diffHash: "hash-1",
    id: "file-comment-1",
    outdated: { patch: ["@@ -1 +1 @@", "-old", "+new"] },
    path: "src/App.tsx",
    updatedAt: "2026-01-01T00:00:00.000Z"
  };
}
