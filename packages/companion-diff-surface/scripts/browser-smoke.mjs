import { createRequire } from "node:module";
import { createServer as createTcpServer } from "node:net";
import { fileURLToPath } from "node:url";

import { createServer } from "vite";

import { checkCodeSize } from "./browser-code-size.mjs";
import { checkDiffMode } from "./browser-diff-mode.mjs";

const require = createRequire(
  new URL("../../../apps/desktop/package.json", import.meta.url)
);
const { chromium } = require("playwright");
const packageRoot = fileURLToPath(new URL("..", import.meta.url));
const port = await findFreePort();
const server = await createServer({
  logLevel: "error",
  root: packageRoot,
  server: {
    host: "127.0.0.1",
    port,
    strictPort: true
  }
});

let browser;

try {
  await server.listen();
  const url = server.resolvedUrls?.local[0];

  assert(url, "Vite did not expose a local URL");

  browser = await launchBrowser();

  const page = await browser.newPage({
    // The harness sidebar occupies 320px; start with a real 390px phone surface.
    viewport: { height: 844, width: 710 }
  });
  const browserErrors = [];
  const requestedUrls = [];
  // The sealed frame logs refusals while it shows the hostile HTML fixture.
  let expectFrameRefusals = false;

  page.on("request", (request) => requestedUrls.push(request.url()));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    if (
      expectFrameRefusals &&
      ["about:srcdoc", "hostile.invalid", "hostile-relative"].some((part) =>
        text.includes(part)
      )
    ) {
      return;
    }
    browserErrors.push(text);
  });
  page.on("pageerror", (error) => {
    browserErrors.push(error.message);
  });

  await page.goto(url);
  await page.locator(".diff-harness").waitFor({ timeout: 10_000 });
  await waitForSurfaceMessage(page, (message) => message.kind === "ready", "ready");
  const loadedFontFamilies = await page.evaluate(async () => {
    await document.fonts.ready;

    return Array.from(document.fonts, (fontFace) => fontFace.family).sort();
  });

  assert(
    loadedFontFamilies.includes("IBM Plex Sans") &&
      loadedFontFamilies.includes("JetBrains Mono"),
    `Expected bundled IBM Plex Sans and JetBrains Mono font faces, saw ${loadedFontFamilies.join(", ")}`
  );

  await page.getByRole("button", { name: /Init/ }).click();
  await page
    .locator('.diff-surface[data-diff-mode="unified"][data-wrap-lines="true"]')
    .waitFor({ timeout: 10_000 });

  await page.getByRole("button", { name: /Disable wrapping/ }).click();
  await page
    .locator('.diff-surface[data-diff-mode="unified"][data-wrap-lines="false"]')
    .waitFor({ timeout: 10_000 });
  const noWrapWhiteSpace = await page
    .locator(".diff-surface [data-line]")
    .first()
    .evaluate((element) => getComputedStyle(element).whiteSpace);

  assert(
    noWrapWhiteSpace === "pre",
    `Expected wrapLines=false to preserve lines with white-space: pre, saw ${noWrapWhiteSpace}`
  );
  const noWrapOverflow = await page.locator(".diff-surface").evaluate((surface) => {
    return {
      surfaceOverflowX: getComputedStyle(surface).overflowX
    };
  });

  assert(
    noWrapOverflow.surfaceOverflowX === "hidden",
    `Expected no-wrap mode to keep page overflow hidden, saw ${JSON.stringify(noWrapOverflow)}`
  );

  await page.getByRole("button", { name: /Show file/ }).click();
  await page
    .locator(".diff-surface__path")
    .filter({ hasText: "src/harness-fixture.ts" })
    .waitFor({ timeout: 10_000 });
  await waitForSurfaceMessage(
    page,
    (message) => message.kind === "rendered" && message.path === "src/harness-fixture.ts",
    "fixture rendered"
  );
  await expectHostileFixtureIsInert(page);

  await page
    .locator('button.diff-surface__annotation[data-comment-id="harness-comment-1"]')
    .click();
  await waitForSurfaceMessage(
    page,
    (message) => message.kind === "comment_tapped",
    "comment tapped"
  );

  await page
    .locator('.diff-surface [data-column-number][data-line-type="change-addition"]')
    .first()
    .click();
  await waitForSurfaceMessage(
    page,
    (message) => message.kind === "line_selected" && message.side === "additions",
    "line selected"
  );
  const additionGutters = page.locator(
    '.diff-surface [data-column-number][data-line-type="change-addition"]'
  );
  await additionGutters.first().dragTo(additionGutters.nth(3));
  await waitForSurfaceMessage(
    page,
    (message) =>
      message.kind === "line_selected" &&
      message.side === "additions" &&
      message.lineStart === 1 &&
      message.lineEnd === 4,
    "line range selected"
  );

  await page.getByRole("button", { name: /Set comments/ }).click();
  await page.getByText("Updated from browser harness").waitFor({ timeout: 10_000 });
  const attributedComment = page.locator('[data-comment-id="harness-comment-1"]');
  const provenance = await attributedComment
    .locator(".diff-surface__attribution")
    .textContent();
  assert(
    provenance?.startsWith("Agent: <img src=x onerror="),
    "Agent label must remain plain text"
  );
  assert(provenance?.endsWith("edited by human"), "Human edit must retain agent creator");
  assert(
    (await attributedComment.getByText("New line 4", { exact: true }).count()) === 1,
    "Attribution must retain comment location"
  );
  await expectHostileFixtureIsInert(page);
  // The harness reserves 320px for controls; exercise a 390px phone surface.
  const surfaceWidth = await page
    .locator(".diff-surface")
    .evaluate((element) => element.getBoundingClientRect().width);
  assert(surfaceWidth === 390, `Expected a phone-width surface, saw ${surfaceWidth}`);
  const labelBounds = await attributedComment
    .locator(".diff-surface__attribution")
    .evaluate((element) => {
      const label = element.getBoundingClientRect();
      const button = element.closest("button").getBoundingClientRect();
      return {
        labelWidth: label.width,
        buttonWidth: button.width,
        overflow: element.scrollWidth > element.clientWidth + 1
      };
    });
  assert(
    !labelBounds.overflow && labelBounds.labelWidth <= labelBounds.buttonWidth,
    `Long agent labels must wrap within the comment tap target: ${JSON.stringify(labelBounds)}`
  );
  await attributedComment.click();
  await waitForSurfaceMessage(
    page,
    (message) =>
      message.kind === "comment_tapped" && message.commentId === "harness-comment-1",
    "attributed comment tapped"
  );
  await page.getByRole("button", { name: /Set split mode/ }).click();
  await page.locator('.diff-surface[data-diff-mode="split"]').waitFor({
    timeout: 10_000
  });

  await page.getByRole("button", { name: /Set draft/ }).click();
  await page.locator('.diff-surface__annotation[data-draft="true"]').waitFor({
    timeout: 10_000
  });

  await page.getByRole("button", { name: /^Clear$/ }).click();
  await page.getByRole("button", { name: /Manual smooth-scroll/ }).click();
  await page
    .locator(".diff-surface__path")
    .filter({ hasText: "src/large-fixture.ts" })
    .waitFor({ timeout: 10_000 });
  await waitForSurfaceMessage(
    page,
    (message) => message.kind === "rendered" && message.path === "src/large-fixture.ts",
    "large fixture rendered"
  );

  const renderedRows = await page.locator(".diff-surface [data-line]").count();

  assert(
    renderedRows > 0,
    `Expected Pierre to render a visible virtual window, saw ${String(renderedRows)} rows`
  );

  await page.getByRole("button", { name: /^Clear$/ }).click();
  await page.getByRole("button", { name: /Load 5k patch at line 4800/ }).click();
  await waitForSurfaceMessage(
    page,
    (message) => message.kind === "rendered" && message.path === "src/large-fixture.ts",
    "large fixture scroll target rendered"
  );
  const targetViewportPosition = await waitForLineNumberInSurface(page, 4800);

  assert(
    targetViewportPosition &&
      targetViewportPosition.top >= targetViewportPosition.surfaceTop &&
      targetViewportPosition.bottom <= targetViewportPosition.surfaceBottom,
    `Expected scrollTo target line 4800 to be visible, saw ${JSON.stringify(targetViewportPosition)}`
  );

  const scrollProbe = await page.locator(".diff-surface").evaluate(async (element) => {
    const maxScrollTop = element.scrollHeight - element.clientHeight;
    const frameDeltas = [];
    let lastFrameMs = performance.now();

    for (let step = 0; step <= 60; step += 1) {
      await new Promise((resolve) => {
        requestAnimationFrame((frameMs) => {
          frameDeltas.push(frameMs - lastFrameMs);
          lastFrameMs = frameMs;
          resolve(undefined);
        });
      });
      element.scrollTop = Math.round(maxScrollTop * (step / 60));
    }

    return {
      finalScrollTop: element.scrollTop,
      frameCount: frameDeltas.length,
      maxFrameDeltaMs: Math.max(...frameDeltas.slice(1)),
      maxScrollTop
    };
  });

  assert(
    scrollProbe.maxScrollTop > 1_000,
    "Large fixture did not create a scrollable surface"
  );
  assert(scrollProbe.finalScrollTop > 0, "Large fixture did not scroll");
  assert(
    scrollProbe.maxFrameDeltaMs < 250,
    `Large fixture scroll stalled for ${String(Math.round(scrollProbe.maxFrameDeltaMs))}ms`
  );

  await checkRenderedViews(page, requestedUrls, (expected) => {
    expectFrameRefusals = expected;
  });
  await checkTouchComments(browser, url);
  await checkCodeSize(browser, url);
  await checkDiffMode(browser, url);
  await checkBuiltBundle(browser);

  assert(
    browserErrors.length === 0,
    `Browser reported errors:\n${browserErrors.join("\n")}`
  );
} finally {
  await browser?.close();
  await server.close();
}

