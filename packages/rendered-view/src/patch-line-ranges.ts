export type LineRange = { readonly end: number; readonly start: number };

const HUNK_HEADER = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/** The new-side lines a patch adds, as ascending ranges. */
export function addedLineRanges(patch: string): LineRange[] {
  const ranges: LineRange[] = [];
  let oldLeft = 0;
  let newLeft = 0;
  let newLine = 0;

  for (const line of patch.split("\n")) {
    if (oldLeft === 0 && newLeft === 0) {
      const match = HUNK_HEADER.exec(line);
      if (match === null) continue;
      oldLeft = match[1] === undefined ? 1 : Number(match[1]);
      newLine = Number(match[2]);
      newLeft = match[3] === undefined ? 1 : Number(match[3]);
      continue;
    }
    const first = line[0];
    if (first === "+") {
      const last = ranges.at(-1);
      if (last !== undefined && last.end + 1 === newLine) {
        ranges[ranges.length - 1] = { end: newLine, start: last.start };
      } else {
        ranges.push({ end: newLine, start: newLine });
      }
      newLine += 1;
      newLeft -= 1;
    } else if (first === "-") {
      oldLeft -= 1;
    } else if (first !== "\\") {
      newLine += 1;
      oldLeft -= 1;
      newLeft -= 1;
    }
  }

  return ranges;
}

export function rangeIntersects(range: LineRange, start: number, end: number): boolean {
  return range.start <= end && start <= range.end;
}
