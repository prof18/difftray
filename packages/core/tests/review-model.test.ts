import { describe, expect, it } from "vitest";

import {
  calculateProgress,
  createContentFingerprint,
  createDiffHash,
  createReviewLineageId,
  createReviewNoteScopeId,
  createReviewTargetId,
  detectGeneratedFile,
  formatReviewCommentsReport,
  OUTDATED_PROMPT_LINE,
  resolveReviewStates,
  type FileDiff,
  type ReviewMark,
  type ReviewTarget
} from "../src/index.js";

const workingTreeTarget = {
  headRefName: "main",
  headSha: "1111111111111111111111111111111111111111",
  kind: "working_tree",
  projectId: "project-a"
} satisfies ReviewTarget;

const branchTarget = {
  baseRefName: "origin/main",
  baseSha: "2222222222222222222222222222222222222222",
  headRefName: "feature/review",
  headSha: "3333333333333333333333333333333333333333",
  kind: "branch",
  mergeBaseSha: "4444444444444444444444444444444444444444",
  projectId: "project-a"
} satisfies ReviewTarget;

const commitTarget = {
  commitSha: "6666666666666666666666666666666666666666",
  commitShortSha: "6666666",
  commitSubject: "Change focused file",
  headSha: "6666666666666666666666666666666666666666",
  kind: "commit",
  parentSha: "5555555555555555555555555555555555555555",
  projectId: "project-a"
} satisfies ReviewTarget;

const textDiff = {
  content: {
    kind: "text",
    patch: "@@ -1 +1 @@\n-old\n+new\n"
  },
  newPath: "src/example.ts",
  status: "modified"
} satisfies FileDiff;

describe("review target identity", () => {
  it("creates stable ids for equivalent review targets", () => {
    expect(createReviewTargetId(workingTreeTarget)).toBe(
      createReviewTargetId({ ...workingTreeTarget })
    );
  });

  it("includes branch base and merge-base identity", () => {
    expect(createReviewTargetId(branchTarget)).not.toBe(
      createReviewTargetId({
        ...branchTarget,
        mergeBaseSha: "5555555555555555555555555555555555555555"
      })
    );
  });

  it("includes commit parent and selected commit identity", () => {
    expect(createReviewTargetId(commitTarget)).not.toBe(
      createReviewTargetId({
        ...commitTarget,
        parentSha: "7777777777777777777777777777777777777777"
      })
    );
  });
});

describe("diff hashes", () => {
  it("are stable for the same file diff", () => {
    expect(createDiffHash(workingTreeTarget, textDiff)).toBe(
      createDiffHash(workingTreeTarget, { ...textDiff })
    );
  });

  it("change when the textual patch changes", () => {
    expect(createDiffHash(workingTreeTarget, textDiff)).not.toBe(
      createDiffHash(workingTreeTarget, {
        ...textDiff,
        content: { kind: "text", patch: "@@ -1 +1 @@\n-old\n+newer\n" }
      })
    );
  });

  it("normalizes CRLF textual patches to LF", () => {
    expect(createDiffHash(workingTreeTarget, textDiff)).toBe(
      createDiffHash(workingTreeTarget, {
        ...textDiff,
        content: { kind: "text", patch: "@@ -1 +1 @@\r\n-old\r\n+new\r\n" }
      })
    );
  });

  it("does not include context snapshot text in review identity", () => {
    expect(createDiffHash(workingTreeTarget, textDiff)).toBe(
      createDiffHash(workingTreeTarget, {
        ...textDiff,
        content: {
          kind: "text",
          newText: "new\nunchanged helper\n",
          oldText: "old\nunchanged helper\n",
          patch: textDiff.content.patch
        }
      })
    );
  });

  it("is scoped to the review target", () => {
    expect(createDiffHash(workingTreeTarget, textDiff)).not.toBe(
      createDiffHash(branchTarget, textDiff)
    );
  });

  it("includes paths and rename metadata", () => {
    expect(createDiffHash(workingTreeTarget, textDiff)).not.toBe(
      createDiffHash(workingTreeTarget, {
        ...textDiff,
        newPath: "src/renamed.ts",
        oldPath: "src/example.ts",
        status: "renamed"
      })
    );
  });

  it("fingerprints binary content by size and digest", () => {
    const binaryDiff = {
      content: {
        byteSize: 4,
        digest: "binary-content-sha",
        kind: "binary"
      },
      newPath: "assets/logo.png",
      status: "modified"
    } satisfies FileDiff;

    expect(createDiffHash(workingTreeTarget, binaryDiff)).not.toBe(
      createDiffHash(workingTreeTarget, {
        ...binaryDiff,
        content: { ...binaryDiff.content, digest: "other-binary-content-sha" }
      })
    );
  });

  it("fingerprints symlink, submodule, and mode-only changes explicitly", () => {
    const symlinkHash = createDiffHash(workingTreeTarget, {
      content: {
        kind: "symlink",
        newTarget: "../new-target",
        oldTarget: "../old-target"
      },
      newPath: "linked",
      status: "modified"
    });
    const submoduleHash = createDiffHash(workingTreeTarget, {
      content: { kind: "submodule", newCommit: "bbb", oldCommit: "aaa" },
      newPath: "vendor/module",
      status: "modified"
    });
    const modeHash = createDiffHash(workingTreeTarget, {
      content: { kind: "mode_only" },
      newMode: "100755",
      newPath: "script.sh",
      oldMode: "100644",
      status: "mode_changed"
    });

    expect(new Set([symlinkHash, submoduleHash, modeHash]).size).toBe(3);
  });
});

