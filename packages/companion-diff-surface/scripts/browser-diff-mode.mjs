import { assert, scrollSurface, scrollToEnd, settledLayout } from "./browser-layout.mjs";

// The panel of the harness takes 320 pixels, so the surface has 900 of them.
const viewport = { height: 844, width: 1_220 };
const narrowViewport = { height: 844, width: 820 };
const tolerancePx = 2;

/** Checks that the reader keeps the place when the diff gets another layout. */
export async function checkDiffMode(browser, url) {
  const page = await browser.newPage({ viewport });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(url);
  await page.locator(".diff-harness").waitFor({ timeout: 10_000 });
  // A phone can show a line at a part of a pixel, and this browser scrolls by whole ones.
  await page.addStyleTag({
    content: `.diff-surface::before { content: ""; display: block; height: 0.5px; }`
  });

  await checkRoundTrips(page);
  await checkChangedPair(page);
  await checkStartAndEnd(page);
  await checkFastSwitches(page);
  await checkExpandedPart(page);
  await checkComments(page);
  await checkAfterJump(page);
  await checkCoveredTop(page);
  await checkWidth(page);

  assert(errors.length === 0, `Diff mode check reported errors:\n${errors.join("\n")}`);
  await page.close();
}

async function checkRoundTrips(page) {
  for (const wrapLines of [true, false]) {
    for (const type of ["change-addition", "change-deletion", "context"]) {
      await showFile(page, { wrapLines });
      const line = await scrollToType(page, type);
      const name = `a ${type} line with wrapLines=${String(wrapLines)}`;

      await setMode(page, "unified");
      await expectLine(page, line, `${name} after split to unified`);
      await setMode(page, "split");
      await expectLine(page, line, `${name} after unified to split`);
    }
  }
}

/** A split row has two lines, but the way back must not lead to the other one. */
async function checkChangedPair(page) {
  await showFile(page, { diffMode: "unified", wrapLines: false });
  // The first new line of a block. Its old line is the first of the lines above it.
  const line = await scrollToRow(
    page,
    ({ type }, index, rows) =>
      type === "change-addition" && rows[index - 1]?.type === "change-deletion"
  );

  await setMode(page, "split");
  await expectLine(page, line, "a changed pair after unified to split");
  await setMode(page, "unified");
  await expectLine(page, line, "a changed pair after split to unified");
}

async function checkStartAndEnd(page) {
  await showFile(page);
  for (const top of [0, 15]) {
    await scrollSurface(page, top);
    await settledLayout(page);
    for (const mode of ["unified", "split"]) {
      await setMode(page, mode);
      const { scrollTop } = await settledLayout(page);
      assert(
        scrollTop === top,
        `Expected ${mode} to stay at ${String(top)}px, saw ${String(scrollTop)}px`
      );
    }
  }

  // The unified diff is longer, so the split one cannot scroll the line to the top.
  await setMode(page, "unified");
  const end = await scrollToEnd(page);
  const line = shownRows(end).find(({ top }) => top >= 0);
  await setMode(page, "split");
  const split = shownRows(await settledLayout(page));
  assert(
    split.some((row) => isSameLine(row, line)),
    `Expected line ${String(line.line)} to stay on the page at the end of the file, saw ${JSON.stringify({ first: split[0], last: split.at(-1) })}`
  );
  await setMode(page, "unified");
  await expectLine(page, line, "the end of the file after both switches");
}

/** The host can switch again while the page still draws. */
async function checkFastSwitches(page) {
  await showFile(page);
  const line = await scrollToType(page, "change-deletion");
  await page.evaluate(async () => {
    for (const [diffMode, pauseMs] of [
      ["unified", 0],
      ["split", 5],
      ["unified", 16],
      ["split", 50],
      ["unified", 0]
    ]) {
      window.__difftrayReceive({ diffMode, kind: "set_diff_mode" });
      if (pauseMs > 0) await new Promise((resolve) => setTimeout(resolve, pauseMs));
    }
  });
  await waitForMode(page, "unified");
  await expectLine(page, line, "a line after five fast switches");
}

async function checkExpandedPart(page) {
  await showFile(page);
  await scrollSurface(page, 9_000);
  await settledLayout(page);
  await page
    .locator(".diff-surface [data-deletions] [data-expand-button]")
    .evaluateAll((buttons) =>
      buttons.find((button) => button.getBoundingClientRect().top > 0).click()
    );
  const line = await scrollToType(page, "context-expanded");
  await setMode(page, "unified");
  await expectLine(page, line, "a line in an expanded part");
}

async function checkComments(page) {
  await showFile(page, {
    comments: (path) =>
      Array.from({ length: 40 }, (_, index) => comment(path, 100 + index * 25, index))
  });
  const line = await scrollToType(page, "change-deletion");
  assert(
    (await page.locator(".diff-surface [data-comment-id]").count()) > 1,
    "Expected comments near the line"
  );
  await setMode(page, "unified");
  await expectLine(page, line, "a line between comments");
  assert(
    (await page.locator(".diff-surface [data-comment-id]").count()) > 1,
    "Expected the comments after the switch"
  );
}

