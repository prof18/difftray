import type { ReviewCommentView } from "@difftray/companion-protocol";

import type { DiffSurfaceHostMessage } from "./surface-bridge.js";
import { diffSurfaceThemeTokens } from "./surface-theme.js";

export type DiffSurfaceHarnessAction = {
  readonly detail: string;
  readonly label: string;
  readonly message: DiffSurfaceHostMessage;
};

type DiffSurfaceShowFileMessage = Extract<
  DiffSurfaceHostMessage,
  { readonly kind: "show_file" }
>;

export const harnessXssFixtureText =
  '<img src=x onerror="window.__difftrayHarnessXss = true">';

export function createDiffSurfaceHarnessActions(): readonly DiffSurfaceHarnessAction[] {
  return [
    {
      detail: "Apply the dark theme with wrapped unified lines.",
      label: "Dark theme",
      message: {
        kind: "init",
        diffMode: "unified",
        showFileHeader: true,
        theme: diffSurfaceThemeTokens("dark"),
        wrapLines: true
      }
    },
    {
      detail: "Apply light theme, unified mode, and line wrapping.",
      label: "Init",
      message: {
        diffMode: "unified",
        kind: "init",
        showFileHeader: true,
        theme: diffSurfaceThemeTokens("light"),
        wrapLines: true
      }
    },
    {
      detail: "Apply light theme, unified mode, and preserve long lines.",
      label: "Disable wrapping",
      message: {
        diffMode: "unified",
        kind: "init",
        showFileHeader: true,
        theme: diffSurfaceThemeTokens("light"),
        wrapLines: false
      }
    },
    {
      detail: "Load the HTML escaping fixture with one persisted comment.",
      label: "Show file",
      message: createFixtureShowFileMessage()
    },
    {
      detail: "Same fixture without comment selection.",
      label: "Show read-only file",
      message: { ...createFixtureShowFileMessage(), readOnly: true }
    },
    {
      detail:
        "Load a mixed context, deletion, and addition range fixture with hostile wrapping.",
      label: "Show range fixture",
      message: createRangeFixtureShowFileMessage()
    },
    {
      detail: "Load the large fixture and reveal additions line 4800.",
      label: "Load 5k patch at line 4800",
      message: createLargeFixtureShowFileAtLineMessage()
    },
    {
      detail: "Replace comments without changing the active file.",
      label: "Set comments",
      message: {
        comments: [fixtureComment({ body: "Updated from browser harness" })],
        kind: "set_comments"
      }
    },
    {
      detail: "Switch the surface into split mode.",
      label: "Set split mode",
      message: {
        diffMode: "split",
        kind: "set_diff_mode"
      }
    },
    {
      detail: "Compare lines without leading and trailing spaces.",
      label: "Ignore whitespace",
      message: { ignoreWhitespace: true, kind: "set_ignore_whitespace" }
    },
    {
      detail: "Compare lines exactly again.",
      label: "Show whitespace",
      message: { ignoreWhitespace: false, kind: "set_ignore_whitespace" }
    },
    {
      detail: "Highlight a draft review range on the additions side.",
      label: "Set draft",
      message: {
        draft: { lineEnd: 4, lineStart: 4, side: "additions" },
        kind: "set_draft"
      }
    },
    {
      detail: "Load a changed Markdown plan with hostile raw HTML and an image.",
      label: "Show Markdown file",
      message: createMarkdownFixtureShowFileMessage()
    },
    {
      detail: "Load an added HTML plan with scripts and remote resources.",
      label: "Show HTML file",
      message: createHtmlFixtureShowFileMessage()
    },
    {
      detail: "Show Markdown and HTML files rendered.",
      label: "Rendered view",
      message: { kind: "set_view_mode", viewMode: "rendered" }
    },
    {
      detail: "Show every file as a diff again.",
      label: "Diff view",
      message: { kind: "set_view_mode", viewMode: "diff" }
    }
  ];
}