describe("generated file detection", () => {
  it("detects high-confidence generated headers and paths", () => {
    expect(
      detectGeneratedFile({
        path: "Sources/Generated/user.pb.swift",
        sample: "// Code generated by protoc. DO NOT EDIT.\n"
      }).isGenerated
    ).toBe(true);
  });

  it("does not classify lockfiles as generated", () => {
    expect(detectGeneratedFile({ path: "pnpm-lock.yaml" }).isGenerated).toBe(false);
    expect(detectGeneratedFile({ path: "package-lock.json" }).isGenerated).toBe(false);
  });

  it("uses text snapshot headers when resolving generated-file visibility", () => {
    const states = resolveReviewStates({
      diffs: [
        {
          content: {
            kind: "text",
            newText: "// Code generated by schema compiler. DO NOT EDIT.\nexport {}\n",
            patch:
              "@@ -0,0 +1,2 @@\n+// Code generated by schema compiler. DO NOT EDIT.\n+export {}\n"
          },
          newPath: "src/schema.ts",
          status: "added"
        }
      ],
      marks: [],
      reviewTarget: workingTreeTarget
    });

    expect(states[0]).toEqual(
      expect.objectContaining({
        generated: true,
        visible: false
      })
    );
  });
});

describe("review state and progress", () => {
  const generatedDiff = {
    content: { kind: "text", patch: "+ generated\n" },
    generated: true,
    newPath: "src/generated/schema.pb.swift",
    status: "added"
  } satisfies FileDiff;

  const currentDiffs = [textDiff, generatedDiff] as const;

  it("marks files reviewed only when target and hash match", () => {
    const targetId = createReviewTargetId(workingTreeTarget);
    const reviewedDiffHash = createDiffHash(workingTreeTarget, textDiff);
    const marks = [
      {
        path: textDiff.newPath,
        reviewedDiffHash,
        reviewTargetId: targetId
      }
    ] satisfies readonly ReviewMark[];

    const states = resolveReviewStates({
      diffs: currentDiffs,
      marks,
      reviewTarget: workingTreeTarget
    });

    expect(states).toEqual([
      expect.objectContaining({ path: textDiff.newPath, reviewed: true }),
      expect.objectContaining({ path: generatedDiff.newPath, reviewed: false })
    ]);
  });

  it("invalidates review when the current hash changes", () => {
    const targetId = createReviewTargetId(workingTreeTarget);
    const staleHash = createDiffHash(workingTreeTarget, textDiff);
    const changedDiff = {
      ...textDiff,
      content: { kind: "text", patch: "+ changed after review\n" }
    } satisfies FileDiff;

    const states = resolveReviewStates({
      diffs: [changedDiff],
      marks: [
        {
          path: changedDiff.newPath,
          reviewedDiffHash: staleHash,
          reviewTargetId: targetId
        }
      ],
      reviewTarget: workingTreeTarget
    });

    expect(states[0]).toEqual(
      expect.objectContaining({ invalidated: true, reviewed: false })
    );
  });

  it("excludes hidden generated files from progress by default", () => {
    const states = resolveReviewStates({
      diffs: currentDiffs,
      marks: [
        {
          path: textDiff.newPath,
          reviewedDiffHash: createDiffHash(workingTreeTarget, textDiff),
          reviewTargetId: createReviewTargetId(workingTreeTarget)
        }
      ],
      reviewTarget: workingTreeTarget
    });

    expect(calculateProgress(states)).toEqual({
      reviewedVisibleFiles: 1,
      totalVisibleReviewableFiles: 1
    });
  });

  it("counts generated files when they are visible", () => {
    const states = resolveReviewStates({
      diffs: currentDiffs,
      marks: [],
      reviewTarget: workingTreeTarget,
      showGeneratedFiles: true
    });

    expect(calculateProgress(states)).toEqual({
      reviewedVisibleFiles: 0,
      totalVisibleReviewableFiles: 2
    });
  });
});

