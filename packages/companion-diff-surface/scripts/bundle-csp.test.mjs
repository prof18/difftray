import { describe, expect, it } from "vitest";

import { applyBundleCsp } from "./bundle-csp.mjs";

const ANCHOR = '<meta charset="UTF-8" />';
const OPEN = '<script type="module" crossorigin>';
const HASH_OF_A = "sha256-ypeBEsobvcr6wjGzmiPcTaeG7/gUfE5yuYB3ha/uSLs=";

function bundle(head = ANCHOR, script = `${OPEN}a</script>`) {
  return `<!doctype html>\n<html>\n  <head>\n    ${head}\n    <title>x</title>\n    ${script}\n  </head>\n  <body></body>\n</html>\n`;
}

describe("applyBundleCsp", () => {
  it("allows only the hash of the inline script", () => {
    expect(applyBundleCsp(bundle())).toContain(`script-src '${HASH_OF_A}'`);
  });

  it("inserts the full policy directly after the anchor and before the script", () => {
    const html = applyBundleCsp(bundle());
    const policy = [
      "default-src 'none'",
      `script-src '${HASH_OF_A}'`,
      "style-src 'unsafe-inline'",
      "img-src data:",
      "font-src data:",
      "frame-src 'none'",
      "base-uri 'none'",
      "form-action 'none'"
    ].join("; ");
    const tag = `<meta http-equiv="Content-Security-Policy" content="${policy}" />`;
    expect(html).toContain(`${ANCHOR}\n    ${tag}`);
    expect(html.indexOf(tag)).toBeLessThan(html.indexOf(OPEN));
  });

  it("keeps the script content unchanged", () => {
    expect(applyBundleCsp(bundle())).toContain(`${OPEN}a</script>`);
  });

  it("rejects an unexpected layout", () => {
    expect(() => applyBundleCsp(bundle(ANCHOR, ""))).toThrow();
    expect(() =>
      applyBundleCsp(bundle(ANCHOR, `${OPEN}a</script>${OPEN}b</script>`))
    ).toThrow();
    expect(() => applyBundleCsp(bundle(ANCHOR, `${OPEN}a`))).toThrow();
    expect(() => applyBundleCsp(bundle("<title>no anchor</title>"))).toThrow();
    expect(() =>
      applyBundleCsp(bundle("<title>late</title>", `${OPEN}a</script>${ANCHOR}`))
    ).toThrow();
  });
});
