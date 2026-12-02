import "@difftray/rendered-view/rendered-view.css";

import {
  MarkdownView,
  SealedHtmlFrame,
  markdownMarksFor,
  type RenderedViewSource
} from "@difftray/rendered-view";
import { useMemo } from "react";

import styles from "./rendered-pane.module.css";

/** The read-only rendered view of the selected Markdown or HTML file. */
export function RenderedPane({
  filePath,
  oldText,
  patch,
  source,
  status
}: {
  readonly filePath: string;
  readonly oldText: string | undefined;
  readonly patch: string;
  readonly source: RenderedViewSource;
  readonly status: string;
}): React.JSX.Element {
  const marks = useMemo(
    () => markdownMarksFor({ oldText, patch, status }),
    [oldText, patch, status]
  );

  return (
    <div className={styles.pane} data-rendered-kind={source.kind}>
      {source.kind === "html" ? (
        <SealedHtmlFrame html={source.text} title={filePath} />
      ) : (
        <MarkdownView marks={marks} text={source.text} />
      )}
    </div>
  );
}