describe("review comment reports", () => {
  const taskSection = [
    "## Task",
    "",
    "Apply the reviewer's feedback below to this repository's working tree. Don't commit unless asked.",
    "",
    "The feedback has three scopes:",
    "- Overall review notes apply to the whole reviewed change, including files that have no comments. If there are no numbered items, act on the notes themselves.",
    '- File comments ("whole file") apply to the entire file.',
    '- Line comments target specific lines. "new" lines are numbered in the changed version of the file. "old" lines are numbered in the base revision and may since have been deleted or moved.',
    "",
    "When scopes disagree, the narrower one wins. Code may have moved since the review, so treat paths and line numbers as hints and locate lines by the quoted code. In each code excerpt, lines marked `>` are the ones the reviewer selected; the other lines are surrounding context.",
    "",
    "Weigh the feedback instead of applying it mechanically. Check every request, the overall notes included, against the code before you act on it. If a change doesn't make sense for the implementation, for example because it would introduce a bug, break behavior or a contract other code relies on, or rest on a misreading of the code, don't make it, and explain why in your report. If you see a better alternative, describe it in your report; don't implement it unless the reviewer asked for it. Disagreeing on style or approach is not a reason to decline: follow the reviewer's preference, and mention your concern in the recap if it matters.",
    "",
    "For each item:",
    "- Apply the reviewer's intent when it is reasonably clear and holds up against the code, and state any assumption you make.",
    "- If an item only asks a question, answer it in your report and don't edit for it.",
    "- If an item asks a question and also requests a change, make the change if it holds up, then answer the question.",
    "- If an item is still ambiguous after reading the code, don't edit for it: apply the other items, then ask all open questions, and the changes you would decline, together in one message. If you can't ask the user, report those items as unresolved or declined.",
    "- If two items conflict, don't pick one silently; ask, or report the conflict.",
    "- Change only what the feedback asks for, and don't revert or discard other uncommitted work in the tree.",
    "- Run the checks and tests relevant to your edits. If you can't run them, say so in your report.",
    "",
    "## Report back",
    "",
    "When you're done, end with a recap:",
    "- How the overall review notes were addressed, if any were given, including any part you declined and why.",
    "- For each numbered item: addressed (with any assumptions), answered, declined and why, or unresolved and why.",
    "- Which checks and tests you ran."
  ];

  it("formats review comments as an agent-ready report", () => {
    expect(
      formatReviewCommentsReport({
        comments: [
          {
            body: "Validate role before putting it in the token.",
            context: {
              lines: [
                {
                  kind: "context",
                  lineNumber: 10,
                  text: "const input = readAuthInput(request);"
                },
                {
                  kind: "context",
                  lineNumber: 11,
                  text: "const token = createToken({"
                },
                {
                  kind: "commented",
                  lineNumber: 12,
                  text: "  role: input.role"
                },
                {
                  kind: "context",
                  lineNumber: 13,
                  text: "});"
                }
              ],
              side: "additions"
            },
            lineEnd: 12,
            lineStart: 12,
            path: "src/auth.ts",
            side: "additions"
          },
          {
            body: "This branch is no longer used; remove the fallback too.",
            context: {
              lines: [
                {
                  kind: "context",
                  lineNumber: 29,
                  text: "if (cachedUser) {"
                },
                {
                  kind: "commented",
                  lineNumber: 30,
                  text: "  return cachedUser;"
                },
                {
                  kind: "commented",
                  lineNumber: 31,
                  text: "}"
                },
                {
                  kind: "commented",
                  lineNumber: 32,
                  text: "return anonymousUser;"
                }
              ],
              side: "deletions"
            },
            lineEnd: 32,
            lineStart: 30,
            path: "src/auth.ts",
            side: "deletions"
          },
          {
            body: "Please add a regression test for the empty state.",
            lineEnd: 8,
            lineStart: 8,
            path: "src/ui.tsx",
            side: "additions"
          }
        ],
        projectName: "Difftray",
        reviewedPaths: ["src/auth.ts", "src/session.ts", "src/ui.tsx"],
        target: { headRefName: "main", headSha: "a".repeat(40), kind: "working_tree" }
      })
    ).toBe(
      [
        "# Difftray Review Feedback",
        "",
        "Project: Difftray",
        "Reviewed change: uncommitted changes on branch `main`",
        "Show it with: `git diff HEAD`, plus untracked files from `git status`",
        "Files in the change (3): `src/auth.ts`, `src/session.ts`, `src/ui.tsx`",
        "Feedback: 3 line comments",
        "",
        ...taskSection,
        "",
        "## Items",
        "",
        "### 1. `src/auth.ts` (new line 12)",
        "",
        "> Validate role before putting it in the token.",
        "",
        "```text",
        "  10 const input = readAuthInput(request);",
        "  11 const token = createToken({",
        "> 12   role: input.role",
        "  13 });",
        "```",
        "",
        "### 2. `src/auth.ts` (old lines 30-32)",
        "",
        "> This branch is no longer used; remove the fallback too.",
        "",
        "```text",
        "  29 if (cachedUser) {",
        "> 30   return cachedUser;",
        "> 31 }",
        "> 32 return anonymousUser;",
        "```",
        "",
        "### 3. `src/ui.tsx` (new line 8)",
        "",
        "> Please add a regression test for the empty state.",
        ""
      ].join("\n")
    );
  });

  it("flags outdated line and file comments right before their bodies", () => {
    expect(OUTDATED_PROMPT_LINE).toBe(
      "Code changed since this comment; verify it still applies."
    );
    const report = formatReviewCommentsReport({
      comments: [
        {
          body: "Rename this.",
          context: {
            lines: [
              { kind: "context", lineNumber: 4, text: "const before = 1;" },
              { kind: "commented", lineNumber: 5, text: "const stored = 2;" }
            ],
            side: "additions"
          },
          lineEnd: 5,
          lineStart: 5,
          outdated: true,
          path: "src/a.ts",
          side: "additions"
        },
        {
          body: "Keep this.",
          lineEnd: 9,
          lineStart: 9,
          path: "src/a.ts",
          side: "additions"
        }
      ],
      fileComments: [
        { body: "Split this file.", outdated: true, path: "src/a.ts" },
        { body: "Needs docs.", path: "README.md" }
      ],
      projectName: "Difftray"
    });

    expect(report).toContain(`${OUTDATED_PROMPT_LINE}\n\n> Rename this.`);
    expect(report).toContain(`${OUTDATED_PROMPT_LINE}\n\n> Split this file.`);
    expect(report).toContain("const stored = 2;");
    expect(report.split(OUTDATED_PROMPT_LINE)).toHaveLength(3);
    expect(report).not.toContain(`${OUTDATED_PROMPT_LINE}\n\n> Keep this.`);
    expect(report).not.toContain(`${OUTDATED_PROMPT_LINE}\n\n> Needs docs.`);
  });

  it("tells the agent how to reproduce a branch comparison", () => {
    const report = formatReviewCommentsReport({
      comments: [],
      fileComments: [{ body: "Needs docs.", path: "README.md" }],
      projectName: "Difftray",
      target: {
        baseRefName: "origin/main",
        headRefName: "feature/x",
        headSha: "b".repeat(40),
        kind: "branch"
      }
    });

    expect(report).toContain(
      [
        "Reviewed change: branch `feature/x` against `origin/main` (commits since their merge base)",
        `Show it with: \`git diff origin/main...${"b".repeat(40)}\``,
        "Feedback: 1 file comment"
      ].join("\n")
    );
  });

  it("tells the agent not to rewrite history for a commit review", () => {
    const report = formatReviewCommentsReport({
      comments: [],
      fileComments: [{ body: "Needs docs.", path: "README.md" }],
      projectName: "Difftray",
      target: {
        commitSha: "c".repeat(40),
        commitShortSha: "ccccccc",
        commitSubject: "Add login",
        kind: "commit"
      }
    });

    expect(report).toContain(
      [
        'Reviewed change: commit `ccccccc` "Add login"',
        `Show it with: \`git show ${"c".repeat(40)}\``,
        "This commit may be behind HEAD: apply the feedback to the current code, and don't amend or rewrite history unless asked."
      ].join("\n")
    );
  });

  it("names the base commit of a detached working tree", () => {
    const report = formatReviewCommentsReport({
      comments: [],
      fileComments: [{ body: "Needs docs.", path: "README.md" }],
      projectName: "Difftray",
      target: { headSha: "d".repeat(40), kind: "working_tree" }
    });

    expect(report).toContain(
      `Reviewed change: uncommitted changes on top of \`${"d".repeat(12)}\``
    );
  });

  it("falls back to the target label when no target is given", () => {
    const report = formatReviewCommentsReport({
      comments: [],
      fileComments: [{ body: "Needs docs.", path: "README.md" }],
      projectName: "Difftray",
      targetLabel: "Git changes"
    });

    expect(report).toContain(
      "Project: Difftray\nReviewed change: Git changes\nFeedback:"
    );
    expect(report).not.toContain("Show it with:");
    expect(report).not.toContain("Files in the change");
  });

  it("caps the reviewed file list", () => {
    const report = formatReviewCommentsReport({
      comments: [],
      fileComments: [{ body: "Needs docs.", path: "README.md" }],
      projectName: "Difftray",
      reviewedPaths: Array.from({ length: 103 }, (_, index) => `f${String(index)}.ts`)
    });

    expect(report).toContain("Files in the change (103): `f0.ts`, ");
    expect(report).toContain("`f99.ts`, and 3 more\n");
    expect(report).not.toContain("`f100.ts`");
  });

  it("fences diff context with more backticks than any context line contains", () => {
    const report = formatReviewCommentsReport({
      comments: [
        {
          body: "Close the fence.",
          context: {
            lines: [
              { kind: "context", lineNumber: 1, text: "```ts" },
              { kind: "commented", lineNumber: 2, text: "const a = 1;" },
              { kind: "context", lineNumber: 3, text: "````" }
            ],
            side: "additions"
          },
          lineEnd: 2,
          lineStart: 2,
          path: "README.md",
          side: "additions"
        }
      ],
      projectName: "Difftray"
    });

    expect(report).toContain("`````text\n  1 ```ts\n> 2 const a = 1;");
    expect(report).toContain("\n`````\n");
  });

  it("returns a useful empty report when no comments exist", () => {
    expect(
      formatReviewCommentsReport({
        comments: [],
        projectName: "Difftray"
      })
    ).toBe(
      [
        "# Difftray Review Feedback",
        "",
        "Project: Difftray",
        "Reviewed change: current local git diff",
        "Feedback: none",
        "",
        "No review feedback is attached to this diff.",
        ""
      ].join("\n")
    );
  });
});

