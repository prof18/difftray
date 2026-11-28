import { createHash } from "node:crypto";

import {
  reviewCommentReportItemTemplate,
  reviewCommentsEmptyReportTemplate,
  reviewCommentsReportTemplate,
  reviewFileCommentReportItemTemplate
} from "./review-comments-report-templates.js";

export {
  commonEditorPresets,
  findEditorPresetByLaunchConfig,
  listInstalledEditorPresets,
  type EditorLaunchConfigPreset,
  type EditorPreset,
  type InstalledEditorPresetInput
} from "./editor-presets.js";
export {
  EXCERPT_CONTEXT_LINES,
  EXCERPT_MAX_LINE_CHARS,
  EXCERPT_MAX_LINES,
  EXCERPT_VERSION,
  NOTE_EXCERPT_MAX_PATHS,
  buildFilesExcerpt,
  buildLineExcerpt,
  buildPatchExcerpt,
  learnExcerptSources,
  learnStatuses,
  parseFeedbackExcerpt,
  type BuildLineExcerptInput,
  type FeedbackExcerpt,
  type FeedbackExcerptFile,
  type LearnExcerptSource,
  type LearnStatus
} from "./feedback-excerpt.js";
export {
  PATCH_IDENTITY_VERSION,
  createFilePatchIdentity,
  matchFileComment,
  matchLineComment,
  type LineRange,
  type MatchFileCommentInput,
  type MatchLineCommentInput
} from "./feedback-anchor.js";
export {
  EARLIER_BODY_MAX_CHARS,
  LEARN_REPORT_TOP_PATHS,
  formatLearnReport,
  inlineCode,
  summarizeLearnReport,
  type LearnReportEarlierItem,
  type LearnReportInput,
  type LearnReportItem,
  type LearnReportItemKind,
  type LearnReportSummary
} from "./learn-report-format.js";
export {
  defaultRepositoryDiscoveryExclusions,
  isPathInsideApprovedRoot,
  shouldTraverseRepositoryDirectory
} from "./repository-discovery.js";
export {
  validateReviewCommentAnchor,
  type ReviewCommentAnchorRange,
  type ReviewCommentAnchorSide,
  type ValidateReviewCommentAnchorInput
} from "./review-comment-anchors.js";

const reviewTargetFingerprintVersion = "difftray-review-target-v1";
const reviewNoteScopeVersion = "note-scope-v1";
const reviewLineageVersion = "difftray-review-lineage-v1";
const fileDiffFingerprintVersion = "difftray-file-diff-v1";
const fileContentFingerprintVersion = "difftray-file-content-v1";

export type WorkingTreeReviewTarget = {
  readonly headRefName?: string;
  readonly headSha: string;
  readonly kind: "working_tree";
  readonly projectId: string;
};

export type BranchReviewTarget = {
  readonly baseRefName: string;
  readonly baseSha: string;
  readonly headRefName?: string;
  readonly headSha: string;
  readonly kind: "branch";
  readonly mergeBaseSha: string;
  readonly projectId: string;
};

export type CommitReviewTarget = {
  readonly commitSha: string;
  readonly commitShortSha: string;
  readonly commitSubject?: string;
  readonly headSha: string;
  readonly kind: "commit";
  readonly parentSha: string;
  readonly projectId: string;
};

export type ReviewTarget =
  BranchReviewTarget | CommitReviewTarget | WorkingTreeReviewTarget;

export type FileDiffStatus =
  "added" | "deleted" | "modified" | "mode_changed" | "renamed";

export type TextDiffContent = {
  readonly kind: "text";
  readonly newText?: string;
  readonly oldText?: string;
  readonly patch: string;
};

export type BinaryDiffContent = {
  readonly byteSize: number;
  readonly digest: string;
  readonly kind: "binary";
};

export type SymlinkDiffContent = {
  readonly kind: "symlink";
  readonly newTarget?: string;
  readonly oldTarget?: string;
};

export type SubmoduleDiffContent = {
  readonly kind: "submodule";
  readonly newCommit?: string;
  readonly oldCommit?: string;
};

export type ModeOnlyDiffContent = {
  readonly kind: "mode_only";
};

export type FileDiffContent =
  | BinaryDiffContent
  | ModeOnlyDiffContent
  | SubmoduleDiffContent
  | SymlinkDiffContent
  | TextDiffContent;

