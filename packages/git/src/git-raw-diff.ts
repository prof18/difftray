export type NameStatusDiff = {
  readonly newMode?: string;
  readonly newObjectId?: string;
  readonly newPath: string;
  readonly oldMode?: string;
  readonly oldObjectId?: string;
  readonly oldPath?: string;
  readonly status: "added" | "deleted" | "modified" | "renamed";
};

export type DiffStat = {
  readonly additions: number;
  readonly binary?: true;
  readonly deletions: number;
};

export function parseRawDiffs(output: string): readonly NameStatusDiff[] {
  const records = output.split("\0").filter((record) => record.length > 0);
  const diffs: NameStatusDiff[] = [];

  for (let index = 0; index < records.length; index += 1) {
    const header = records[index];

    if (!header) {
      continue;
    }

    if (!header.startsWith(":")) {
      throw new Error(`Malformed Git raw diff record: ${header}`);
    }

    const [oldMode, newMode, oldObjectId, newObjectId, rawStatus] = header
      .slice(1)
      .split(" ");
    const statusCode = rawStatus?.[0] ?? "M";

    if (statusCode === "R") {
      const oldPath = records[index + 1];
      const newPath = records[index + 2];

      if (!oldPath || !newPath) {
        throw new Error("Git rename diff is missing a path.");
      }

      diffs.push({
        ...(newMode ? { newMode } : {}),
        ...(newObjectId ? { newObjectId } : {}),
        newPath,
        ...(oldMode ? { oldMode } : {}),
        ...(oldObjectId ? { oldObjectId } : {}),
        oldPath,
        status: "renamed"
      });
      index += 2;
      continue;
    }

    const pathRecord = records[index + 1];

    if (!pathRecord) {
      continue;
    }

    diffs.push({
      ...(newMode ? { newMode } : {}),
      ...(newObjectId ? { newObjectId } : {}),
      newPath: pathRecord,
      ...(oldMode ? { oldMode } : {}),
      ...(oldObjectId ? { oldObjectId } : {}),
      status: statusFromRawStatusCode(statusCode)
    });
    index += 1;
  }

  return diffs;
}

/** Parses `git diff --numstat -z`, whose paths are literal. */
export function parseDiffStats(output: string): ReadonlyMap<string, DiffStat> {
  const stats = new Map<string, DiffStat>();
  const records = output.split("\0");

  for (let index = 0; index < records.length; index += 1) {
    const [rawAdditions, rawDeletions, ...pathParts] = (records[index] ?? "").split("\t");
    let filePath = pathParts.join("\t");

    if (!rawAdditions || !rawDeletions) {
      continue;
    }

    // A rename leaves the path empty; the old and the new path follow.
    if (filePath.length === 0) {
      filePath = records[index + 2] ?? "";
      index += 2;
    }

    if (filePath.length === 0) {
      continue;
    }

    stats.set(filePath, {
      additions: numberStat(rawAdditions),
      // Numstat prints "-" instead of the line counts of a binary file.
      ...(rawAdditions === "-" ? { binary: true as const } : {}),
      deletions: numberStat(rawDeletions)
    });
  }

  return stats;
}

function statusFromRawStatusCode(code: string): NameStatusDiff["status"] {
  switch (code[0]) {
    case "A":
      return "added";
    case "D":
      return "deleted";
    case "R":
      return "renamed";
    case "M":
    default:
      return "modified";
  }
}

function numberStat(value: string): number {
  const parsed = Number(value);

  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}