export function createMarkdownFixtureShowFileMessage(): DiffSurfaceShowFileMessage {
  const newLines = [
    "# Harness plan",
    "",
    "Intro paragraph, now changed.",
    "",
    "- first item",
    "- second item",
    "",
    "<script>window.__difftrayHarnessXss = true</script>",
    "",
    "![diagram](https://hostile.invalid/harness.png) and [link](https://example.com/docs)"
  ];
  const oldLines = [...newLines.slice(0, 6)];
  oldLines[2] = "Intro paragraph.";

  return {
    comments: [
      fixtureComment({
        body: "Markdown block comment",
        diffHash: "harness-markdown",
        id: "harness-markdown-comment",
        lineEnd: 3,
        lineStart: 3,
        path: "docs/harness-plan.md",
        side: "additions"
      })
    ],
    diffHash: "harness-markdown",
    kind: "show_file",
    newText: `${newLines.join("\n")}\n`,
    oldText: `${oldLines.join("\n")}\n`,
    patch: [
      "diff --git a/docs/harness-plan.md b/docs/harness-plan.md",
      "--- a/docs/harness-plan.md",
      "+++ b/docs/harness-plan.md",
      "@@ -1,6 +1,10 @@",
      " # Harness plan",
      " ",
      "-Intro paragraph.",
      "+Intro paragraph, now changed.",
      " ",
      " - first item",
      " - second item",
      ...newLines.slice(6).map((line) => `+${line}`)
    ].join("\n"),
    path: "docs/harness-plan.md",
    status: "modified"
  };
}

export function createHtmlFixtureShowFileMessage(): DiffSurfaceShowFileMessage {
  const lines = [
    "<!doctype html>",
    "<html>",
    "<head>",
    "<style>#styled { color: rgb(1, 2, 3); }</style>",
    '<link rel="stylesheet" href="https://hostile.invalid/harness.css">',
    '<script>document.documentElement.textContent = "SCRIPT RAN";</script>',
    "</head>",
    "<body>",
    '<h1 id="styled">Harness HTML plan</h1>',
    '<img src="https://hostile.invalid/harness.png" onerror="document.body.textContent = \'SCRIPT RAN\'">',
    '<img src="/hostile-relative.png">',
    '<a id="harness-link" href="https://hostile.invalid/nav">link</a>',
    '<script>document.body.textContent = "SCRIPT RAN";</script>',
    "</body>",
    "</html>"
  ];

  return {
    comments: [],
    diffHash: "harness-html",
    kind: "show_file",
    newText: `${lines.join("\n")}\n`,
    patch: [
      "diff --git a/plan/harness-plan.html b/plan/harness-plan.html",
      "--- a/plan/harness-plan.html",
      "+++ b/plan/harness-plan.html",
      "@@ -0,0 +1,15 @@",
      ...lines.map((line) => `+${line}`)
    ].join("\n"),
    path: "plan/harness-plan.html",
    status: "added"
  };
}

export function createLargeFixtureShowFileMessage(): DiffSurfaceShowFileMessage {
  return {
    comments: [],
    diffHash: "harness-large-5000",
    kind: "show_file",
    patch: createLargeFixturePatch({ changedLines: 5_000 }),
    path: "src/large-fixture.ts",
    status: "added"
  };
}

export function createLargeFixtureShowFileAtLineMessage(): DiffSurfaceShowFileMessage {
  return {
    ...createLargeFixtureShowFileMessage(),
    diffHash: "harness-large-5000-scroll",
    scrollTo: { line: 4_800, side: "additions" }
  };
}

