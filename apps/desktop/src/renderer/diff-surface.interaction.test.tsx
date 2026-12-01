/** @vitest-environment jsdom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { FileDiffOptions } from "@pierre/diffs/react";
import type { DiffLineAnnotation, SelectedLineRange } from "@pierre/diffs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DiffSurface } from "./diff-surface.js";
import type {
  ReviewCommentAnnotationMetadata,
  ReviewCommentDraft
} from "./review-comments.js";

let options: FileDiffOptions<undefined, undefined> | undefined;
let selectedLines: SelectedLineRange | null | undefined;
let lineAnnotations: DiffLineAnnotation<ReviewCommentAnnotationMetadata>[] | undefined;
let renderedFileDiff: unknown;
vi.mock("@pierre/diffs/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@pierre/diffs/react")>()),
  WorkerPoolContextProvider: ({ children }: { children: React.ReactNode }) => children,
  FileDiff: (props: {
    fileDiff: unknown;
    options: FileDiffOptions<undefined, undefined>;
    selectedLines?: SelectedLineRange | null;
    lineAnnotations: DiffLineAnnotation<ReviewCommentAnnotationMetadata>[];
    renderAnnotation: (
      annotation: DiffLineAnnotation<ReviewCommentAnnotationMetadata>
    ) => React.ReactNode;
  }) => {
    options = props.options;
    renderedFileDiff = props.fileDiff;
    selectedLines = props.selectedLines;
    lineAnnotations = props.lineAnnotations;
    return (
      <>
        <div data-column-number="10">10</div>
        {props.lineAnnotations.map((annotation) => (
          <div key={`${annotation.side}:${String(annotation.lineNumber)}`}>
            {props.renderAnnotation(annotation)}
          </div>
        ))}
      </>
    );
  }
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

describe("desktop comment selection", () => {
  let root: Root;
  let container: HTMLDivElement;
  let props: React.ComponentProps<typeof DiffSurface>;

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
    vi.stubGlobal("requestAnimationFrame", () => 1);
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    props = {
      commentDraft: undefined,
      commentEdits: new Map(),
      comments: [],
      diffHash: "hash",
      diffMode: "unified",
      diffSideFocus: "both",
      filePath: "a.ts",
      ignoreWhitespace: false,
      newText: undefined,
      oldText: undefined,
      onCancelComment: vi.fn(),
      onCommentDraftBodyChange: vi.fn(),
      onCommentEditChange: vi.fn(),
      onDeleteComment: vi.fn(),
      onRenderModelReady: vi.fn(),
      onSaveComment: vi.fn(() => Promise.resolve(true)),
      onScrollPositionChange: vi.fn(),
      onStartComment: vi.fn(),
      onUpdateComment: vi.fn(() => Promise.resolve(true)),
      patch: "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-a\n+b",
      pendingCommentSave: undefined,
      previousPath: undefined,
      refObject: { current: null },
      resolvedTheme: "dark",
      scrollKey: "a",
      scrollPosition: undefined,
      status: "modified",
      visiblePendingCommentSave: undefined,
      wrapLines: true
    };
    render();
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  function render() {
    act(() => root.render(<DiffSurface {...props} />));
  }
  function pointer(type: string, y = 10) {
    const event = new MouseEvent(type, { bubbles: true, clientY: y, button: 0 });
    Object.defineProperties(event, {
      pointerId: { value: 1 },
      pointerType: { value: "mouse" }
    });
    act(() => {
      container.querySelector("[data-column-number]")?.dispatchEvent(event);
    });
  }
  function click(lineNumber: number) {
    const element = container.querySelector<HTMLElement>("[data-column-number]");
    if (!element) throw new Error("Missing gutter");
    act(() => {
      options?.onLineNumberClick?.({
        annotationSide: "additions",
        event: new MouseEvent("click", { detail: 1 }) as PointerEvent,
        lineElement: element,
        numberElement: element,
        lineNumber,
        numberColumn: true,
        type: "diff-line",
        lineType: "change-addition"
      });
    });
  }

  it("updates draft text without invalidating the diff layout or selection callbacks", () => {
    const draft: ReviewCommentDraft = {
      body: "",
      diffHash: "hash",
      lineEnd: 1,
      lineStart: 1,
      path: "a.ts",
      side: "additions"
    };
    props = {
      ...props,
      commentDraft: draft
    };
    render();
    const initialAnnotations = lineAnnotations;
    const initialOptions = options;
    const onStartComment = vi.fn();
    const typedDraft = { ...draft, body: "Keep this clear." };
    props = {
      ...props,
      commentDraft: typedDraft,
      onStartComment
    };
    render();

    expect(lineAnnotations).toBe(initialAnnotations);
    expect(options).toBe(initialOptions);
    expect(container.querySelector("textarea")?.value).toBe("Keep this clear.");
    pointer("pointerdown");
    pointer("pointerup");
    click(1);
    expect(onStartComment).toHaveBeenCalledOnce();

    props = { ...props, commentDraft: { ...typedDraft, lineEnd: 2 } };
    render();
    expect(lineAnnotations).not.toBe(initialAnnotations);
    expect(container.textContent).toContain("New lines 1-2");
    expect(container.querySelector("textarea")?.value).toBe("Keep this clear.");
  });

  it("shows an unsaved comment edit again after the diff is remounted", () => {
    const comment = {
      body: "Saved body",
      createdAt: "2026-10-27T00:00:00.000Z",
      diffHash: "hash",
      id: "c1",
      lineEnd: 1,
      lineStart: 1,
      path: "a.ts",
      side: "additions" as const,
      updatedAt: "2026-10-27T00:00:00.000Z"
    };
    props = {
      ...props,
      commentEdits: new Map([["c1", "Unsaved edit"]]),
      comments: [comment]
    };
    render();
    const initialAnnotations = lineAnnotations;
    act(() => root.render(null));
    render();
    expect(container.querySelector("textarea")?.value).toBe("Unsaved edit");
    expect(lineAnnotations).toEqual(initialAnnotations);

    const remountedAnnotations = lineAnnotations;
    props = { ...props, commentEdits: new Map([["c1", "Unsaved edit, longer"]]) };
    render();
    expect(container.querySelector("textarea")?.value).toBe("Unsaved edit, longer");
    expect(lineAnnotations).toBe(remountedAnnotations);
  });

  it("reuses the canonical whitespace fallback when comments change", () => {
    const comment = {
      body: "why?",
      createdAt: "2026-10-27T00:00:00.000Z",
      diffHash: "hash",
      id: "c1",
      lineEnd: 2,
      lineStart: 2,
      path: "a.ts",
      side: "additions" as const,
      updatedAt: "2026-10-27T00:00:00.000Z"
    };
    props = {
      ...props,
      comments: [comment],
      ignoreWhitespace: true,
      newText: "if (x) {\n    foo();\n}\n",
      oldText: "if (x) {\nfoo();\n}\n"
    };
    render();
    const initialFileDiff = renderedFileDiff;
    expect(initialFileDiff).toBeDefined();

    props = { ...props, comments: [{ ...comment }] };
    render();

    expect(renderedFileDiff).toBe(initialFileDiff);
  });

  it("dispatches a click once and never creates a comment from a controlled highlight", () => {
    pointer("pointerdown");
    pointer("pointerup");
    act(() => options?.onLineSelectionEnd?.({ start: 10, end: 10, side: "additions" }));
    click(10);
    expect(props.onStartComment).toHaveBeenCalledExactlyOnceWith({
      kind: "click",
      side: "additions",
      start: 10,
      end: 10
    });
    expect(options?.onLineSelected).toBeUndefined();
  });

  it("commits the raw reverse range only at release and consumes its click", () => {
    pointer("pointerdown");
    act(() => options?.onLineSelectionStart?.({ start: 15, end: 15, side: "additions" }));
    pointer("pointermove", 50);
    const range: SelectedLineRange = { start: 15, end: 10, side: "additions" };
    act(() => options?.onLineSelectionChange?.(range));
    render();
    expect(selectedLines).toEqual(range);
    expect(props.onStartComment).not.toHaveBeenCalled();
    pointer("pointerup", 50);
    act(() => options?.onLineSelectionEnd?.(range));
    click(10);
    expect(props.onStartComment).toHaveBeenCalledExactlyOnceWith({
      kind: "range",
      side: "additions",
      start: 15,
      end: 10
    });
  });

  it("never starts a comment in read-only mode", () => {
    props = { ...props, readOnly: true };
    render();
    pointer("pointerdown");
    pointer("pointerup");
    act(() => options?.onLineSelectionEnd?.({ start: 10, end: 10, side: "additions" }));
    click(10);
    expect(props.onStartComment).not.toHaveBeenCalled();
  });

  it("reports a read-only parse that hit the time bound once", () => {
    const onReadOnlyParseFailed = vi.fn();
    props = {
      ...props,
      diffHash: "h1:since:h0",
      newText: unrelatedText(2),
      oldText: unrelatedText(1),
      onReadOnlyParseFailed,
      patch: "",
      readOnly: true
    };
    render();
    render();

    expect(onReadOnlyParseFailed).toHaveBeenCalledExactlyOnceWith("h1:since:h0");
  });

  it("never reports a parse failure for a parsed or a full-diff file", () => {
    const onReadOnlyParseFailed = vi.fn();
    props = {
      ...props,
      diffHash: "small",
      newText: "b\n",
      oldText: "a\n",
      onReadOnlyParseFailed,
      patch: "",
      readOnly: true
    };
    render();
    props = {
      ...props,
      diffHash: "binary",
      newText: undefined,
      oldText: undefined,
      patch: "diff --git a/a.png b/a.png\nBinary file changed (1 bytes)\nsha256 abc",
      readOnly: false
    };
    render();

    expect(onReadOnlyParseFailed).not.toHaveBeenCalled();
  });

  it("does not turn a canceled or cross-side drag into a single-line comment", () => {
    pointer("pointerdown");
    pointer("pointermove", 50);
    pointer("pointerup", 50);
    act(() =>
      options?.onLineSelectionEnd?.({
        start: 10,
        end: 12,
        side: "additions",
        endSide: "deletions"
      })
    );
    click(12);
    expect(props.onStartComment).not.toHaveBeenCalled();
    pointer("pointerdown");
    pointer("pointercancel");
    click(10);
    expect(props.onStartComment).not.toHaveBeenCalled();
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
