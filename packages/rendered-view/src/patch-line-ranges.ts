export type LineRange = { readonly end: number; readonly start: number };
export type RemovedLineRange = LineRange & { readonly newAnchor: number };
export type PatchLineRanges = {
  readonly added: readonly LineRange[];
  readonly removed: readonly RemovedLineRange[];
};

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

export function patchLineRanges(patch: string): PatchLineRanges {
  const added: number[] = [];
  const removed: { anchor: number; line: number }[] = [];
  let oldLeft = 0;
  let newLeft = 0;
  let oldLine = 0;
  let newLine = 0;

  for (const line of patch.split("\n")) {
    if (oldLeft === 0 && newLeft === 0) {
      const match = HUNK_HEADER.exec(line);
      if (match === null) continue;
      oldLine = Number(match[1]);
      oldLeft = match[2] === undefined ? 1 : Number(match[2]);
      newLine = Number(match[3]);
      newLeft = match[4] === undefined ? 1 : Number(match[4]);
      if (newLeft === 0) newLine += 1;
      continue;
    }
    const first = line[0];
    if (first === "+") {
      added.push(newLine);
      newLine += 1;
      newLeft -= 1;
    } else if (first === "-") {
      removed.push({ anchor: newLine, line: oldLine });
      oldLine += 1;
      oldLeft -= 1;
    } else if (first !== "\\") {
      oldLine += 1;
      newLine += 1;
      oldLeft -= 1;
      newLeft -= 1;
    }
  }

  return { added: mergeAdded(added), removed: mergeRemoved(removed) };
}

export function rangeIntersects(
  ranges: readonly LineRange[],
  start: number,
  end: number
): boolean {
  return ranges.some((range) => range.start <= end && start <= range.end);
}

function mergeAdded(lines: readonly number[]): LineRange[] {
  const ranges: LineRange[] = [];
  for (const line of lines) {
    const last = ranges.at(-1);
    if (last !== undefined && last.end + 1 === line) {
      ranges[ranges.length - 1] = { end: line, start: last.start };
    } else {
      ranges.push({ end: line, start: line });
    }
  }
  return ranges;
}

function mergeRemoved(
  lines: readonly { readonly anchor: number; readonly line: number }[]
): RemovedLineRange[] {
  const ranges: RemovedLineRange[] = [];
  for (const { anchor, line } of lines) {
    const last = ranges.at(-1);
    if (last !== undefined && last.end + 1 === line) {
      ranges[ranges.length - 1] = {
        end: line,
        newAnchor: last.newAnchor,
        start: last.start
      };
    } else {
      ranges.push({ end: line, newAnchor: anchor, start: line });
    }
  }
  return ranges;
}