describe("review notes and file comments in reports", () => {
  const fullInput = {
    comments: [
      {
        body: "Rename this helper.",
        lineEnd: 4,
        lineStart: 4,
        path: "a.ts",
        side: "additions" as const
      },
      {
        body: "Remove the fallback.",
        lineEnd: 9,
        lineStart: 7,
        path: "b.ts",
        side: "deletions" as const
      }
    ],
    fileComments: [{ body: "Split this module in two.", path: "a.ts" }],
    projectName: "Difftray",
    reviewNote: "Keep the public API stable.\n\nPrefer small commits.",
    targetLabel: "Git changes"
  };

  it("puts overall notes before items and file comments before line comments", () => {
    const report = formatReviewCommentsReport(fullInput);

    expect(report.indexOf("## Overall review notes")).toBeGreaterThan(-1);
    expect(report.indexOf("## Overall review notes")).toBeLessThan(
      report.indexOf("## Items")
    );
    expect(report).toContain("> Keep the public API stable.\n>\n> Prefer small commits.");
    expect(report).toContain("Feedback: 1 overall note, 1 file comment, 2 line comments");
    expect(report).toContain("### 1. `a.ts` (whole file)\n\n> Split this module in two.");
    expect(report).toContain("### 2. `a.ts` (new line 4)\n\n> Rename this helper.");
    expect(report).toContain("### 3. `b.ts` (old lines 7-9)\n\n> Remove the fallback.");
  });

  it("prints the full report with notes, file comments and line comments", () => {
    expect(formatReviewCommentsReport(fullInput)).toMatchInlineSnapshot(`
      "# Difftray Review Feedback

      Project: Difftray
      Reviewed change: Git changes
      Feedback: 1 overall note, 1 file comment, 2 line comments

      ## Task

      Apply the reviewer's feedback below to this repository's working tree. Don't commit unless asked.

      The feedback has three scopes:
      - Overall review notes apply to the whole reviewed change, including files that have no comments. If there are no numbered items, act on the notes themselves.
      - File comments ("whole file") apply to the entire file.
      - Line comments target specific lines. "new" lines are numbered in the changed version of the file. "old" lines are numbered in the base revision and may since have been deleted or moved.

      When scopes disagree, the narrower one wins. Code may have moved since the review, so treat paths and line numbers as hints and locate lines by the quoted code. In each code excerpt, lines marked \`>\` are the ones the reviewer selected; the other lines are surrounding context.

      Weigh the feedback instead of applying it mechanically. Check every request, the overall notes included, against the code before you act on it. If a change doesn't make sense for the implementation, for example because it would introduce a bug, break behavior or a contract other code relies on, or rest on a misreading of the code, don't make it, and explain why in your report. If you see a better alternative, describe it in your report; don't implement it unless the reviewer asked for it. Disagreeing on style or approach is not a reason to decline: follow the reviewer's preference, and mention your concern in the recap if it matters.

      For each item:
      - Apply the reviewer's intent when it is reasonably clear and holds up against the code, and state any assumption you make.
      - If an item only asks a question, answer it in your report and don't edit for it.
      - If an item asks a question and also requests a change, make the change if it holds up, then answer the question.
      - If an item is still ambiguous after reading the code, don't edit for it: apply the other items, then ask all open questions, and the changes you would decline, together in one message. If you can't ask the user, report those items as unresolved or declined.
      - If two items conflict, don't pick one silently; ask, or report the conflict.
      - Change only what the feedback asks for, and don't revert or discard other uncommitted work in the tree.
      - Run the checks and tests relevant to your edits. If you can't run them, say so in your report.

      ## Report back

      When you're done, end with a recap:
      - How the overall review notes were addressed, if any were given, including any part you declined and why.
      - For each numbered item: addressed (with any assumptions), answered, declined and why, or unresolved and why.
      - Which checks and tests you ran.

      ## Overall review notes

      > Keep the public API stable.
      >
      > Prefer small commits.

      ## Items

      ### 1. \`a.ts\` (whole file)

      > Split this module in two.

      ### 2. \`a.ts\` (new line 4)

      > Rename this helper.

      ### 3. \`b.ts\` (old lines 7-9)

      > Remove the fallback.
      "
    `);
  });

  it("uses the main template when only a review note exists", () => {
    const report = formatReviewCommentsReport({
      comments: [],
      projectName: "Difftray",
      reviewNote: "Overall feedback."
    });

    expect(report).toContain("Feedback: 1 overall note");
    expect(report).toContain("## Overall review notes\n\n> Overall feedback.\n");
    expect(
      report.endsWith(
        "## Items\n\nNo file or line comments; act on the overall review notes."
      )
    ).toBe(true);
  });

  it("keeps the empty template when there are no notes and no comments", () => {
    expect(
      formatReviewCommentsReport({
        comments: [],
        fileComments: [],
        projectName: "Difftray",
        reviewNote: "   "
      })
    ).toContain("No review feedback is attached to this diff.");
  });

  it("omits the overall notes heading when there is no note", () => {
    const report = formatReviewCommentsReport({
      comments: [],
      fileComments: [{ body: "Needs docs.", path: "README.md" }],
      projectName: "Difftray"
    });

    expect(report).not.toContain("## Overall review notes");
    expect(report).toContain("Feedback: 1 file comment");
    expect(report).toContain("- Which checks and tests you ran.\n\n## Items");
  });
});

