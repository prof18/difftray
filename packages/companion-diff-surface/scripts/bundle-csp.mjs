import { createHash } from "node:crypto";

const openTag = '<script type="module" crossorigin>';
const anchor = '<meta charset="UTF-8" />';

export function applyBundleCsp(html) {
  const start = html.indexOf(openTag);
  if (start === -1 || html.indexOf(openTag, start + 1) !== -1) {
    throw new Error("Expected exactly one inline module script in the bundle");
  }
  const end = html.indexOf("</script>", start);
  const anchorAt = html.indexOf(anchor);
  if (end === -1 || anchorAt === -1 || anchorAt > start) {
    throw new Error("Bundle HTML does not have the expected head layout");
  }
  const hash = createHash("sha256")
    .update(html.slice(start + openTag.length, end), "utf8")
    .digest("base64");
  const policy = [
    "default-src 'none'",
    `script-src 'sha256-${hash}'`,
    "style-src 'unsafe-inline'",
    "img-src data:",
    "font-src data:",
    "frame-src 'none'",
    "base-uri 'none'",
    "form-action 'none'"
  ].join("; ");
  const tag = `<meta http-equiv="Content-Security-Policy" content="${policy}" />`;
  const insertAt = anchorAt + anchor.length;
  return `${html.slice(0, insertAt)}\n    ${tag}${html.slice(insertAt)}`;
}
