import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  SEALED_FRAME_CSP,
  SealedHtmlFrame,
  sealedFrameSrcdoc
} from "./sealed-html-frame.js";

const POLICY_TAG =
  "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src data:\">";
const INERT_LINKS =
  "<style>a,area{pointer-events:none!important;cursor:default!important}</style>";

describe("sealedFrameSrcdoc", () => {
  it("uses the frame policy", () => {
    expect(SEALED_FRAME_CSP).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; img-src data:"
    );
  });

  it("starts with the policy and ends with the inert link style", () => {
    const srcdoc = sealedFrameSrcdoc("<p>x</p>");
    expect(srcdoc.startsWith(POLICY_TAG)).toBe(true);
    expect(srcdoc.endsWith(INERT_LINKS)).toBe(true);
    expect(srcdoc).toBe(`${POLICY_TAG}<p>x</p>${INERT_LINKS}`);
  });

  it("keeps the policy first before a doctype", () => {
    expect(sealedFrameSrcdoc("<!DOCTYPE html><p>x</p>").startsWith(POLICY_TAG)).toBe(
      true
    );
  });

  it("does not sanitize the source", () => {
    expect(sealedFrameSrcdoc("<script>alert(1)</script>")).toContain(
      "<script>alert(1)</script>"
    );
  });
});

describe("SealedHtmlFrame", () => {
  const html = renderToStaticMarkup(
    <SealedHtmlFrame html="<p>x</p>" title="plan.html" />
  );

  it("renders a sandboxed srcdoc frame", () => {
    expect(html).toContain('sandbox=""');
    expect(html).toContain('srcDoc="');
    expect(html).toContain('title="plan.html"');
    expect(html).toContain('referrerPolicy="no-referrer"');
    expect(html).toContain('class="rendered-view__frame"');
  });

  it("grants no sandbox token and has no src", () => {
    expect(html).not.toContain("allow-");
    expect(html).not.toContain(" src=");
  });
});
