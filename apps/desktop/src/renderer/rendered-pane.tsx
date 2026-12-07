import "@difftray/rendered-view/rendered-view.css";

import {
  MarkdownView,
  SealedHtmlFrame,
  markdownAddedRanges,
  type RenderedViewSource
} from "@difftray/rendered-view";
import { useMemo } from "react";

import styles from "./rendered-pane.module.css";

/** The read-only rendered view of the selected Markdown or HTML file. */
export function RenderedPane({
  filePath,
  patch,
  source,
  status
}: {
  readonly filePath: string;
  readonly patch: string;
  readonly source: RenderedViewSource;
  readonly status: string;
}): React.JSX.Element {
  const addedRanges = useMemo(
    () => markdownAddedRanges({ patch, status }),
    [patch, status]
  );

  return (
    <div className={styles.pane} data-rendered-kind={source.kind}>
      {source.kind === "html" ? (
        <SealedHtmlFrame html={source.text} title={filePath} />
      ) : (
        <MarkdownView addedRanges={addedRanges} text={source.text} />
      )}
    </div>
  );
}