export type FileDiff = {
  readonly content: FileDiffContent;
  readonly generated?: boolean;
  readonly newMode?: string;
  readonly newPath: string;
  readonly oldMode?: string;
  readonly oldPath?: string;
  readonly status: FileDiffStatus;
};

export type ReviewMark = {
  readonly contentFingerprint?: string;
  readonly path: string;
  readonly previousPath?: string;
  readonly reviewedDiffHash: string;
  readonly reviewTargetId: string;
};

export type FileReviewState = {
  readonly diff: FileDiff;
  readonly diffHash: string;
  readonly generated: boolean;
  readonly invalidated: boolean;
  readonly path: string;
  readonly reviewable: boolean;
  readonly reviewed: boolean;
  readonly visible: boolean;
};

export type ReviewProgress = {
  readonly reviewedVisibleFiles: number;
  readonly totalVisibleReviewableFiles: number;
};

export type ReviewCommentSide = "additions" | "deletions";

export type ReviewCommentReportContextLine = {
  readonly kind: "commented" | "context";
  readonly lineNumber: number;
  readonly text: string;
};

export type ReviewCommentReportContext = {
  readonly lines: readonly ReviewCommentReportContextLine[];
  readonly side: ReviewCommentSide;
};

export type ReviewFeedbackActor =
  | { readonly kind: "human" }
  | { readonly kind: "agent"; readonly name: string; readonly runId: string };
export type ReviewFeedbackAttribution = {
  readonly createdBy?: ReviewFeedbackActor;
  readonly lastEditedBy?: ReviewFeedbackActor;
};

/** Printed right before the body of a comment whose code changed. */
export const OUTDATED_PROMPT_LINE =
  "Code changed since this comment; verify it still applies.";

export type ReviewCommentReportItem = ReviewFeedbackAttribution & {
  readonly body: string;
  readonly context?: ReviewCommentReportContext;
  readonly lineEnd: number;
  readonly lineStart: number;
  /** The stored excerpt no longer matches the code. */
  readonly outdated?: boolean;
  readonly path: string;
  readonly side: ReviewCommentSide;
};

export type ReviewFileCommentReportItem = ReviewFeedbackAttribution & {
  readonly body: string;
  /** The stored excerpt no longer matches the code. */
  readonly outdated?: boolean;
  readonly path: string;
};

export type ReviewCommentReportTarget =
  | {
      readonly baseRefName: string;
      readonly headRefName?: string;
      readonly headSha: string;
      readonly kind: "branch";
    }
  | {
      readonly commitSha: string;
      readonly commitShortSha?: string;
      readonly commitSubject?: string;
      readonly kind: "commit";
    }
  | {
      readonly headRefName?: string;
      readonly headSha: string;
      readonly kind: "working_tree";
    };

export type FormatReviewCommentsReportInput = {
  readonly comments: readonly ReviewCommentReportItem[];
  readonly fileComments?: readonly ReviewFileCommentReportItem[];
  readonly projectName: string;
  /** Files in the reviewed change, so overall notes can reach files without comments. */
  readonly reviewedPaths?: readonly string[];
  readonly reviewNote?: string;
  readonly reviewNoteLastEditedBy?: ReviewFeedbackActor;
  /** Tells the agent how to reproduce the reviewed diff; falls back to targetLabel. */
  readonly target?: ReviewCommentReportTarget;
  readonly targetLabel?: string;
};

export type GeneratedFileInput = {
  readonly path: string;
  readonly sample?: string;
};

export type GeneratedFileDetection = {
  readonly isGenerated: boolean;
  readonly reason?: "header" | "path_segment" | "suffix";
};

export type ResolveReviewStatesInput = {
  readonly diffs: readonly FileDiff[];
  readonly lineageMarks?: readonly ReviewMark[];
  readonly marks: readonly ReviewMark[];
  readonly reviewTarget: ReviewTarget;
  readonly showGeneratedFiles?: boolean;
};

export function createReviewTargetId(target: ReviewTarget): string {
  return `${reviewTargetFingerprintVersion}:${sha256(canonicalReviewTarget(target))}`;
}

