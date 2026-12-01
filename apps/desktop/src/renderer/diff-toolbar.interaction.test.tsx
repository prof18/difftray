/** @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DiffToolbar } from "./diff-toolbar.js";

describe("DiffToolbar file comment button", () => {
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

  it("starts a file comment when clicked", () => {
    const onStartFileComment = vi.fn();
    renderToolbar({ copyDisabled: false, onStartFileComment });

    act(() => {
      fileCommentButton().click();
    });

    expect(onStartFileComment).toHaveBeenCalledOnce();
  });

  it("is disabled under the same condition as copying the report", () => {
    const onStartFileComment = vi.fn();
    renderToolbar({ copyDisabled: true, onStartFileComment });

    expect(fileCommentButton().disabled).toBe(true);
  });

  it("switches between the full diff and the since-review view", () => {
    const onSinceReviewViewChange = vi.fn();
    renderToolbar({
      copyDisabled: false,
      onSinceReviewViewChange,
      onStartFileComment: vi.fn(),
      sinceReviewView: "full"
    });

    act(() => {
      button("Since review").click();
    });
    act(() => {
      button("Full diff").click();
    });

    expect(onSinceReviewViewChange.mock.calls).toEqual([["since"], ["full"]]);
  });

  function renderToolbar({
    copyDisabled,
    onSinceReviewViewChange,
    onStartFileComment,
    onToggleViewMode = vi.fn(),
    renderedViewAvailable = false,
    sinceReviewView
  }: {
    readonly copyDisabled: boolean;
    readonly onSinceReviewViewChange?: (view: "full" | "since") => void;
    readonly onStartFileComment: () => void;
    readonly onToggleViewMode?: () => void;
    readonly renderedViewAvailable?: boolean;
    readonly sinceReviewView?: "full" | "since";
  }): void {
    act(() => {
      root.render(
        <DiffToolbar
          commentCount={0}
          copyDisabled={copyDisabled}
          copyPending={false}
          diffMode="unified"
          diffSideFocus="both"
          disabled={false}
          file={{
            additions: 1,
            deletions: 0,
            diffHash: "hash-1",
            diffLoaded: true,
            generated: false,
            invalidated: false,
            path: "src/App.tsx",
            reviewable: true,
            reviewed: false,
            status: "modified",
            visible: true
          }}
          onCopyCommentsReport={vi.fn()}
          onDiffSideFocusChange={vi.fn()}
          onOpenEditor={vi.fn()}
          onStartFileComment={onStartFileComment}
          onToggleReviewed={vi.fn()}
          onToggleViewMode={onToggleViewMode}
          refName="worktree"
          renderedViewAvailable={renderedViewAvailable}
          reportCommentCount={0}
          viewMode="diff"
          {...(onSinceReviewViewChange ? { onSinceReviewViewChange } : {})}
          {...(sinceReviewView ? { sinceReviewView } : {})}
        />
      );
    });
  }

  it("toggles the rendered view when clicked", () => {
    const onToggleViewMode = vi.fn();
    renderToolbar({
      copyDisabled: false,
      onStartFileComment: vi.fn(),
      onToggleViewMode,
      renderedViewAvailable: true
    });

    const button = container.querySelector('[aria-label="Show rendered view"]');
    if (!(button instanceof HTMLButtonElement)) throw new Error("Missing view button");
    act(() => {
      button.click();
    });

    expect(onToggleViewMode).toHaveBeenCalledTimes(1);
  });

  function button(label: string): HTMLButtonElement {
    const element = container.querySelector(`[aria-label="${label}"]`);
    if (!(element instanceof HTMLButtonElement)) {
      throw new Error(`Missing ${label} button`);
    }
    return element;
  }

  function fileCommentButton(): HTMLButtonElement {
    const element = container.querySelector('[aria-label="Comment on file"]');
    if (!(element instanceof HTMLButtonElement)) {
      throw new Error("Missing file comment button");
    }
    return element;
  }
});
