const fileLines = 1_500;
// The code sizes a host can choose, with the line height that fits each of them.
const codeSizes = [
  { fontSizePx: 12, lineHeightPx: 20 },
  { fontSizePx: 13, lineHeightPx: 22 },
  { fontSizePx: 15, lineHeightPx: 25 }
];

const target = { line: 1_200, side: "additions" };

/** Checks that the code follows the font size of the theme. */
export async function checkCodeSize(browser, url) {
  const page = await browser.newPage({ viewport: { height: 844, width: 710 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(url);
  await page.locator(".diff-harness").waitFor({ timeout: 10_000 });

  for (const size of codeSizes) {
    await sendInit(page, size.fontSizePx);
    await showFile(page, { diffHash: `code-size-${String(size.fontSizePx)}` });
    expectCodeSize(await settledLayout(page), size);

    // The second jump starts from the end of the first file.
    await showFile(page, {
      diffHash: `jump-${String(size.fontSizePx)}`,
      scrollTo: target
    });
    expectCentred(await settledLayout(page), size, "from the top");
    await scrollToEnd(page);
    await showFile(page, {
      diffHash: `again-${String(size.fontSizePx)}`,
      scrollTo: target
    });
    expectCentred(await settledLayout(page), size, "from the end");
  }

  await checkSizeChange(page);
  await checkSizeChangeNearEnd(page);
  await checkScrollAfterJump(page);
  await checkCommentAndSelection(page);

  assert(errors.length === 0, `Code size check reported errors:\n${errors.join("\n")}`);
  await page.close();
}

/** A new size applies to the open file and keeps the reader at the same line. */
async function checkSizeChange(page) {
  const [small, standard, large] = codeSizes;

  // Wrapped rows are measured one by one. Other rows rely on the height the list assumes.
  for (const [size, wrapLines] of [
    [large, true],
    [small, true],
    [large, false],
    [small, false]
  ]) {
    const name = `${String(standard.fontSizePx)}px to ${String(size.fontSizePx)}px with wrapLines=${String(wrapLines)}`;
    await sendInit(page, standard.fontSizePx, wrapLines);
    await showFile(page, {
      diffHash: `change-${String(size.fontSizePx)}-${String(wrapLines)}`
    });
    await settledLayout(page);
    await scrollSurface(page, 10_000);
    const before = topLine(await settledLayout(page));
    assert(before > 100, `Expected to start inside the file, saw line ${String(before)}`);

    await sendInit(page, size.fontSizePx, wrapLines);
    const layout = await settledLayout(page);
    expectCodeSize(layout, size);
    expectNoGaps(layout, name);
    assert(
      Math.abs(topLine(layout) - before) <= 1,
      `Expected line ${String(before)} to stay at the top from ${name}, saw ${String(topLine(layout))}`
    );

    const end = await scrollToEnd(page);
    const last = end.rows.at(-1);
    expectNoGaps(end, name);
    assert(
      last?.line === fileLines && last.bottom <= end.height && last.top > 0,
      `Expected the last line on the screen from ${name}, saw ${JSON.stringify(last)}`
    );
  }

  // The host can send a new size and another file one after the other.
  await showFile(page, { diffHash: "before-next-file" });
  await settledLayout(page);
  await scrollSurface(page, 20_000);
  await settledLayout(page);
  await sendInit(page, large.fontSizePx);
  await showFile(page, { diffHash: "next-file" });
  const next = topLine(await settledLayout(page));
  assert(next === 1, `Expected the next file at its first line, saw ${String(next)}`);
}

/** The browser moves the scroll position when the file gets shorter near its end. */
async function checkSizeChangeNearEnd(page) {
  const [small, standard, large] = codeSizes;

  for (const { from, to, lines, part, wrapAfter = true } of [
    { from: standard, lines: 200, part: 0.8, to: small },
    { from: small, lines: 200, part: 0.8, to: large },
    { from: large, lines: fileLines, part: 1, to: small },
    { from: standard, lines: fileLines, part: 0.5, to: large, wrapAfter: false }
  ]) {
    const name = `${String(from.fontSizePx)}px to ${String(to.fontSizePx)}px at ${String(part * 100)}% of ${String(lines)} lines with wrapLines=${String(wrapAfter)}`;
    await sendInit(page, from.fontSizePx);
    await showFile(
      page,
      { diffHash: `near-end-${String(from.fontSizePx)}-${String(lines)}` },
      lines
    );
    const end = await scrollToEnd(page);
    await scrollSurface(page, end.maxScrollTop * part);
    const before = topLine(await settledLayout(page));

    await sendInit(page, to.fontSizePx, wrapAfter);
    const layout = await settledLayout(page);
    expectNoGaps(layout, name);
    const row = layout.rows.find(({ line }) => line === before);
    assert(
      row && row.bottom >= -1 && row.top < layout.height,
      `Expected line ${String(before)} to stay on the screen from ${name}, saw lines ${String(topLine(layout))} to ${String(layout.rows.at(-1)?.line)}`
    );
  }
}

/** A jump corrects its position for a moment, but never against the reader. */
async function checkScrollAfterJump(page) {
  await sendInit(page, 13);
  // Scrolls to the start as soon as the target shows, while the jump still corrects.
  await page.evaluate((line) => {
    const surface = document.querySelector(".diff-surface");
    const scrollAway = () => {
      const root = surface.querySelector("diffs-container")?.shadowRoot;
      if (!root?.querySelector(`[data-column-number="${String(line)}"]`)) {
        window.requestAnimationFrame(scrollAway);
        return;
      }
      surface.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: -100 }));
      surface.scrollTop = 0;
    };
    window.requestAnimationFrame(scrollAway);
  }, target.line);
  await showFile(page, { diffHash: "scroll-after-jump", scrollTo: target });
  const top = topLine(await settledLayout(page));
  assert(top === 1, `Expected the reader to stay at line 1, saw line ${String(top)}`);
}