export function createReviewNoteScopeId(target: ReviewTarget): string {
  return `${reviewNoteScopeVersion}:${sha256(canonicalReviewNoteScope(target))}`;
}

export function createReviewLineageId(target: ReviewTarget): string | undefined {
  const lineage = canonicalReviewLineage(target);
  return lineage ? `${reviewLineageVersion}:${sha256(lineage)}` : undefined;
}

export function createDiffHash(target: ReviewTarget, diff: FileDiff): string {
  return `${fileDiffFingerprintVersion}:${sha256([
    fileDiffFingerprintVersion,
    canonicalReviewTarget(target),
    canonicalFileDiff(diff)
  ])}`;
}

// Callers pass summary diffs, the same FileDiff values createDiffHash gets on the workspace load and mark paths.
export function createContentFingerprint(diff: FileDiff): string {
  return `${fileContentFingerprintVersion}:${sha256([
    fileContentFingerprintVersion,
    canonicalFileDiff(diff)
  ])}`;
}

export function detectGeneratedFile(input: GeneratedFileInput): GeneratedFileDetection {
  const normalizedPath = input.path.replaceAll("\\", "/");
  const basename = normalizedPath.split("/").at(-1) ?? normalizedPath;

  if (lockfileNames.has(basename)) {
    return { isGenerated: false };
  }

  const sample = input.sample?.slice(0, 20 * 1024);
  if (sample && generatedHeaderPattern.test(sample)) {
    return { isGenerated: true, reason: "header" };
  }

  if (highConfidenceGeneratedSuffixes.some((suffix) => basename.endsWith(suffix))) {
    return { isGenerated: true, reason: "suffix" };
  }

  const pathSegments = normalizedPath.split("/").map((segment) => segment.toLowerCase());
  if (pathSegments.some((segment) => highConfidenceGeneratedSegments.has(segment))) {
    return { isGenerated: true, reason: "path_segment" };
  }

  return { isGenerated: false };
}

export function resolveReviewStates(
  input: ResolveReviewStatesInput
): readonly FileReviewState[] {
  const reviewTargetId = createReviewTargetId(input.reviewTarget);
  const marksByPath = new Map<string, ReviewMark[]>();

  for (const mark of input.marks) {
    if (mark.reviewTargetId !== reviewTargetId) {
      continue;
    }

    const pathMarks = marksByPath.get(mark.path);

    if (pathMarks) {
      pathMarks.push(mark);
    } else {
      marksByPath.set(mark.path, [mark]);
    }
  }

  const lineageMarksByPath = new Map<string, ReviewMark[]>();

  for (const mark of input.lineageMarks ?? []) {
    if (mark.contentFingerprint === undefined) {
      continue;
    }

    const pathMarks = lineageMarksByPath.get(mark.path);

    if (pathMarks) {
      pathMarks.push(mark);
    } else {
      lineageMarksByPath.set(mark.path, [mark]);
    }
  }

  return input.diffs.map((diff) => {
    const diffHash = createDiffHash(input.reviewTarget, diff);
    const generatedSample = generatedDetectionSample(diff);
    const generated =
      diff.generated ??
      detectGeneratedFile({
        path: diff.newPath,
        ...(generatedSample !== undefined ? { sample: generatedSample } : {})
      }).isGenerated;
    const visible = input.showGeneratedFiles === true || !generated;
    const pathMarks = marksByPath.get(diff.newPath) ?? [];
    const lineagePathMarks = lineageMarksByPath.get(diff.newPath) ?? [];
    const reviewedHere = pathMarks.some((mark) => mark.reviewedDiffHash === diffHash);
    const contentFingerprint =
      !reviewedHere && lineagePathMarks.length > 0
        ? createContentFingerprint(diff)
        : undefined;
    const reviewed =
      reviewedHere ||
      lineagePathMarks.some((mark) => mark.contentFingerprint === contentFingerprint);

    return {
      diff,
      diffHash,
      generated,
      invalidated:
        !reviewed &&
        (pathMarks.some((mark) => mark.reviewedDiffHash !== diffHash) ||
          lineagePathMarks.length > 0),
      path: diff.newPath,
      reviewable: true,
      reviewed,
      visible
    };
  });
}

