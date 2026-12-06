/** @vitest-environment jsdom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DiffSurfaceApp, type DiffSurfaceAppState } from "./surface-app.js";

vi.mock("@pierre/diffs/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@pierre/diffs/react")>()),
  FileDiff: () => null
}));
vi.mock("@pierre/diffs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@pierre/diffs")>()),
  Virtualizer: class {
    setup() {
      return undefined;
    }
    cleanUp() {
      return undefined;
    }
  }
}));

describe("read-only diff surface", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {
          return undefined;
        }
        disconnect() {
          return undefined;
        }
      }
    );
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.unstubAllGlobals();
  });

  it("reports a read-only diff that cannot be parsed in time once", () => {
    const onSurfaceMessage = vi.fn();
    const readOnlyState = state({
      newText: unrelatedText(2),
      oldText: unrelatedText(1),
      patch: "",
      readOnly: true
    });

    act(() => {
      root.render(
        <DiffSurfaceApp onSurfaceMessage={onSurfaceMessage} state={readOnlyState} />
      );
    });
    act(() => {
      root.render(
        <DiffSurfaceApp onSurfaceMessage={onSurfaceMessage} state={readOnlyState} />
      );
    });

    expect(onSurfaceMessage).toHaveBeenCalledExactlyOnceWith({
      diffHash: "hash-1",
      kind: "error",
      message: "read_only_diff_unavailable"
    });
  });

  it("sends no error for a read-only diff that parses", () => {
    const onSurfaceMessage = vi.fn();

    act(() => {
      root.render(
        <DiffSurfaceApp
          onSurfaceMessage={onSurfaceMessage}
          state={state({ newText: "b\n", oldText: "a\n", patch: "", readOnly: true })}
        />
      );
    });

    expect(onSurfaceMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: "error" })
    );
  });
});

function unrelatedText(seed: number): string {
  let s = seed;
  const lines: string[] = [];
  for (let index = 0; index < 5_000; index += 1) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    lines.push(`line ${String(s % 1000000)}`);
  }
  return `${lines.join("\n")}\n`;
}

function state(overrides: Partial<DiffSurfaceAppState> = {}): DiffSurfaceAppState {
  return {
    comments: [],
    diffHash: "hash-1",
    diffMode: "unified",
    draft: null,
    ignoreWhitespace: false,
    patch: "",
    path: "README.md",
    showFileHeader: false,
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