/** The target of a jump holds during the jump, and later the reader does. */
async function checkAfterJump(page) {
  const target = { line: 820, side: "additions" };
  await showFile(page, { scrollTo: target });
  await setMode(page, "unified");
  const layout = await settledLayout(page);
  const row = shownRows(layout).find((shown) => isSameLine(shown, target));
  assert(
    row && Math.abs((row.top + row.bottom - layout.height) / 2) <= 22,
    `Expected a switch during a jump to centre the target, saw ${JSON.stringify(row)}`
  );

  const top = shownRows(layout).find((shown) => shown.top >= 0);
  await setMode(page, "split");
  await expectLine(page, top, "the first line after a jump");

  const line = await scrollToType(page, "context");
  await setMode(page, "unified");
  await expectLine(page, line, "a line far from the target of the jump");
}

/** A host can let the code scroll behind a bar and leave a space above the code. */
async function checkCoveredTop(page) {
  // WebKit does not move the scroll position when the space above it changes.
  const style = await page.addStyleTag({ content: ":root {}" });
  const setTop = (space) =>
    style.evaluate((element, height) => {
      element.textContent = `
        .diff-surface { overflow-anchor: none; scroll-padding-top: 120px; }
        .diff-surface::before { content: ""; display: block; height: ${String(height)}px; }
      `;
    }, space);
  const firstLine = async () =>
    shownRows(await settledLayout(page)).find(({ top }) => top >= 120);

  await setTop(0);
  // The rows wrap, so the line below the bar is further down in the split diff.
  await showFile(page, { diffMode: "unified" });
  await setMode(page, "split");
  const { scrollTop } = await settledLayout(page);
  assert(scrollTop === 0, `Expected the start of the file, saw ${String(scrollTop)}px`);

  await showFile(page, { diffMode: "unified", wrapLines: false });
  await scrollSurface(page, 9_000);
  const line = await firstLine();
  await setMode(page, "split");
  await expectLine(page, line, "the first line below a bar");

  await setTop(100);
  const next = await firstLine();
  assert(!isSameLine(next, line), "Expected another line after the space above the code");
  await setMode(page, "unified");
  await expectLine(page, next, "the first line after a new space above the code");

  // The page still holds the line for some frames after it stands still.
  await page.waitForTimeout(1_000);
  const covered = shownRows(await settledLayout(page)).findLast(({ top }) => top < 120);
  const path = `src/diff-mode-${String(shownFiles)}.ts`;
  await send(page, {
    comments: [{ ...comment(path, covered.line, 3), side: covered.side }],
    kind: "set_comments"
  });
  const moved = await firstLine();
  assert(
    moved.top > next.top + 20,
    `Expected the comment to move the line, saw ${JSON.stringify({ covered, moved, next })}`
  );
  await setMode(page, "split");
  await expectLine(page, moved, "the first line after a new comment behind the bar");
  await style.evaluate((element) => element.remove());
}

/** A pane that opens beside the diff changes its width and often its mode too. */
async function checkWidth(page) {
  const changes = {
    "a new width": async () => {
      await page.setViewportSize(narrowViewport);
    },
    "a new width and then a switch": async () => {
      await page.setViewportSize(narrowViewport);
      await setMode(page, "unified");
    },
    "a switch and then a new width": async () => {
      await setMode(page, "unified");
      await page.setViewportSize(narrowViewport);
    },
    "a switch while the width changes": async () => {
      for (let width = viewport.width; width >= narrowViewport.width; width -= 40) {
        await page.setViewportSize({ ...viewport, width });
        if (width === 900) await setMode(page, "unified");
      }
    }
  };

  for (const [name, change] of Object.entries(changes)) {
    await showFile(page);
    const line = await scrollToType(page, "change-deletion");
    await change();
    await expectLine(page, line, name);
    await setMode(page, "split");
    await page.setViewportSize(viewport);
    await expectLine(page, line, `${name} and the way back`);
  }
}

/**
 * Scrolls to a line of this type that is alone in its row. Of a changed pair, a unified
 * diff keeps the old line.
 */
async function scrollToType(page, type) {
  return scrollToRow(
    page,
    (row, index, rows) =>
      row.type === type &&
      rows.every((other, at) => at === index || Math.abs(other.top - row.top) > 1)
  );
}