/** A comment stays under its line, and a draft marks its own lines. */
async function checkCommentAndSelection(page) {
  for (const { fontSizePx } of codeSizes) {
    const diffHash = `comment-${String(fontSizePx)}`;
    await sendInit(page, fontSizePx);
    await showFile(page, {
      comments: [comment(diffHash, 700)],
      diffHash,
      scrollTo: { line: 700, side: "additions" }
    });
    await page.evaluate(() =>
      window.__difftrayReceive({
        draft: { lineEnd: 705, lineStart: 703, side: "additions" },
        kind: "set_draft"
      })
    );
    const { card, rows, selected } = await settledLayout(page);
    const commented = rows.find(({ line }) => line === 700);
    const next = rows.find(({ line }) => line === 701);
    assert(
      card &&
        commented &&
        next &&
        card.bottom - card.top > 20 &&
        card.top >= commented.bottom - 0.6 &&
        card.bottom <= next.top + 0.6,
      `Expected the comment between lines 700 and 701 at ${String(fontSizePx)}px, saw ${JSON.stringify({ card, commented, next })}`
    );
    assert(
      JSON.stringify(selected) === "[703,704,705]",
      `Expected lines 703 to 705 selected at ${String(fontSizePx)}px, saw ${JSON.stringify(selected)}`
    );
  }
}

function comment(diffHash, line) {
  return {
    body: "Comment on one line",
    createdAt: "2026-07-03T00:00:00.000Z",
    createdBy: { kind: "human" },
    diffHash,
    id: "code-size-comment",
    lastEditedBy: { kind: "human" },
    lineEnd: line,
    lineStart: line,
    path: `src/${diffHash}.ts`,
    side: "additions",
    updatedAt: "2026-07-03T00:00:00.000Z"
  };
}

function topLine({ rows }) {
  return rows.find(({ bottom }) => bottom > 1)?.line;
}

function expectNoGaps({ rows }, name) {
  const gap = rows.findIndex(
    ({ top }, index) => index > 0 && Math.abs(top - rows[index - 1].bottom) > 0.6
  );
  assert(
    gap === -1,
    `Expected adjacent rows from ${name}, saw ${JSON.stringify(rows.slice(gap - 1, gap + 1))}`
  );
}

function expectCodeSize({ style }, { fontSizePx, lineHeightPx }) {
  const expected = `${String(fontSizePx)}px/${String(lineHeightPx)}px`;
  assert(style === expected, `Expected code of ${expected}, saw ${style}`);
}

