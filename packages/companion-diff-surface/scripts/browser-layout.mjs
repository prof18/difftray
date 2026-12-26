export function topLine({ rows }) {
  return rows.find(({ bottom }) => bottom > 1)?.line;
}

export function expectNoGaps({ rows }, name) {
  const gap = rows.findIndex(
    ({ top }, index) => index > 0 && Math.abs(top - rows[index - 1].bottom) > 0.6
  );
  assert(
    gap === -1,
    `Expected adjacent rows from ${name}, saw ${JSON.stringify(rows.slice(gap - 1, gap + 1))}`
  );
}

export async function scrollSurface(page, top) {
  await page.locator(".diff-surface").evaluate((surface, scrollTop) => {
    surface.scrollTop = scrollTop;
  }, top);
}

/** The file grows while its wrapped rows are measured, so one scroll can stop early. */
export async function scrollToEnd(page) {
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
export async function settledLayout(page) {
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
        const type = row.getAttribute("data-line-type");
        const isOld =
          type === "change-deletion" || row.closest("[data-deletions]") !== null;
        return {
          bottom: bottom - surfaceTop,
          line: Number(row.getAttribute("data-column-number")),
          side: isOld ? "deletions" : "additions",
          top: top - surfaceTop,
          type
        };
      }),
      scrollTop: surface.scrollTop,
      selected: Array.from(
        root.querySelectorAll("[data-column-number][data-selected-line]"),
        (row) => Number(row.getAttribute("data-column-number"))
      ),
      style: `${fontSize}/${lineHeight}`
    };
  });
}

export function assert(condition, message) {
  if (!condition) throw new Error(message);
}
