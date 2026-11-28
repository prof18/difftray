import { createHash } from "node:crypto";

export const PATCH_IDENTITY_VERSION = "difftray-file-patch-v1";

/**
 * Hashes one file's patch without blob ids and hunk positions, so a restack that
 * only moves the change keeps the same identity. A patch without a hunk (for
 * example a binary change) has no identity.
 */
export function createFilePatchIdentity(patch: string): string | null {
  // Carriage returns stay: they are part of the committed bytes.
  const lines = patch
    .replace(/\n+$/, "")
    .split("\n")
    .filter((line) => !line.startsWith("index "))
    .map((line) => (line.startsWith("@@") ? "@@" : line));
  if (!lines.some((line) => line === "@@")) return null;
  const digest = createHash("sha256").update(lines.join("\n"), "utf8").digest("hex");
  return `${PATCH_IDENTITY_VERSION}:${digest}`;
}