async function launchBrowser() {
  try {
    return await chromium.launch();
  } catch (error) {
    if (!String(error).includes("Executable doesn't exist")) {
      throw error;
    }

    return chromium.launch({ channel: "chrome" });
  }
}

async function waitForSurfaceMessage(page, predicate, label) {
  const startedAt = Date.now();

  while (Date.now() - startedAt < 10_000) {
    const messages = await surfaceMessages(page);

    if (messages.some(predicate)) {
      return;
    }

    await page.waitForTimeout(50);
  }

  throw new Error(`Timed out waiting for surface message: ${label}`);
}

async function surfaceMessages(page) {
  const texts = await page.locator(".diff-harness__log code").allTextContents();

  return texts.flatMap((text) => {
    try {
      return [JSON.parse(text)];
    } catch {
      return [];
    }
  });
}

async function waitForLineNumberInSurface(page, lineNumber) {
  const startedAt = Date.now();

  while (Date.now() - startedAt < 10_000) {
    const position = await lineNumberPositionInSurface(page, lineNumber);

    if (position) {
      return position;
    }

    await page.waitForTimeout(50);
  }

  throw new Error(
    `Timed out waiting for line number ${String(lineNumber)}; ${JSON.stringify(
      await surfaceLineDiagnostics(page)
    )}`
  );
}