describe("review note scope ids", () => {
  it("ignores head sha changes for working trees on a branch", () => {
    expect(createReviewNoteScopeId(workingTreeTarget)).toBe(
      createReviewNoteScopeId({
        ...workingTreeTarget,
        headSha: "9999999999999999999999999999999999999999"
      })
    );
    expect(createReviewNoteScopeId(workingTreeTarget)).not.toBe(
      createReviewNoteScopeId({ ...workingTreeTarget, headRefName: "feature/other" })
    );
  });

  it("falls back to the head sha on a detached working tree", () => {
    const detached = {
      headSha: "1111111111111111111111111111111111111111",
      kind: "working_tree",
      projectId: "project-a"
    } satisfies ReviewTarget;

    expect(createReviewNoteScopeId(detached)).not.toBe(
      createReviewNoteScopeId({
        ...detached,
        headSha: "9999999999999999999999999999999999999999"
      })
    );
  });

  it("ignores commit shas for branch comparisons", () => {
    expect(createReviewNoteScopeId(branchTarget)).toBe(
      createReviewNoteScopeId({
        ...branchTarget,
        baseSha: "7777777777777777777777777777777777777777",
        headSha: "8888888888888888888888888888888888888888",
        mergeBaseSha: "9999999999999999999999999999999999999999"
      })
    );
  });

  it("distinguishes commits, prefixes, and projects", () => {
    expect(createReviewNoteScopeId(commitTarget)).not.toBe(
      createReviewNoteScopeId({
        ...commitTarget,
        commitSha: "7777777777777777777777777777777777777777"
      })
    );
    expect(createReviewNoteScopeId(commitTarget).startsWith("note-scope-v1:")).toBe(true);
    expect(createReviewNoteScopeId(workingTreeTarget)).not.toBe(
      createReviewNoteScopeId({ ...workingTreeTarget, projectId: "project-b" })
    );
  });
});