export function calculateProgress(states: readonly FileReviewState[]): ReviewProgress {
  const visibleReviewableStates = states.filter(
    (state) => state.visible && state.reviewable
  );

  return {
    reviewedVisibleFiles: visibleReviewableStates.filter((state) => state.reviewed)
      .length,
    totalVisibleReviewableFiles: visibleReviewableStates.length
  };
}

export function formatReviewCommentsReport(
  input: FormatReviewCommentsReportInput
): string {
  const fileComments = input.fileComments ?? [];
  const note = input.reviewNote?.trim() ?? "";
  const commentCount = input.comments.length + fileComments.length;
  const paths = [
    ...new Set([
      ...fileComments.map((comment) => comment.path),
      ...input.comments.map((comment) => comment.path)
    ])
  ].sort((left, right) => left.localeCompare(right));
  const items = paths.flatMap((path) => [
    ...fileComments
      .filter((comment) => comment.path === path)
      .map(
        (comment) => (index: number) => formatReviewFileCommentReportItem(comment, index)
      ),
    ...input.comments
      .filter((comment) => comment.path === path)
      .map((comment) => (index: number) => formatReviewCommentReportItem(comment, index))
  ]);
  const values = {
    comments:
      items.length === 0
        ? "No file or line comments; act on the overall review notes."
        : items.map((formatItem, index) => formatItem(index + 1)).join("\n"),
    feedbackCounts: formatFeedbackCounts(
      note.length > 0,
      fileComments.length,
      input.comments.length
    ),
    projectName: input.projectName,
    reviewNoteSection:
      note.length === 0
        ? ""
        : `\n## Overall review notes\n\n${input.reviewNoteLastEditedBy?.kind === "agent" ? `Last edited by agent: ${formatActorName(input.reviewNoteLastEditedBy.name)}\n\n` : ""}${formatCommentBody(note)}\n`,
    reviewedFiles: formatReviewedFiles(input.reviewedPaths ?? []),
    targetSection: formatTargetSection(input)
  };

  return renderTemplate(
    commentCount === 0 && note.length === 0
      ? reviewCommentsEmptyReportTemplate
      : reviewCommentsReportTemplate,
    values
  );
}

// Git allows control characters in filenames; escape them so a path cannot
// add report lines or terminal escape sequences.
function formatReportPath(path: string): string {
  return Array.from(path, (character) => {
    const code = character.charCodeAt(0);
    if (code >= 32 && (code < 127 || code > 159)) return character;
    if (character === "\n") return "\\n";
    if (character === "\r") return "\\r";
    if (character === "\t") return "\\t";
    return `\\u${code.toString(16).padStart(4, "0")}`;
  }).join("");
}

