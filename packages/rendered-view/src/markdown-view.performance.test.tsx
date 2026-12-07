/** @vitest-environment jsdom */

import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";

import { MarkdownView } from "./markdown-view.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BLOCKS = 3_000;
const TEXT = Array.from(
  { length: BLOCKS },
  (_, index) => `Paragraph ${String(index)} with *emphasis*, **strong** and \`code\`.\n`
).join("\n");

describe("MarkdownView selection", () => {
  it("re-renders only the wrappers when the highlighted range changes", () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    const onBlockPress = (): void => undefined;
    const show = (line: number): number => {
      const started = performance.now();
      act(() => {
        root.render(
          <MarkdownView
            highlightedRange={{ end: line, start: line }}
            onBlockPress={onBlockPress}
            text={TEXT}
          />
        );
      });
      return performance.now() - started;
    };

    show(1);
    // The fastest of several, so a busy machine does not fail the test.
    const selectionRender = Math.min(...[3, 5, 7, 9, 11].map(show));
    act(() => root.unmount());
    const fresh = createRoot(container);
    const started = performance.now();
    act(() => {
      fresh.render(<MarkdownView onBlockPress={onBlockPress} text={TEXT} />);
    });
    const firstRender = performance.now() - started;
    act(() => fresh.unmount());

    console.info(
      `first ${firstRender.toFixed(1)} ms, selection ${selectionRender.toFixed(1)} ms`
    );
    expect(selectionRender).toBeLessThan(firstRender / 8);
  });
});
