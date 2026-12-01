import { useMemo, type ReactNode } from "react";

export const SEALED_FRAME_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:";

const PREFIX = `<meta http-equiv="Content-Security-Policy" content="${SEALED_FRAME_CSP}">`;
const SUFFIX =
  "<style>a,area{pointer-events:none!important;cursor:default!important}</style>";

export function sealedFrameSrcdoc(html: string): string {
  return PREFIX + html + SUFFIX;
}

export function SealedHtmlFrame({
  html,
  title
}: {
  readonly html: string;
  readonly title: string;
}): ReactNode {
  const srcDoc = useMemo(() => sealedFrameSrcdoc(html), [html]);
  return (
    <iframe
      className="rendered-view__frame"
      referrerPolicy="no-referrer"
      sandbox=""
      srcDoc={srcDoc}
      title={title}
    />
  );
}