describe("review lineage", () => {
  it("ignores commit shas for branch comparisons", () => {
    expect(createReviewLineageId(branchTarget)).toBe(
      createReviewLineageId({
        ...branchTarget,
        baseSha: "7777777777777777777777777777777777777777",
        headSha: "8888888888888888888888888888888888888888",
        mergeBaseSha: "9999999999999999999999999999999999999999"
      })
    );
  });

  it("ignores head sha changes for working trees", () => {
    expect(createReviewLineageId(workingTreeTarget)).toBe(
      createReviewLineageId({
        ...workingTreeTarget,
        headSha: "9999999999999999999999999999999999999999"
      })
    );
  });

  it("changes with the base ref, head ref and project", () => {
    const lineageId = createReviewLineageId(branchTarget);

    expect(lineageId).toBeDefined();
    expect(
      createReviewLineageId({ ...branchTarget, baseRefName: "origin/develop" })
    ).not.toBe(lineageId);
    expect(
      createReviewLineageId({ ...branchTarget, headRefName: "feature/other" })
    ).not.toBe(lineageId);
    expect(createReviewLineageId({ ...branchTarget, projectId: "project-b" })).not.toBe(
      lineageId
    );
    expect(
      createReviewLineageId({ ...workingTreeTarget, headRefName: "feature/other" })
    ).not.toBe(createReviewLineageId(workingTreeTarget));
    expect(
      createReviewLineageId({ ...workingTreeTarget, projectId: "project-b" })
    ).not.toBe(createReviewLineageId(workingTreeTarget));
  });

  it("separates branch and working-tree lineages", () => {
    expect(
      createReviewLineageId({
        ...workingTreeTarget,
        headRefName: branchTarget.headRefName
      })
    ).not.toBe(createReviewLineageId(branchTarget));
  });

  it("has no lineage for commits or targets without a head branch", () => {
    const detachedBranch = {
      baseRefName: branchTarget.baseRefName,
      baseSha: branchTarget.baseSha,
      headSha: branchTarget.headSha,
      kind: "branch",
      mergeBaseSha: branchTarget.mergeBaseSha,
      projectId: branchTarget.projectId
    } satisfies ReviewTarget;
    const detachedWorkingTree = {
      headSha: workingTreeTarget.headSha,
      kind: "working_tree",
      projectId: workingTreeTarget.projectId
    } satisfies ReviewTarget;

    expect(createReviewLineageId(commitTarget)).toBeUndefined();
    expect(createReviewLineageId(detachedBranch)).toBeUndefined();
    expect(createReviewLineageId(detachedWorkingTree)).toBeUndefined();
    expect(createReviewLineageId({ ...branchTarget, headRefName: "" })).toBeUndefined();
    expect(
      createReviewLineageId({ ...workingTreeTarget, headRefName: "" })
    ).toBeUndefined();
  });

  it("prefixes ids with the lineage version", () => {
    expect(
      createReviewLineageId(branchTarget)?.startsWith("difftray-review-lineage-v1:")
    ).toBe(true);
  });
});

