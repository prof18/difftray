/** @vitest-environment jsdom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import { resolveRenderedView } from "@difftray/rendered-view";

import type { DiffSurfaceAppState } from "./surface-app.js";
import { RenderedSurface } from "./surface-rendered.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const container = document.createElement("div");
const root = createRoot(container);

afterEach(() => {
  act(() => root.render(null));
});

function show(path: string): HTMLElement {
  const state = {
    comments: [],
    diffHash: path,
    diffMode: "unified",
    draft: null,
    ignoreWhitespace: false,
    newText: "# Title\n",
    patch: "",
    path,
    showFileHeader: true,
    status: "added",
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
    wrapLines: true
  } satisfies DiffSurfaceAppState;
  const source = resolveRenderedView(state);
  if (source === null) throw new Error("The fixture must be renderable");
  act(() => root.render(<RenderedSurface source={source} state={state} />));
  const main = container.querySelector("main");
  if (main === null) throw new Error("Missing main element");
  return main;
}

describe("RenderedSurface interaction", () => {
  it("starts a different file at the top", () => {
    const first = show("docs/a.md");
    first.scrollTop = 400;
    expect(show("docs/a.md")).toBe(first);
    expect(show("docs/b.md")).not.toBe(first);
  });
});