function formatActorName(name: string): string {
  return name.replace(/\s+/g, " ").replace(/[\\`*_{}[\]()<>#!|]/g, "\\$&");
}
function formatReportAttribution(item: ReviewFeedbackAttribution): string {
  const creator = item.createdBy;
  const editor = item.lastEditedBy;
  const parts: string[] = [];
  if (creator?.kind === "agent") parts.push(`Agent: ${formatActorName(creator.name)}`);
  if (
    editor &&
    JSON.stringify(editor) !== JSON.stringify(creator) &&
    (creator?.kind === "agent" || editor.kind === "agent")
  )
    parts.push(
      `edited by ${editor.kind === "human" ? "human" : `agent: ${formatActorName(editor.name)}`}`
    );
  return parts.length ? `${parts.join(" · ")}\n` : "";
}

function formatOutdatedLine(item: { readonly outdated?: boolean }): string {
  return item.outdated === true ? `${OUTDATED_PROMPT_LINE}\n\n` : "";
}

function formatReviewFileCommentReportItem(
  comment: ReviewFileCommentReportItem,
  index: number
): string {
  return renderTemplate(reviewFileCommentReportItemTemplate, {
    commentBody: `${formatOutdatedLine(comment)}${formatReportAttribution(comment)}${formatCommentBody(comment.body)}`,
    index: String(index),
    path: formatReportPath(comment.path)
  });
}

function formatReviewCommentReportItem(
  comment: ReviewCommentReportItem,
  index: number
): string {
  return renderTemplate(reviewCommentReportItemTemplate, {
    commentBody: `${formatOutdatedLine(comment)}${formatReportAttribution(comment)}${formatCommentBody(comment.body)}`,
    diffContext: formatCommentContext(comment),
    index: String(index),
    location: formatCommentLocation(comment),
    path: formatReportPath(comment.path)
  });
}

function formatCommentLocation(comment: ReviewCommentReportItem): string {
  const sideLabel = comment.side === "additions" ? "new" : "old";
  const lineLabel = comment.lineStart === comment.lineEnd ? "line" : "lines";
  const range =
    comment.lineStart === comment.lineEnd
      ? String(comment.lineStart)
      : `${String(comment.lineStart)}-${String(comment.lineEnd)}`;

  return `${sideLabel} ${lineLabel} ${range}`;
}

export const maxReportedPaths = 100;

function formatTargetSection(input: FormatReviewCommentsReportInput): string {
  const target = input.target;

  if (!target) {
    return `Reviewed change: ${input.targetLabel ?? "current local git diff"}`;
  }

  switch (target.kind) {
    case "branch": {
      const head = target.headRefName ? `branch \`${target.headRefName}\`` : "`HEAD`";

      return [
        `Reviewed change: ${head} against \`${target.baseRefName}\` (commits since their merge base)`,
        `Show it with: \`git diff ${target.baseRefName}...${target.headSha}\``
      ].join("\n");
    }
    case "commit": {
      const shortSha = target.commitShortSha ?? target.commitSha.slice(0, 12);
      const subject = target.commitSubject ? ` "${target.commitSubject}"` : "";

      return [
        `Reviewed change: commit \`${shortSha}\`${subject}`,
        `Show it with: \`git show ${target.commitSha}\``,
        "This commit may be behind HEAD: apply the feedback to the current code, and don't amend or rewrite history unless asked."
      ].join("\n");
    }
    case "working_tree": {
      const base = target.headRefName
        ? `on branch \`${target.headRefName}\``
        : `on top of \`${target.headSha.slice(0, 12)}\``;

      return [
        `Reviewed change: uncommitted changes ${base}`,
        "Show it with: `git diff HEAD`, plus untracked files from `git status`"
      ].join("\n");
    }
  }
}

function formatReviewedFiles(paths: readonly string[]): string {
  if (paths.length === 0) {
    return "";
  }

  const listed = paths
    .slice(0, maxReportedPaths)
    .map((path) => `\`${formatReportPath(path)}\``)
    .join(", ");
  const remaining = paths.length - maxReportedPaths;
  const more = remaining > 0 ? `, and ${String(remaining)} more` : "";

  return `\nFiles in the change (${String(paths.length)}): ${listed}${more}`;
}

function formatFeedbackCounts(
  hasNote: boolean,
  fileCommentCount: number,
  lineCommentCount: number
): string {
  const parts = [
    hasNote ? "1 overall note" : "",
    countLabel(fileCommentCount, "file comment"),
    countLabel(lineCommentCount, "line comment")
  ].filter((part) => part.length > 0);

  return parts.length === 0 ? "none" : parts.join(", ");
}

function countLabel(count: number, noun: string): string {
  if (count === 0) {
    return "";
  }

  return `${String(count)} ${noun}${count === 1 ? "" : "s"}`;
}

function formatCommentBody(body: string): string {
  const normalizedBody = body.trim();

  if (normalizedBody.length === 0) {
    return "> (No comment body)";
  }

  return normalizedBody
    .split("\n")
    .map((line) => (line.trim().length === 0 ? ">" : `> ${line}`))
    .join("\n");
}

