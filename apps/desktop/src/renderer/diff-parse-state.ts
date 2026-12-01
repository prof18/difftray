import { createDiffsRenderModel, type DiffsRenderModel } from "./diffs-renderer.js";

export type DiffParseState =
  | {
      readonly key: string;
      readonly status: "parsing";
    }
  | ReadyDiffParseState;

export type ReadyDiffParseState = {
  readonly key: string;
  readonly model: DiffsRenderModel;
  readonly parseMs: number;
  readonly status: "ready";
};

export type CreateReadyDiffParseStateInput = {
  readonly diffHash: string;
  readonly filePath: string;
  readonly ignoreWhitespace: boolean;
  readonly newText: string | undefined;
  readonly oldText: string | undefined;
  readonly parseKey: string;
  readonly parseTimeoutMs?: number;
  readonly patch: string;
  readonly previousPath: string | undefined;
  readonly status: ReviewFileView["status"];
};

export function createReadyDiffParseState({
  diffHash,
  filePath,
  ignoreWhitespace,
  newText,
  oldText,
  parseKey,
  parseTimeoutMs,
  patch,
  previousPath,
  status
}: CreateReadyDiffParseStateInput): ReadyDiffParseState {
  const parseStartedAt = performance.now();
  const model = createDiffsRenderModel({
    diffHash,
    filePath,
    ignoreWhitespace,
    ...(newText !== undefined ? { newText } : {}),
    ...(oldText !== undefined ? { oldText } : {}),
    ...(parseTimeoutMs !== undefined ? { parseTimeoutMs } : {}),
    patch,
    ...(previousPath !== undefined ? { previousPath } : {}),
    status
  });

  return {
    key: parseKey,
    model,
    parseMs: Math.round(performance.now() - parseStartedAt),
    status: "ready"
  };
}
