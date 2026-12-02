import { resolveRenderedView, type RenderedViewSource } from "@difftray/rendered-view";

export type DiffViewMode = "diff" | "rendered";

/** The rendered side of a loaded Markdown or HTML file, or null. */
export function renderedViewSourceForFile(
  file: ReviewFileView | null | undefined
): RenderedViewSource | null {
  if (file?.patch === undefined) return null;
  return resolveRenderedView({
    newText: file.newText,
    oldText: file.oldText,
    path: file.path,
    status: file.status
  });
}

export function resolveDiffViewMode(input: {
  readonly available: boolean;
  readonly override: DiffViewMode | undefined;
  readonly renderMatchingFiles: boolean;
}): DiffViewMode {
  if (!input.available) return "diff";
  if (input.override !== undefined) return input.override;
  return input.renderMatchingFiles ? "rendered" : "diff";
}

export function renderedViewOverrideKey(projectId: string, path: string): string {
  return `${projectId}\u0000${path}`;
}