async function lineNumberPositionInSurface(page, lineNumber) {
  return page.locator(".diff-surface").evaluate((surface, targetLineNumber) => {
    const roots = [
      surface,
      ...Array.from(surface.querySelectorAll("diffs-container"))
        .map((container) => container.shadowRoot)
        .filter((root) => root !== null)
    ];
    const selector = `[data-column-number="${String(targetLineNumber)}"]`;
    const target = roots
      .flatMap((root) => Array.from(root.querySelectorAll(selector)))
      .at(0);
    const surfaceBounds = surface.getBoundingClientRect();
    const targetBounds = target?.getBoundingClientRect();

    return targetBounds
      ? {
          bottom: targetBounds.bottom,
          surfaceBottom: surfaceBounds.bottom,
          surfaceTop: surfaceBounds.top,
          top: targetBounds.top
        }
      : null;
  }, lineNumber);
}

async function surfaceLineDiagnostics(page) {
  return page.locator(".diff-surface").evaluate((surface) => {
    const roots = [
      surface,
      ...Array.from(surface.querySelectorAll("diffs-container"))
        .map((container) => container.shadowRoot)
        .filter((root) => root !== null)
    ];
    const lineNumbers = roots
      .flatMap((root) =>
        Array.from(root.querySelectorAll("[data-column-number]"), (element) =>
          element.getAttribute("data-column-number")
        )
      )
      .filter((lineNumber) => lineNumber !== null)
      .slice(0, 20);

    return {
      clientHeight: surface.clientHeight,
      lineNumbers,
      path: surface.querySelector(".diff-surface__path")?.textContent ?? null,
      scrollHeight: surface.scrollHeight,
      scrollTop: surface.scrollTop,
      text: roots
        .map((root) => root.textContent ?? "")
        .join("\n")
        .slice(0, 500)
    };
  });
}

