import {
  MarkdownView,
  SealedHtmlFrame,
  markdownMarksFor,
  type RenderedViewSource
} from "@difftray/rendered-view";
import { useMemo, type ReactNode } from "react";

import type { DiffSurfaceAppState } from "./surface-app.js";
import { diffSurfaceStyle } from "./surface-style.js";

const HTML_CAPTION = "Static preview: scripts and linked files are not loaded.";

export function RenderedSurface({
  source,
  state
}: {
  readonly source: RenderedViewSource;
  readonly state: DiffSurfaceAppState;
}): ReactNode {
  const { oldText, patch, status } = state;
  // Memoised so a comment or theme update keeps MarkdownView's block list.
  const marks = useMemo(
    () => markdownMarksFor({ oldText, patch, status }),
    [oldText, patch, status]
  );
  return (
    <div className="diff-surface-frame" style={diffSurfaceStyle(state.theme)}>
      <main
        className="diff-surface diff-surface--rendered"
        data-rendered-kind={source.kind}
        data-view-mode="rendered"
        // A different file starts at the top instead of the last file's scroll offset.
        key={state.path}
      >
        {state.showFileHeader ? (
          <header className="diff-surface__header">
            <div className="diff-surface__path">{state.path}</div>
          </header>
        ) : null}
        {source.kind === "html" ? (
          <>
            <p className="diff-surface__notice">{HTML_CAPTION}</p>
            <SealedHtmlFrame html={source.text} title={state.path} />
          </>
        ) : (
          <MarkdownView marks={marks} text={source.text} />
        )}
      </main>
    </div>
  );
}
