import {
  MarkdownView,
  SealedHtmlFrame,
  markdownMarksFor,
  type LineRange,
  type MarkdownBlockRange,
  type RenderedViewSource
} from "@difftray/rendered-view";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import type { DiffSurfaceAppState } from "./surface-app.js";
import type { DiffSurfaceMessage } from "./surface-bridge.js";
import { createLineRangeSelectedMessage } from "./surface-outbound.js";
import {
  surfaceAnnotationLocation,
  surfaceCommentAnnotations
} from "./surface-pierre-renderer.js";
import { createPreviewSnapshot } from "./surface-preview-snapshot.js";
import { SurfaceAnnotation } from "./surface-row-annotations.js";
import { diffSurfaceStyle } from "./surface-style.js";

const HTML_CAPTION = "Static preview: scripts and linked files are not loaded.";

export function RenderedSurface({
  onSurfaceMessage,
  source,
  state
}: {
  readonly onSurfaceMessage?: ((message: DiffSurfaceMessage) => void) | undefined;
  readonly source: RenderedViewSource;
  readonly state: DiffSurfaceAppState;
}): ReactNode {
  const { comments, diffHash, draft, oldText, patch, path, status } = state;
  // Memoised so a comment or theme update keeps MarkdownView's block list.
  const marks = useMemo(
    () => markdownMarksFor({ oldText, patch, status }),
    [oldText, patch, status]
  );
  const [selection, setSelection] = useState<LineRange | null>(null);
  const mainRef = useRef<HTMLElement>(null);
  const commentButtonRef = useRef<HTMLButtonElement>(null);
  const commentable = source.kind === "markdown" && status !== "deleted";
  const sourceLines = useMemo(() => source.text.split(/\r?\n/), [source.text]);
  const annotations = useMemo(
    () =>
      // Sorted by line, so each block finds its comments by binary search.
      surfaceCommentAnnotations({ comments, diffHash, draft, path })
        .filter((annotation) => annotation.side === "additions")
        .sort((left, right) => left.lineNumber - right.lineNumber),
    [comments, diffHash, draft, path]
  );

  useEffect(() => {
    if (draft) setSelection(null);
  }, [draft]);

  // The bar mounts after the whole document, so keyboard users land on it directly.
  useEffect(() => {
    if (selection) commentButtonRef.current?.focus({ preventScroll: true });
  }, [selection]);

  const draftRange =
    draft?.side === "additions"
      ? { end: draft.lineEnd, start: draft.lineStart }
      : undefined;

  // Stable, so a selection change re-renders only the affected Markdown blocks.
  const pressBlock = useCallback((block: MarkdownBlockRange): void => {
    setSelection((current) =>
      current?.start === block.lineStart && current.end === block.lineEnd
        ? null
        : { end: block.lineEnd, start: block.lineStart }
    );
  }, []);

  function closeSelection(start: number): void {
    setSelection(null);
    mainRef.current
      ?.querySelector<HTMLElement>(`[data-line-start="${String(start)}"]`)
      ?.focus({ preventScroll: true });
  }

  function renderBlockFooter(block: MarkdownBlockRange): ReactNode {
    const shown: typeof annotations = [];
    for (
      let index = firstAnnotationAtOrAfter(annotations, block.coverStart);
      index < annotations.length;
      index += 1
    ) {
      const annotation = annotations[index];
      if (annotation === undefined || annotation.lineNumber > block.coverEnd) break;
      shown.push(annotation);
    }
    if (shown.length === 0) return null;
    return shown.map((annotation) => (
      <SurfaceAnnotation
        annotation={annotation}
        key={
          annotation.metadata.kind === "comment"
            ? annotation.metadata.comment.id
            : "draft"
        }
        {...(onSurfaceMessage ? { onSurfaceMessage } : {})}
      />
    ));
  }

  function confirmSelection(): void {
    if (!selection) return;
    const read = (line: number): string => sourceLines[line - 1] ?? "";
    const message = createLineRangeSelectedMessage(
      { lineNumber: selection.start, side: source.side, text: read(selection.start) },
      { lineNumber: selection.end, side: source.side, text: read(selection.end) },
      read
    );
    closeSelection(selection.start);
    if (message?.kind !== "line_selected") return;
    const text = createPreviewSnapshot(sourceLines, selection.start, selection.end);
    onSurfaceMessage?.(
      text === undefined ? message : { ...message, preview: { path, text } }
    );
  }

  return (
    <div className="diff-surface-frame" style={diffSurfaceStyle(state.theme)}>
      <main
        className="diff-surface diff-surface--rendered"
        data-has-selection={selection ? "true" : undefined}
        data-rendered-kind={source.kind}
        data-view-mode="rendered"
        ref={mainRef}
        // A different file starts at the top instead of the last file's scroll offset.
        key={path}
      >
        {state.showFileHeader ? (
          <header className="diff-surface__header">
            <div className="diff-surface__path">{path}</div>
          </header>
        ) : null}
        {source.kind === "html" ? (
          <>
            <p className="diff-surface__notice">{HTML_CAPTION}</p>
            <SealedHtmlFrame html={source.text} title={path} />
          </>
        ) : commentable ? (
          <MarkdownView
            highlightedRange={selection ?? draftRange}
            marks={marks}
            onBlockPress={pressBlock}
            renderBlockFooter={renderBlockFooter}
            text={source.text}
          />
        ) : (
          <MarkdownView marks={marks} text={source.text} />
        )}
      </main>
      {selection ? (
        <div
          className="diff-surface__range-actions"
          role="group"
          aria-label="Comment selection"
        >
          <span role="status">
            {surfaceAnnotationLocation({
              lineEnd: selection.end,
              lineStart: selection.start,
              side: source.side
            })}
          </span>
          <button onClick={confirmSelection} ref={commentButtonRef} type="button">
            Comment
          </button>
          <button
            onClick={() => {
              closeSelection(selection.start);
            }}
            type="button"
          >
            Cancel
          </button>
        </div>
      ) : null}
    </div>
  );
}

function firstAnnotationAtOrAfter(
  annotations: readonly { readonly lineNumber: number }[],
  line: number
): number {
  let low = 0;
  let high = annotations.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((annotations[middle]?.lineNumber ?? Number.POSITIVE_INFINITY) < line) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}
