import {
  MarkdownView,
  SealedHtmlFrame,
  markdownMarksFor,
  type LineRange,
  type MarkdownBlockRange,
  type RenderedViewSource
} from "@difftray/rendered-view";
import { useEffect, useMemo, useState, type ReactNode } from "react";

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
  const commentable = source.kind === "markdown" && status !== "deleted";
  const sourceLines = useMemo(() => source.text.split(/\r?\n/), [source.text]);
  const annotations = useMemo(
    () =>
      surfaceCommentAnnotations({ comments, diffHash, draft, path }).filter(
        (annotation) => annotation.side === "additions"
      ),
    [comments, diffHash, draft, path]
  );

  useEffect(() => {
    if (draft) setSelection(null);
  }, [draft]);

  const draftRange =
    draft?.side === "additions"
      ? { end: draft.lineEnd, start: draft.lineStart }
      : undefined;

  function pressBlock(block: MarkdownBlockRange): void {
    setSelection((current) =>
      current?.start === block.lineStart && current.end === block.lineEnd
        ? null
        : { end: block.lineEnd, start: block.lineStart }
    );
  }

  function renderBlockFooter(block: MarkdownBlockRange): ReactNode {
    const shown = annotations.filter(
      (annotation) =>
        annotation.lineNumber >= block.coverStart &&
        annotation.lineNumber <= block.coverEnd
    );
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
    setSelection(null);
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
          <button type="button" onClick={confirmSelection}>
            Comment
          </button>
          <button type="button" onClick={() => setSelection(null)}>
            Cancel
          </button>
        </div>
      ) : null}
    </div>
  );
}