async function expectHostileFixtureIsInert(page) {
  const result = await page.locator(".diff-surface").evaluate((element) => {
    const roots = [
      element,
      ...Array.from(element.querySelectorAll("diffs-container"))
        .map((container) => container.shadowRoot)
        .filter((root) => root !== null)
    ];
    const text = roots.map((root) => root.textContent ?? "").join("\n");

    return {
      hostileTextVisible: text.includes("<img src=x onerror="),
      injectedImages: roots.reduce(
        (count, root) => count + root.querySelectorAll("img").length,
        0
      ),
      injectedJavascriptLinks: roots.reduce(
        (count, root) => count + root.querySelectorAll('a[href^="javascript:"]').length,
        0
      ),
      injectedScripts: roots.reduce(
        (count, root) => count + root.querySelectorAll("script").length,
        0
      ),
      xssExecuted: window.__difftrayHarnessXss === true
    };
  });

  assert(result.hostileTextVisible, "Hostile fixture text was not visible as text");
  assert(!result.xssExecuted, "Hostile fixture executed script");
  assert(result.injectedScripts === 0, "Hostile fixture injected script nodes");
  assert(result.injectedImages === 0, "Hostile fixture injected image nodes");
  assert(
    result.injectedJavascriptLinks === 0,
    "Hostile fixture injected javascript links"
  );
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

async function findFreePort() {
  return new Promise((resolve, reject) => {
    const probe = createTcpServer();

    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();

      probe.close(() => {
        if (address && typeof address === "object") {
          resolve(address.port);
          return;
        }

        reject(new Error("Failed to reserve a free local port"));
      });
    });
  });
}

async function checkRenderedViews(page, requestedUrls, setExpectFrameRefusals) {
  await page.getByRole("button", { name: /^Show Markdown file/ }).click();
  await waitForSurfaceMessage(
    page,
    (message) => message.kind === "rendered" && message.path === "docs/harness-plan.md",
    "Markdown fixture rendered"
  );
  await page.getByRole("button", { name: /^Rendered view/ }).click();
  await page
    .locator('.diff-surface[data-view-mode="rendered"][data-rendered-kind="markdown"]')
    .waitFor({ timeout: 10_000 });

  const markdown = await page.locator(".rendered-view--markdown").evaluate((view) => {
    const links = view.querySelectorAll(".rendered-view__link");
    return {
      added: view.querySelectorAll('[data-change="added"]').length,
      hostileElements: view.querySelectorAll("script, img, iframe, a[href]").length,
      linkTitles: Array.from(links, (link) => link.getAttribute("title")),
      text: view.textContent ?? "",
      xss: window.__difftrayHarnessXss === true
    };
  });
  assert(
    markdown.hostileElements === 0,
    "Rendered Markdown must not create active elements"
  );
  assert(
    markdown.text.includes("<script>window.__difftrayHarnessXss"),
    "Rendered Markdown must show raw HTML as hostile text visible on screen"
  );
  assert(
    markdown.text.includes("[image: diagram]"),
    "Images must render as their alt text"
  );
  assert(
    markdown.added === 3,
    `Expected three added blocks, saw ${String(markdown.added)}`
  );
  assert(
    !markdown.text.includes("Intro paragraph."),
    "Rendered Markdown must not show removed text"
  );
  assert(
    markdown.linkTitles.length === 1 &&
      markdown.linkTitles[0] === "https://example.com/docs",
    "The safe link must show its URL as a title"
  );
  assert(!markdown.xss, "Rendered Markdown must not run script");

  const markdownView = page.locator(".rendered-view--markdown");
  const blockComment = markdownView.locator(
    '[data-comment-id="harness-markdown-comment"]'
  );
  await blockComment.waitFor({ timeout: 10_000 });
  await blockComment.click();
  await waitForSurfaceMessage(
    page,
    (message) =>
      message.kind === "comment_tapped" &&
      message.commentId === "harness-markdown-comment",
    "rendered block comment tapped"
  );

  await markdownView.locator('.rendered-view__block[data-line-start="5"]').click();
  const commentBar = page.getByRole("group", { name: "Comment selection" });
  await commentBar.waitFor({ timeout: 10_000 });
  await commentBar.getByRole("button", { name: "Comment", exact: true }).click();
  await waitForSurfaceMessage(
    page,
    (message) =>
      message.kind === "line_selected" &&
      message.side === "additions" &&
      message.lineStart === 5 &&
      message.lineEnd === 5,
    "rendered block selected"
  );

  // Sets a draft on additions line 4, a blank line the intro paragraph covers.
  await page.getByRole("button", { name: /^Set draft/ }).click();
  await markdownView.getByText("Draft comment").waitFor({ timeout: 10_000 });

  await page.getByRole("button", { name: /^Diff view/ }).click();
  await page
    .locator('.diff-surface[data-view-mode="diff"] diffs-container')
    .first()
    .waitFor({ timeout: 10_000 });

  setExpectFrameRefusals(true);
  await page.getByRole("button", { name: /^Show HTML file/ }).click();
  await waitForSurfaceMessage(
    page,
    (message) => message.kind === "rendered" && message.path === "plan/harness-plan.html",
    "HTML fixture rendered"
  );
  await page.getByRole("button", { name: /^Rendered view/ }).click();
  await page.locator('[data-rendered-kind="html"]').waitFor({ timeout: 10_000 });
  const frame = page.frameLocator("iframe.rendered-view__frame");
  await frame.locator("#styled").filter({ hasText: "Harness HTML plan" }).waitFor({
    timeout: 10_000
  });
  const color = await frame
    .locator("#styled")
    .evaluate((heading) => getComputedStyle(heading).color);
  assert(color === "rgb(1, 2, 3)", `Inline styles must apply in the frame, saw ${color}`);
  // innerText: textContent would include the source of the inert script elements.
  const bodyText = await frame.locator("body").innerText();
  assert(!bodyText?.includes("SCRIPT RAN"), "Scripts must not run in the sealed frame");
  const sandbox = await page
    .locator("iframe.rendered-view__frame")
    .getAttribute("sandbox");
  assert(sandbox === "", `The frame sandbox must be empty, saw ${String(sandbox)}`);

  await frame
    .locator("#harness-link")
    .click({ force: true, timeout: 2000 })
    .catch(() => undefined);
  await page.waitForTimeout(300);
  const afterClick = await frame.locator("#styled").textContent();
  assert(afterClick === "Harness HTML plan", "A link click must not navigate the frame");

  const hostile = requestedUrls.filter((requestUrl) => requestUrl.includes("hostile"));
  assert(
    hostile.length === 0,
    `Rendered views made hostile requests:\n${hostile.join("\n")}`
  );

  await page.getByRole("button", { name: /^Show file/ }).click();
  await page.locator('.diff-surface[data-view-mode="diff"]').waitFor({ timeout: 10_000 });
  setExpectFrameRefusals(false);
  await page.getByRole("button", { name: /^Diff view/ }).click();
}