export function createRangeFixtureShowFileMessage(): DiffSurfaceShowFileMessage {
  const oldLines = [
    "export function reviewRange(input: string): string {",
    "  const normalized = input.trim();",
    '  const legacyLabel = "legacy";',
    "  return `${legacyLabel}: ${normalized}`;",
    "}",
    "",
    "// Keep this context line stable for range navigation."
  ];
  const newLines = [
    "export function reviewRange(input: string): string {",
    "  const normalized = input.trim();",
    "  const hostileLabel =",
    '    "a deliberately long replacement label that wraps across narrow browser harness columns without changing its deterministic contents";',
    "  return `${hostileLabel}: ${normalized}`;",
    "}",
    "",
    "// Keep this context line stable for range navigation.",
    "export const rangeFixtureReady = true;"
  ];

  return {
    comments: [],
    diffHash: "harness-range-fixture",
    kind: "show_file",
    newText: newLines.join("\n"),
    oldText: oldLines.join("\n"),
    patch: [
      "diff --git a/src/range-fixture.ts b/src/range-fixture.ts",
      "--- a/src/range-fixture.ts",
      "+++ b/src/range-fixture.ts",
      "@@ -1,7 +1,9 @@",
      " export function reviewRange(input: string): string {",
      "   const normalized = input.trim();",
      '-  const legacyLabel = "legacy";',
      "-  return `${legacyLabel}: ${normalized}`;",
      "+  const hostileLabel =",
      '+    "a deliberately long replacement label that wraps across narrow browser harness columns without changing its deterministic contents";',
      "+  return `${hostileLabel}: ${normalized}`;",
      " }",
      " ",
      " // Keep this context line stable for range navigation.",
      "+export const rangeFixtureReady = true;"
    ].join("\n"),
    path: "src/range-fixture.ts",
    status: "modified"
  };
}

export function createLargeFixturePatch({
  changedLines
}: {
  readonly changedLines: number;
}): string {
  const lines = [
    "diff --git a/src/large-fixture.ts b/src/large-fixture.ts",
    "--- a/src/large-fixture.ts",
    "+++ b/src/large-fixture.ts",
    `@@ -0,0 +1,${String(changedLines)} @@`
  ];

  for (let index = 0; index < changedLines; index += 1) {
    const lineIndex = String(index);

    lines.push(`+export const value${lineIndex} = "after-${lineIndex}";`);
  }

  return lines.join("\n");
}

function createFixtureShowFileMessage(): Extract<
  DiffSurfaceHostMessage,
  { readonly kind: "show_file" }
> {
  return {
    comments: [fixtureComment({})],
    diffHash: "harness-xss-fixture",
    kind: "show_file",
    newText: [
      'export const title = "Difftray Companion";',
      `export const escaped = '${harnessXssFixtureText}';`,
      "export const next = true;",
      "export const reviewed = true;"
    ].join("\n"),
    oldText: [
      'export const title = "Difftray";',
      "export const next = false;",
      "export const reviewed = false;"
    ].join("\n"),
    patch: [
      "diff --git a/src/harness-fixture.ts b/src/harness-fixture.ts",
      "--- a/src/harness-fixture.ts",
      "+++ b/src/harness-fixture.ts",
      "@@ -1,3 +1,4 @@",
      '-export const title = "Difftray";',
      '+export const title = "Difftray Companion";',
      `+export const escaped = '${harnessXssFixtureText}';`,
      "-export const next = false;",
      "+export const next = true;",
      "-export const reviewed = false;",
      "+export const reviewed = true;"
    ].join("\n"),
    path: "src/harness-fixture.ts",
    status: "modified"
  };
}

function fixtureComment({
  body = "Confirm the escaped HTML stays text-only.",
  ...overrides
}: Partial<
  Pick<
    ReviewCommentView,
    "body" | "diffHash" | "id" | "lineEnd" | "lineStart" | "path" | "side"
  >
>): ReviewCommentView {
  return {
    body,
    createdAt: "2026-07-03T00:00:00.000Z",
    createdBy: {
      kind: "agent",
      name: harnessXssFixtureText + " Reviewer".repeat(7),
      runId: "00000000-0000-4000-8000-000000000001"
    },
    lastEditedBy: { kind: "human" },
    diffHash: "harness-xss-fixture",
    id: "harness-comment-1",
    lineEnd: 4,
    lineStart: 4,
    path: "src/harness-fixture.ts",
    side: "additions",
    updatedAt: "2026-07-03T00:00:00.000Z",
    ...overrides
  };
}