const summaryDiff = {
  content: { byteSize: 16, digest: "summary-digest-1", kind: "binary" },
  newPath: "f.txt",
  status: "modified"
} satisfies FileDiff;

const rebasedTarget = {
  ...branchTarget,
  baseSha: "7777777777777777777777777777777777777777",
  headSha: "8888888888888888888888888888888888888888",
  mergeBaseSha: "9999999999999999999999999999999999999999"
} satisfies ReviewTarget;

const changedSummaryDiff = {
  ...summaryDiff,
  content: { ...summaryDiff.content, digest: "summary-digest-2" }
} satisfies FileDiff;

describe("content fingerprints", () => {
  it("are stable for the same summary diff", () => {
    expect(createContentFingerprint(summaryDiff)).toBe(
      createContentFingerprint({ ...summaryDiff })
    );
  });

  it("ignore the review target while diff hashes do not", () => {
    expect(createDiffHash(branchTarget, summaryDiff)).not.toBe(
      createDiffHash(rebasedTarget, summaryDiff)
    );
    expect(createContentFingerprint(summaryDiff)).toBe(
      createContentFingerprint(structuredClone(summaryDiff))
    );
  });

  it("change when the content digest changes", () => {
    expect(createContentFingerprint(changedSummaryDiff)).not.toBe(
      createContentFingerprint(summaryDiff)
    );
  });

  it("change when status, paths or mode change", () => {
    const fingerprint = createContentFingerprint(summaryDiff);

    expect(createContentFingerprint({ ...summaryDiff, status: "added" })).not.toBe(
      fingerprint
    );
    expect(createContentFingerprint({ ...summaryDiff, oldPath: "old.txt" })).not.toBe(
      fingerprint
    );
    expect(createContentFingerprint({ ...summaryDiff, newPath: "g.txt" })).not.toBe(
      fingerprint
    );
    expect(createContentFingerprint({ ...summaryDiff, newMode: "100755" })).not.toBe(
      fingerprint
    );
  });

  it("prefix fingerprints with the fingerprint version", () => {
    expect(
      createContentFingerprint(summaryDiff).startsWith("difftray-file-content-v1:")
    ).toBe(true);
  });
});