async function checkBuiltBundle(browser) {
  const page = await browser.newPage({ viewport: { height: 844, width: 710 } });
  const errors = [];
  const requests = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => requests.push(request.url()));
  const fileUrl = new URL("../dist/diff-surface.html", import.meta.url).href;

  await page.goto(fileUrl);
  await page.locator(".diff-harness").waitFor({ timeout: 10_000 });
  await page.getByRole("button", { name: /^Init/ }).click();
  await page.getByRole("button", { name: /^Show file/ }).click();
  await page
    .locator(".diff-surface diffs-container")
    .first()
    .waitFor({ timeout: 10_000 });
  await page
    .locator(".diff-surface__path", { hasText: "src/harness-fixture.ts" })
    .waitFor({ timeout: 10_000 });

  const policies = await page
    .locator('meta[http-equiv="Content-Security-Policy"]')
    .evaluateAll((tags) => tags.map((tag) => tag.getAttribute("content") ?? ""));
  assert(
    policies.length === 1 &&
      policies[0].includes("sha256-") &&
      policies[0].includes("frame-src 'none'"),
    `Built bundle must carry one hashed policy, saw ${JSON.stringify(policies)}`
  );
  assert(errors.length === 0, `Built bundle reported errors:\n${errors.join("\n")}`);

  await page.getByRole("button", { name: /^Show HTML file/ }).click();
  await page.getByRole("button", { name: /^Rendered view/ }).click();
  await page
    .frameLocator("iframe.rendered-view__frame")
    .locator("#styled")
    .filter({ hasText: "Harness HTML plan" })
    .waitFor({ timeout: 10_000 });
  assert(
    !requests.some((request) => request.includes("hostile")),
    "The built bundle frame must make no hostile request"
  );
  const foreign = requests.filter(
    (request) => request !== fileUrl && !request.startsWith("data:")
  );
  assert(foreign.length === 0, `Built bundle made requests:\n${foreign.join("\n")}`);
  const families = await page.evaluate(async () => {
    await document.fonts.ready;
    return Array.from(document.fonts)
      .filter((face) => face.status === "loaded")
      .map((face) => face.family);
  });
  assert(
    families.includes("IBM Plex Sans") && families.includes("JetBrains Mono"),
    `Built bundle must load both fonts, saw ${families.join(", ")}`
  );

  // Logs a policy error on purpose, so it runs after the error assertion.
  const injectedRan = await page.evaluate(() => {
    const script = document.createElement("script");
    script.textContent = "window.__cspProbe = true";
    document.head.append(script);
    return window.__cspProbe === true;
  });
  assert(!injectedRan, "The bundle policy must refuse an injected inline script");

  await page.close();
}