/** Scrolls the first fitting line from the middle of the file to the top of the page. */
async function scrollToRow(page, fits) {
  let layout;
  let row;
  for (let top = 6_000; !row && top < 14_000; top += 600) {
    await scrollSurface(page, top);
    layout = await settledLayout(page);
    row = shownRows(layout).find((...found) => found[0].top > 0 && fits(...found));
  }
  assert(row, `Expected a line for ${String(fits)}`);
  await scrollSurface(page, layout.scrollTop + Math.ceil(row.top));
  const line = shownRows(await settledLayout(page)).find((shown) =>
    isSameLine(shown, row)
  );
  assert(
    line && line.top < 0 && line.top > -1,
    `Expected line ${String(row.line)} just above the edge, saw ${String(line?.top)}px`
  );
  return line;
}

async function expectLine(page, line, name) {
  const layout = await settledLayout(page);
  const rows = shownRows(layout);
  const kept = rows.find((row) => isSameLine(row, line));
  assert(
    kept && Math.abs(kept.top - line.top) <= tolerancePx,
    `Expected ${name} to stay at ${String(line.top)}px, saw ${JSON.stringify({ first: rows[0], kept, line })}`
  );
  const last = rows.at(-1);
  assert(
    rows[0].top < layout.height / 4 && last.bottom > (layout.height * 3) / 4,
    `Expected code on the whole page for ${name}, saw ${JSON.stringify({ first: rows[0], last })}`
  );
  return layout;
}

/**
 * The rows on the page from top to bottom. A split diff shows an unchanged line twice, and
 * a unified one shows only its new number, so the old column counts for deleted lines only.
 */
function shownRows({ height, rows }) {
  return rows
    .filter(
      ({ bottom, side, top, type }) =>
        bottom > 0 && top < height && (side === "additions" || type === "change-deletion")
    )
    .sort((a, b) => a.top - b.top);
}

function isSameLine(a, b) {
  return a.line === b.line && a.side === b.side;
}

async function setMode(page, diffMode) {
  await send(page, { diffMode, kind: "set_diff_mode" });
  await waitForMode(page, diffMode);
}

async function waitForMode(page, diffMode) {
  const type = diffMode === "split" ? "split" : "single";
  await page.locator(`.diff-surface [data-diff-type="${type}"]`).waitFor();
}

async function send(page, message) {
  await page.evaluate((sent) => window.__difftrayReceive(sent), message);
}

let shownFiles = 0;

/** Shows a long file in which blocks of all kinds follow each other and most lines wrap. */
async function showFile(
  page,
  { comments = () => [], diffMode = "split", scrollTo, wrapLines = true } = {}
) {
  shownFiles += 1;
  const path = `src/diff-mode-${String(shownFiles)}.ts`;
  await page.evaluate(
    async ([mode, wrap]) => {
      const { diffSurfaceThemeTokens } = await import("/src/surface-theme.ts");
      window.__difftrayReceive({
        diffMode: mode,
        kind: "init",
        showFileHeader: true,
        theme: diffSurfaceThemeTokens("light"),
        wrapLines: wrap
      });
    },
    [diffMode, wrapLines]
  );
  await send(page, {
    comments: comments(path),
    diffHash: path,
    kind: "show_file",
    patch: "",
    path,
    status: "modified",
    ...changedFile(),
    ...(scrollTo ? { scrollTo } : {})
  });
  await page
    .locator(".diff-surface__path")
    .filter({ hasText: path })
    .waitFor({ timeout: 10_000 });
  await page.locator(".diff-surface [data-line]").first().waitFor({ timeout: 10_000 });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

function comment(path, line, index) {
  return {
    body: "A comment with some text.\n\n".repeat(1 + (index % 4)),
    createdAt: "2026-07-03T00:00:00.000Z",
    createdBy: { kind: "human" },
    diffHash: path,
    id: `diff-mode-comment-${String(index)}`,
    lastEditedBy: { kind: "human" },
    lineEnd: line,
    lineStart: line,
    path,
    side: index % 2 === 0 ? "deletions" : "additions",
    updatedAt: "2026-07-03T00:00:00.000Z"
  };
}

function changedFile() {
  const oldLines = [];
  const newLines = [];
  let count = 0;
  const line = (kind) => {
    count += 1;
    return `const ${kind}${String(count)} = "${"long word ".repeat((count % 7) * 3)}";`;
  };
  const kinds = [
    { added: 12, deleted: 0, unchanged: 30 },
    { added: 0, deleted: 12, unchanged: 6 },
    { added: 14, deleted: 9, unchanged: 40 },
    { added: 6, deleted: 25, unchanged: 4 }
  ];

  for (let block = 0; block < 60; block += 1) {
    const { added, deleted, unchanged } = kinds[block % kinds.length];
    for (let index = 0; index < unchanged; index += 1) {
      const same = line("same");
      oldLines.push(same);
      newLines.push(same);
    }
    for (let index = 0; index < deleted; index += 1) oldLines.push(line("old"));
    for (let index = 0; index < added; index += 1) newLines.push(line("new"));
  }

  return { newText: `${newLines.join("\n")}\n`, oldText: `${oldLines.join("\n")}\n` };
}