function expectCentred({ height, rows }, { fontSizePx, lineHeightPx }, from) {
  const row = rows.find(({ line }) => line === target.line);
  const offCentre = row ? (row.top + row.bottom - height) / 2 : undefined;
  assert(
    offCentre !== undefined && Math.abs(offCentre) <= lineHeightPx,
    `Expected a jump ${from} at ${String(fontSizePx)}px to centre line ${String(target.line)}, saw ${JSON.stringify({ first: rows[0], last: rows.at(-1), offCentre })}`
  );
}

async function scrollSurface(page, top) {
  await page.locator(".diff-surface").evaluate((surface, scrollTop) => {
    surface.scrollTop = scrollTop;
  }, top);
}

/** The file grows while its wrapped rows are measured, so one scroll can stop early. */
async function scrollToEnd(page) {
  let layout = await settledLayout(page);

  for (let attempt = 0; attempt < 10; attempt += 1) {
    await scrollSurface(page, 1_000_000);
    const next = await settledLayout(page);
    if (JSON.stringify(next) === JSON.stringify(layout)) break;
    layout = next;
  }

  return layout;
}

/**
 * Reads the rendered rows once they have stopped moving. The list replaces rows and
 * corrects its estimated heights over several frames.
 */
async function settledLayout(page) {
  const startedAt = Date.now();
  let layout = await readLayout(page);
  let unchangedSince = startedAt;

  while (Date.now() - unchangedSince < 700) {
    assert(Date.now() - startedAt < 15_000, "The diff did not stop moving");
    await page.waitForTimeout(100);
    const next = await readLayout(page);
    if (JSON.stringify(next) !== JSON.stringify(layout)) unchangedSince = Date.now();
    layout = next;
  }

  return layout;
}

/** All positions are relative to the top of the visible surface. */
async function readLayout(page) {
  return page.evaluate(() => {
    const surface = document.querySelector(".diff-surface");
    const root = surface?.querySelector("diffs-container")?.shadowRoot;
    const code = root?.querySelector("[data-line]");
    if (!surface || !root || !code) return { height: 0, rows: [], style: "no code" };
    const surfaceTop = surface.getBoundingClientRect().top;
    const { fontSize, lineHeight } = getComputedStyle(code);
    const card = surface
      .querySelector('[data-comment-id="code-size-comment"]')
      ?.getBoundingClientRect();

    return {
      card: card
        ? { bottom: card.bottom - surfaceTop, top: card.top - surfaceTop }
        : undefined,
      height: surface.clientHeight,
      maxScrollTop: surface.scrollHeight - surface.clientHeight,
      rows: Array.from(root.querySelectorAll("[data-column-number]"), (row) => {
        const { bottom, top } = row.getBoundingClientRect();
        return {
          bottom: bottom - surfaceTop,
          line: Number(row.getAttribute("data-column-number")),
          top: top - surfaceTop
        };
      }),
      selected: Array.from(
        root.querySelectorAll("[data-column-number][data-selected-line]"),
        (row) => Number(row.getAttribute("data-column-number"))
      ),
      style: `${fontSize}/${lineHeight}`
    };
  });
}

async function sendInit(page, fontSizePx, wrapLines = true) {
  await page.evaluate(
    async ([size, wrap]) => {
      const { diffSurfaceThemeTokens } = await import("/src/surface-theme.ts");
      window.__difftrayReceive({
        diffMode: "unified",
        kind: "init",
        showFileHeader: true,
        theme: { ...diffSurfaceThemeTokens("light"), fontSizePx: size },
        wrapLines: wrap
      });
    },
    [fontSizePx, wrapLines]
  );
}

/** Shows an added file in which most lines wrap, and waits for its first rows. */
async function showFile(page, message, lineCount = fileLines) {
  const lines = Array.from(
    { length: lineCount },
    (_, index) => `+const v${String(index)} = "${"long word ".repeat((index % 7) * 3)}";`
  );
  const path = `src/${message.diffHash}.ts`;
  await page.evaluate((sent) => window.__difftrayReceive(sent), {
    comments: [],
    kind: "show_file",
    patch: [
      `diff --git a/${path} b/${path}`,
      `--- a/${path}`,
      `+++ b/${path}`,
      `@@ -0,0 +1,${String(lineCount)} @@`,
      ...lines
    ].join("\n"),
    path,
    status: "added",
    ...message
  });
  await page
    .locator(".diff-surface__path")
    .filter({ hasText: path })
    .waitFor({ timeout: 10_000 });
  await page.locator(".diff-surface [data-line]").first().waitFor({ timeout: 10_000 });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}