function formatCommentContext(comment: ReviewCommentReportItem): string {
  const context = comment.context;

  if (!context || context.lines.length === 0) {
    return "";
  }

  const lineNumberWidth = Math.max(
    ...context.lines.map((line) => String(line.lineNumber).length)
  );

  const longestBacktickRun = Math.max(
    0,
    ...context.lines.flatMap((line) =>
      (line.text.match(/`+/g) ?? []).map((run) => run.length)
    )
  );
  const fence = "`".repeat(Math.max(3, longestBacktickRun + 1));

  return [
    "",
    "",
    `${fence}text`,
    ...context.lines.map((line) => {
      const marker = line.kind === "commented" ? ">" : " ";
      const lineNumber = String(line.lineNumber).padStart(lineNumberWidth, " ");

      return `${marker} ${lineNumber} ${line.text}`;
    }),
    fence
  ].join("\n");
}

function renderTemplate(
  template: string,
  values: Readonly<Record<string, string | undefined>>
): string {
  return template.replace(templatePlaceholderPattern, (placeholder, key: string) => {
    const value = values[key];

    if (value === undefined) {
      throw new Error(`Missing value for template placeholder ${placeholder}`);
    }

    return value;
  });
}

const templatePlaceholderPattern = /\{\{([A-Za-z][A-Za-z0-9_]*)\}\}/gu;

function canonicalReviewTarget(target: ReviewTarget): readonly unknown[] {
  switch (target.kind) {
    case "branch":
      return [
        reviewTargetFingerprintVersion,
        target.projectId,
        target.kind,
        target.baseRefName,
        target.baseSha,
        target.headRefName ?? null,
        target.headSha,
        target.mergeBaseSha
      ];
    case "commit":
      return [
        reviewTargetFingerprintVersion,
        target.projectId,
        target.kind,
        target.parentSha,
        target.commitSha
      ];
    case "working_tree":
      return [
        reviewTargetFingerprintVersion,
        target.projectId,
        target.kind,
        target.headRefName ?? null,
        target.headSha
      ];
  }
}

function canonicalReviewNoteScope(target: ReviewTarget): readonly unknown[] {
  switch (target.kind) {
    case "branch":
      return [
        reviewNoteScopeVersion,
        target.projectId,
        target.kind,
        target.baseRefName,
        target.headRefName ?? target.headSha
      ];
    case "commit":
      return [reviewNoteScopeVersion, target.projectId, target.kind, target.commitSha];
    case "working_tree":
      return [
        reviewNoteScopeVersion,
        target.projectId,
        target.kind,
        target.headRefName ?? target.headSha
      ];
  }
}

function canonicalReviewLineage(target: ReviewTarget): readonly unknown[] | undefined {
  if (target.kind === "commit" || !target.headRefName) {
    return undefined;
  }

  return target.kind === "branch"
    ? [
        reviewLineageVersion,
        target.projectId,
        target.kind,
        target.baseRefName,
        target.headRefName
      ]
    : [reviewLineageVersion, target.projectId, target.kind, target.headRefName];
}

function canonicalFileDiff(diff: FileDiff): readonly unknown[] {
  return [
    diff.status,
    diff.oldPath ?? null,
    diff.newPath,
    diff.oldMode ?? null,
    diff.newMode ?? null,
    canonicalContent(diff.content)
  ];
}

function generatedDetectionSample(diff: FileDiff): string | undefined {
  if (diff.content.kind !== "text") {
    return undefined;
  }

  return diff.content.newText ?? diff.content.oldText ?? diff.content.patch;
}

function canonicalContent(content: FileDiffContent): readonly unknown[] {
  switch (content.kind) {
    case "binary":
      return [content.kind, content.byteSize, content.digest];
    case "mode_only":
      return [content.kind];
    case "submodule":
      return [content.kind, content.oldCommit ?? null, content.newCommit ?? null];
    case "symlink":
      return [content.kind, content.oldTarget ?? null, content.newTarget ?? null];
    case "text":
      return [content.kind, normalizeLineEndings(content.patch)];
  }
}

function normalizeLineEndings(value: string): string {
  return value.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
}

function sha256(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value), "utf8").digest("hex");
}

const lockfileNames = new Set([
  "Cargo.lock",
  "Gemfile.lock",
  "Pipfile.lock",
  "composer.lock",
  "package-lock.json",
  "pnpm-lock.yaml",
  "pubspec.lock",
  "yarn.lock"
]);

const generatedHeaderPattern =
  /\b(@generated|auto-generated|automatically generated|code generated by|do not edit)\b/i;

const highConfidenceGeneratedSuffixes = [
  ".designer.cs",
  ".g.dart",
  ".generated.cs",
  ".generated.js",
  ".generated.jsx",
  ".generated.kt",
  ".generated.swift",
  ".generated.ts",
  ".generated.tsx",
  ".pb.cc",
  ".pb.go",
  ".pb.h",
  ".pb.swift"
] as const;

const highConfidenceGeneratedSegments = new Set([
  "__generated__",
  "generated",
  "generated-src",
  "generated-sources"
]);