async function checkTouchComments(browser, url) {
  const context = await browser.newContext({
    viewport: { width: 710, height: 844 },
    hasTouch: true,
    isMobile: true
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(url);
  await page.getByRole("button", { name: /Show file/ }).click();
  const gutters = page.locator(
    '.diff-surface [data-column-number][data-line-type="change-addition"]'
  );
  await gutters.first().waitFor();
  const cdp = await context.newCDPSession(page);
  async function touch(locator, holdMs = 0) {
    await locator.scrollIntoViewIfNeeded();
    await page.waitForTimeout(100);
    const box = await locator.boundingBox();
    assert(box, "Missing touch target");
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }]
    });
    if (holdMs) await page.waitForTimeout(holdMs);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(70);
  }
  async function clear() {
    await page.getByRole("button", { name: "Clear", exact: true }).click();
  }
  async function selections() {
    return (await surfaceMessages(page)).filter((m) => m.kind === "line_selected");
  }
  await clear();
  await touch(gutters.first());
  assert(
    (await selections()).length === 1,
    "Short touch must emit one single-line comment"
  );
  assert(
    (await page.getByRole("button", { name: "Comment", exact: true }).count()) === 0,
    "Short tap must not show a range bar"
  );
  await clear();
  await touch(gutters.first(), 650);
  await page.getByRole("button", { name: "Comment", exact: true }).waitFor();
  assert((await selections()).length === 0, "Hold must not open a composer");
  await touch(gutters.nth(3));
  assert((await selections()).length === 0, "Endpoint tap must not open a composer");
  await page.getByRole("button", { name: "Comment", exact: true }).tap();
  const selected = await selections();
  assert(
    selected.length === 1 && selected[0].lineStart === 1 && selected[0].lineEnd === 4,
    "Confirm must emit one range 1–4"
  );
  await clear();
  await touch(gutters.first(), 650);
  await page.getByRole("button", { name: "Cancel", exact: true }).tap();
  assert((await selections()).length === 0, "Cancel must emit nothing");
  await clear();
  await touch(gutters.first(), 650);
  await page.getByRole("button", { name: "Comment", exact: true }).waitFor();
  await page.getByRole("button", { name: /Ignore whitespace/ }).click();
  await page.locator('.diff-surface[data-ignore-whitespace="true"]').waitFor({
    timeout: 10_000
  });
  // The selection resets in an effect after the commit that sets the attribute.
  const selectionCleared = await page
    .getByRole("button", { name: "Comment", exact: true })
    .waitFor({ state: "detached", timeout: 2_000 })
    .then(
      () => true,
      () => false
    );
  assert(selectionCleared, "Toggling ignore whitespace must clear the pending selection");
  assert((await selections()).length === 0, "Toggling must not emit a selection");
  await page.getByRole("button", { name: /Show whitespace/ }).click();
  await page.locator('.diff-surface[data-ignore-whitespace="false"]').waitFor({
    timeout: 10_000
  });
  // Toggling back remounts the diff; let its rows settle before touching them.
  await page.waitForTimeout(250);
  await gutters.first().waitFor();
  await touch(gutters.first(), 650);
  await page.locator('[data-comment-id="harness-comment-1"]').tap();
  assert(
    (await page.getByRole("button", { name: "Comment", exact: true }).count()) === 0,
    "Editing a saved comment must clear selection"
  );
  await clear();
  await page.getByRole("button", { name: /Set draft/ }).click();
  assert((await selections()).length === 0, "Host highlight must not emit a selection");
  await page.getByRole("button", { name: /Show file/ }).click();
  await clear();
  await touch(gutters.nth(3), 650);
  await touch(gutters.first());
  await page.getByRole("button", { name: "Comment", exact: true }).tap();
  assert(
    (await selections()).length === 1 &&
      (await selections())[0].lineStart === 1 &&
      (await selections())[0].lineEnd === 4,
    "Reverse touch range must retain both endpoints"
  );
  await touch(gutters.first(), 650);
  await page.getByRole("button", { name: /Set split mode/ }).click();
  await page
    .getByRole("button", { name: "Comment", exact: true })
    .waitFor({ state: "detached" });
  await touch(gutters.first(), 650);
  await page.getByRole("button", { name: "Load 5k patch", exact: false }).last().click();
  await page
    .getByRole("button", { name: "Comment", exact: true })
    .waitFor({ state: "detached" });
  await clear();
  const surface = page.locator(".diff-surface");
  const largeGutters = page.locator(
    ".diff-surface [data-additions] [data-column-number]"
  );
  await largeGutters.first().waitFor();
  const touchAction = await largeGutters
    .first()
    .evaluate((node) => getComputedStyle(node).touchAction);
  assert(
    touchAction === "pan-y",
    `Gutter touch action must allow vertical scroll: ${touchAction}`
  );
  await touch(largeGutters.first(), 650);
  const startScroll = await surface.evaluate((node) => node.scrollTop);
  const viewport = await surface.boundingBox();
  assert(viewport, "Missing surface viewport");
  const gutterBox = await largeGutters.nth(5).boundingBox();
  assert(gutterBox, "Missing scrolling gutter");
  const x = gutterBox.x + gutterBox.width / 2;
  const y = Math.min(
    viewport.y + viewport.height - 90,
    gutterBox.y + gutterBox.height / 2
  );
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x, y }]
  });
  for (let step = 1; step <= 8; step++) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x, y: y - step * 12 }]
    });
    await page.waitForTimeout(25);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(250);
  assert(
    (await surface.evaluate((node) => node.scrollTop)) > startScroll,
    "Gutter touch must scroll the surface"
  );
  assert((await selections()).length === 0, "Scroll must not open a comment");
  assert(
    (await page.getByRole("button", { name: "Comment", exact: true }).count()) === 1,
    "Scroll must retain selected anchor"
  );
  await surface.evaluate((node) => {
    node.scrollTop = 40000;
  });
  await page.waitForTimeout(250);
  const visible = await largeGutters.evaluateAll(
    (nodes, bounds) =>
      nodes
        .filter((node) => {
          const r = node.getBoundingClientRect();
          return r.top > bounds.y + 20 && r.bottom < bounds.y + bounds.height - 70;
        })
        .map((node) => node.getAttribute("data-column-number")),
    viewport
  );
  assert(visible.length > 0, "No virtualized endpoint visible");
  const endpoint = Number(visible[0]);
  await touch(
    page
      .locator(`.diff-surface [data-additions] [data-column-number="${endpoint}"]`)
      .first()
  );
  await surface.screenshot({ path: "/tmp/difftray-touch-range-narrow.png" });
  await page.getByRole("button", { name: "Comment", exact: true }).tap();
  assert(
    (await selections()).length === 1 &&
      (await selections())[0].lineStart === 1 &&
      (await selections())[0].lineEnd === endpoint,
    `Virtualized range must preserve original anchor: ${JSON.stringify({ endpoint, selected: await selections() })}`
  );
  await page.getByRole("button", { name: /Show range fixture/ }).click();
  await clear();
  const oldLine = (n) =>
    page.locator(`.diff-surface [data-deletions] [data-column-number="${n}"]`).first();
  const newLine = (n) =>
    page.locator(`.diff-surface [data-additions] [data-column-number="${n}"]`).first();
  await touch(oldLine(4), 650);
  await touch(newLine(5));
  assert((await selections()).length === 0, "Opposite side must not dispatch");
  await touch(oldLine(1));
  await page.getByRole("button", { name: "Comment", exact: true }).tap();
  const oldRange = (await selections())[0];
  assert(
    oldRange.side === "deletions" && oldRange.lineStart === 1 && oldRange.lineEnd === 4,
    "Split context must retain old-side range"
  );
  await clear();
  await page.setViewportSize({ width: 1100, height: 1000 });
  await page.getByTestId("show-second-surface").click();
  const primary = page
    .getByTestId("diff-harness-primary-surface")
    .locator(".diff-surface")
    .first();
  const second = page.getByTestId("diff-harness-second-surface");
  await touch(primary.locator('[data-additions] [data-column-number="1"]').first(), 650);
  await touch(second.locator('[data-additions] [data-column-number="2"]').first());
  assert(
    (await selections()).length === 0,
    "Second surface must not emit into first log"
  );
  assert(
    (await page.getByTestId("diff-harness-second-log").locator("code").count()) === 1,
    "Second surface must emit into its own log once"
  );
  await page.screenshot({ path: "/tmp/difftray-touch-range-multiple.png" });
  await page.getByRole("button", { name: "Cancel", exact: true }).tap();
  await page.getByTestId("show-second-surface").click();
  await page.getByRole("button", { name: /Dark theme/ }).click();
  await clear();
  await touch(
    page
      .locator('.diff-surface [data-column-number="3"][data-line-type="change-addition"]')
      .first(),
    650
  );
  await touch(
    page
      .locator('.diff-surface [data-column-number="5"][data-line-type="change-addition"]')
      .first()
  );
  await page
    .locator(".diff-surface-frame")
    .screenshot({ path: "/tmp/difftray-touch-range-dark-wide.png" });
  await page.getByRole("button", { name: "Comment", exact: true }).tap();
  assert(
    (await selections()).length === 1 &&
      (await selections())[0].lineStart === 3 &&
      (await selections())[0].lineEnd === 5,
    "Wrapped unified range must emit once"
  );
  await page.getByRole("button", { name: /Show read-only file/ }).click();
  await gutters.first().waitFor();
  await clear();
  await touch(gutters.first());
  assert((await selections()).length === 0, "Read-only tap must not emit a selection");
  await touch(gutters.first(), 650);
  assert(
    (await page.getByRole("button", { name: "Comment", exact: true }).count()) === 0,
    "Read-only hold must not show a range bar"
  );
  assert((await selections()).length === 0, "Read-only hold must not emit a selection");
  // switch to read-only with an active range clears it
  await page.getByRole("button", { name: /Show file/ }).click();
  await gutters.first().waitFor();
  await touch(gutters.first(), 650);
  await page.getByRole("button", { name: "Comment", exact: true }).waitFor();
  await page.getByRole("button", { name: /Show read-only file/ }).click();
  await page.waitForTimeout(100);
  assert(
    (await page.getByRole("button", { name: "Comment", exact: true }).count()) === 0,
    "Switching to read-only must clear an active range"
  );
  await page.addInitScript(() => {
    window.ReactNativeWebView = {
      postMessage() {
        return undefined;
      }
    };
  });
  await page.setViewportSize({ width: 390, height: 180 });
  await page.reload();
  await page.waitForFunction(() => typeof window.__difftrayReceive === "function");
  await page.evaluate(() =>
    window.__difftrayReceive({
      kind: "show_preview",
      path: "Example.tsx",
      lineStart: 3,
      side: "additions",
      text: [
        "<View>",
        "  <Text>Pair your first computer</Text>",
        '  <Button title="Scan QR code" />',
        '  <Button title="Try demo" />',
        "</View>",
        ");",
        "}"
      ].join("\n")
    })
  );
  const preview = page.locator(".diff-surface__preview");
  await preview.locator('[data-column-number="3"]').first().waitFor();
  assert(
    (await preview.locator('[data-column-number="6"]').count()) === 0,
    "Middle preview lines should initially collapse"
  );
  await preview.screenshot({ path: "/tmp/difftray-renderer-preview-collapsed.png" });
  await preview.getByRole("button", { name: "Show 2 more lines" }).click();
  await preview.locator('[data-column-number="6"]').first().waitFor();
  assert(
    (await preview.locator("[data-line]").allTextContents())
      .join("\n")
      .includes("Try demo"),
    "Expanding must restore actual hidden source"
  );
  await preview.screenshot({ path: "/tmp/difftray-renderer-preview-expanded.png" });
  await preview.getByRole("button", { name: "Collapse lines" }).click();
  await preview.getByRole("button", { name: "Show 2 more lines" }).waitFor();
  assert(errors.length === 0, `Touch browser errors: ${errors.join("; ")}`);
  await context.close();
}