describe("review carry-over across rebases", () => {
  function lineageMark(overrides: Partial<ReviewMark> = {}): ReviewMark {
    return {
      path: "f.txt",
      reviewedDiffHash: "difftray-file-diff-v1:unrelated",
      reviewTargetId: createReviewTargetId(branchTarget),
      ...overrides
    };
  }

  function resolveRebased(lineageMarks: readonly ReviewMark[]) {
    return resolveReviewStates({
      diffs: [summaryDiff],
      lineageMarks,
      marks: [],
      reviewTarget: rebasedTarget
    });
  }

  it("keeps a file reviewed when an earlier mark has the same fingerprint", () => {
    expect(
      resolveRebased([
        lineageMark({ contentFingerprint: createContentFingerprint(summaryDiff) })
      ])
    ).toEqual([expect.objectContaining({ invalidated: false, reviewed: true })]);
  });

  it("invalidates a file whose content changed since the earlier mark", () => {
    expect(
      resolveRebased([
        lineageMark({ contentFingerprint: createContentFingerprint(changedSummaryDiff) })
      ])
    ).toEqual([expect.objectContaining({ invalidated: true, reviewed: false })]);
  });

  it("ignores earlier marks without a fingerprint", () => {
    expect(resolveRebased([lineageMark()])).toEqual([
      expect.objectContaining({ invalidated: false, reviewed: false })
    ]);
  });

  it("ignores earlier marks for other paths", () => {
    expect(
      resolveRebased([
        lineageMark({
          contentFingerprint: createContentFingerprint(summaryDiff),
          path: "other.txt"
        })
      ])
    ).toEqual([expect.objectContaining({ invalidated: false, reviewed: false })]);
  });
});
