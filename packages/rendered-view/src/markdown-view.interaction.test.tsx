/** @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MarkdownView, type MarkdownBlockRange } from "./markdown-view.js";

const NEW = "# Title\n\nFirst paragraph\nsecond line\n\n- one\n- two\n";

describe("MarkdownView interaction", () => {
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

  function show(onBlockPress: (block: MarkdownBlockRange) => void): HTMLElement {
    act(() => {
      root.render(
        <MarkdownView
          onBlockPress={onBlockPress}
          renderBlockFooter={(block) =>
            block.lineStart === 3 ? <button type="button">Footer comment</button> : null
          }
          text={NEW}
        />
      );
    });
    const paragraph = container.querySelector<HTMLElement>('[data-line-start="3"]');
    if (paragraph === null) throw new Error("Missing paragraph block");
    return paragraph;
  }

  it("presses a block on click", () => {
    const onBlockPress = vi.fn();
    const paragraph = show(onBlockPress);

    act(() => paragraph.click());

    expect(onBlockPress).toHaveBeenCalledTimes(1);
    expect(onBlockPress).toHaveBeenCalledWith(
      expect.objectContaining({ lineEnd: 4, lineStart: 3 })
    );
  });

  it("presses a focused block with Enter only", () => {
    const onBlockPress = vi.fn();
    const paragraph = show(onBlockPress);
    paragraph.focus();

    act(() => {
      paragraph.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "a" }));
    });
    expect(onBlockPress).not.toHaveBeenCalled();
    act(() => {
      paragraph.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, key: "Enter" })
      );
    });
    expect(onBlockPress).toHaveBeenCalledTimes(1);
  });

  it("does not press a block from its footer", () => {
    const onBlockPress = vi.fn();
    show(onBlockPress);
    const button = container.querySelector<HTMLButtonElement>(
      ".rendered-view__block-footer button"
    );

    act(() => button?.click());

    expect(button).not.toBeNull();
    expect(onBlockPress).not.toHaveBeenCalled();
  });
});
