import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import {
  CollapsedRail,
  DiffTargetControl,
  FileButton,
  FileContextMenu,
  FileListHeader,
  commitOptionLabel,
  selectedCommitOptions
} from "./file-list.js";

describe("file list components", () => {
  it("renders file list header counts, branch target, and progress text", () => {
    const html = renderToStaticMarkup(
      <FileListHeader
        attentionCount={1}
        baseRefDraft="origin/main"
        branchRefs={["origin/main", "develop"]}
        commitRefDraft="def456"
        disabled={false}
        files={[
          reviewFile("src/pending.ts"),
          reviewFile("src/reviewed.ts", { reviewed: true }),
          reviewFile("src/changed.ts", { invalidated: true, reviewed: true })
        ]}
        onBaseRefDraftChange={vi.fn()}
        onCommitRefDraftChange={vi.fn()}
        onCollapse={vi.fn()}
        onRefresh={vi.fn()}
        onUseBranchDiff={vi.fn()}
        onUseCommitDiff={vi.fn()}
        onUseWorkingTreeDiff={vi.fn()}
        progress={{
          reviewedVisibleFiles: 1,
          totalVisibleReviewableFiles: 3
        }}
        reviewTarget={{
          baseRefName: "origin/main",
          headRefName: "feature/sidebar",
          headSha: "abc123",
          id: "target-branch",
          kind: "branch"
        }}
        recentCommits={[
          {
            authoredAt: "2026-01-01T00:00:00.000Z",
            sha: "def456",
            shortSha: "def456",
            subject: "Change file list"
          }
        ]}
      />
    );

    expect(html).toContain("<span>3</span> changed");
    expect(html).toContain("<span>1</span> needs attention");
    expect(html).toContain("origin/main");
    expect(html).toContain("Choose diff target");
    expect(html).not.toContain("develop");
    expect(html).not.toContain("def456 Change file list");
    expect(html).toContain('data-testid="file-list-progress"');
    expect(html).toContain("<span>1</span> of <span>3</span> reviewed");
    expect(html).not.toContain("srOnly");
    expect(html.indexOf("needs attention")).toBeGreaterThan(
      html.indexOf('data-testid="file-list-progress"')
    );
    expect(html).toContain('aria-label="Refresh project"');
    expect(html).toContain('aria-label="Hide file list"');
  });

  it("hides the attention count when nothing needs another look", () => {
    const html = renderToStaticMarkup(
      <FileListHeader
        attentionCount={0}
        baseRefDraft="main"
        branchRefs={["main"]}
        commitRefDraft=""
        disabled={false}
        files={[reviewFile("src/pending.ts")]}
        onBaseRefDraftChange={vi.fn()}
        onCommitRefDraftChange={vi.fn()}
        onCollapse={vi.fn()}
        onRefresh={vi.fn()}
        onUseBranchDiff={vi.fn()}
        onUseCommitDiff={vi.fn()}
        onUseWorkingTreeDiff={vi.fn()}
        progress={{ reviewedVisibleFiles: 0, totalVisibleReviewableFiles: 1 }}
        reviewTarget={{
          headSha: "abc123",
          id: "target-working-tree",
          kind: "working_tree"
        }}
        recentCommits={[]}
      />
    );

    expect(html).toContain("<span>0</span> of <span>1</span> reviewed");
    expect(html).not.toContain("attention");
  });

  it("renders the target picker popover with separated modes", () => {
    const html = renderToStaticMarkup(
      <DiffTargetControl
        baseRefDraft="main"
        branchRefs={["main", "origin/main"]}
        commitRefDraft="def456"
        disabled={false}
        onBaseRefDraftChange={vi.fn()}
        onCommitRefDraftChange={vi.fn()}
        onUseBranchDiff={vi.fn()}
        onUseCommitDiff={vi.fn()}
        onUseWorkingTreeDiff={vi.fn()}
        initialOpen={true}
        mode="branch"
        reviewTarget={{
          baseRefName: "main",
          headRefName: "feature/review",
          headSha: "abc123",
          id: "target-branch",
          kind: "branch"
        }}
        recentCommits={[
          {
            authoredAt: "2026-01-02T00:00:00.000Z",
            sha: "def456",
            shortSha: "def456",
            subject: "Recent change"
          }
        ]}
      />
    );

    expect(html).toContain('role="dialog"');
    expect(html).toContain("Git changes");
    expect(html).toContain("Branch");
    expect(html).toContain("Commit");
    expect(html).toContain('aria-label="Search branches"');
    expect(html).toContain("origin/main");
    expect(html).not.toContain("def456 Recent change");
  });

  it("renders commit mode with a sha entry and recent commits", () => {
    const commitSubject =
      "Recent change with a subject that is too long for the commit picker";
    const html = renderToStaticMarkup(
      <DiffTargetControl
        baseRefDraft="main"
        branchRefs={["main"]}
        commitRefDraft="def456"
        disabled={false}
        onBaseRefDraftChange={vi.fn()}
        onCommitRefDraftChange={vi.fn()}
        onUseBranchDiff={vi.fn()}
        onUseCommitDiff={vi.fn()}
        onUseWorkingTreeDiff={vi.fn()}
        initialOpen={true}
        mode="commit"
        reviewTarget={{
          commitSha: "def456",
          commitShortSha: "def456",
          commitSubject,
          headSha: "def456",
          id: "target-commit",
          kind: "commit"
        }}
        recentCommits={[
          {
            authoredAt: "2026-01-02T00:00:00.000Z",
            sha: "def456",
            shortSha: "def456",
            subject: commitSubject
          }
        ]}
      />
    );

    expect(html).toContain('aria-label="Commit SHA or ref"');
    expect(html).toContain('<button aria-selected="false"');
    expect(html).toContain('<button aria-selected="true" class="_diffTargetTab_');
    expect(html).toContain("Use");
    expect(html).toContain(`<span>${commitSubject}</span>`);
    expect(html).toContain("def456");
    expect(html).toContain('data-state="closed"');
    expect(html).not.toContain(`title="def456 ${commitSubject}"`);
  });

  it("labels a selected commit outside the recent commit window", () => {
    const commits = selectedCommitOptions(
      [
        {
          authoredAt: "2026-01-02T00:00:00.000Z",
          sha: "def456",
          shortSha: "def456",
          subject: "Recent change"
        }
      ],
      {
        commitSha: "abc123",
        commitShortSha: "abc123",
        commitSubject: "Older change",
        headSha: "abc123",
        id: "target-commit",
        kind: "commit"
      }
    );

    expect(commits.map(commitOptionLabel)).toEqual([
      "abc123 Selected: Older change",
      "def456 Recent change"
    ]);
  });

  it("renders collapsed rail file states and progress", () => {
    const html = renderToStaticMarkup(
      <CollapsedRail
        files={[
          reviewFile("pending.ts"),
          reviewFile("reviewed.ts", { reviewed: true }),
          reviewFile("changed.ts", { invalidated: true, reviewed: true })
        ]}
        onExpand={vi.fn()}
        onSelect={vi.fn()}
        progress={{
          reviewedVisibleFiles: 1,
          totalVisibleReviewableFiles: 3
        }}
        selectedPath="reviewed.ts"
      />
    );

    // Each mark opens its file and names it; the open file is marked as current.
    expect(html).toContain('aria-label="reviewed.ts, Reviewed"');
    expect(html).toMatch(
      /<button[^>]*aria-current="true"[^>]*aria-label="reviewed.ts, Reviewed"/
    );
    expect(html).toContain('aria-label="Collapsed file list"');
    expect(html).toContain('aria-label="Show file list"');
    expect(html).toContain('data-state="pending"');
    expect(html).toContain('data-state="reviewed"');
    expect(html).toContain('data-state="attention"');
    expect(html).toContain("1 / 3 reviewed");
  });

  it("renders file buttons with path parts, comments, invalidation, and stats", () => {
    const html = renderToStaticMarkup(
      <FileButton
        commentCount={2}
        outdatedCommentCount={0}
        file={reviewFile("src/renderer/App.tsx", {
          additions: 7,
          deletions: 4,
          invalidated: true,
          reviewed: true
        })}
        isSelected={true}
        onSelect={vi.fn()}
        position={2}
        total={5}
      />
    );

    expect(html).toContain(
      'aria-label="App.tsx modified changed after review, in src/renderer, 2 comments"'
    );
    expect(html).toContain('aria-posinset="2"');
    expect(html).toContain('aria-setsize="5"');
    expect(html).toContain('data-selected="true"');
    expect(html).toContain("App.tsx");
    expect(html).toContain("src/renderer");
    expect(html).toContain("Review comments");
    expect(html).toContain(">2</span>");
    expect(html).toContain("+7");
    expect(html).toContain("-4");
    expect(html).toContain('data-change-type="modified"');
    expect(html).toContain('data-review-state="attention"');
    expect(html).toContain('data-attention="true"');
    expect(html.indexOf('data-change-type="modified"')).toBeLessThan(
      html.indexOf(">App.tsx<")
    );
    expect(html.indexOf('data-review-state="attention"')).toBeGreaterThan(
      html.indexOf("+7")
    );
  });

  it("shows outdated comments in their own badge", () => {
    const render = (commentCount: number, outdatedCommentCount: number) =>
      renderToStaticMarkup(
        <FileButton
          commentCount={commentCount}
          file={reviewFile("src/Foo.kt")}
          isSelected={false}
          onSelect={vi.fn()}
          outdatedCommentCount={outdatedCommentCount}
          position={1}
          total={1}
        />
      );

    const outdatedOnly = render(0, 1);
    expect(outdatedOnly).not.toContain('title="Review comments"');
    expect(outdatedOnly).toMatch(/title="Outdated comments"><svg.*?<\/svg>1</);

    const both = render(2, 3);
    expect(both).toMatch(/title="Review comments"><svg.*?<\/svg>2</);
    expect(both).toMatch(/title="Outdated comments"><svg.*?<\/svg>3</);
    // The row's label replaces its content for screen readers.
    expect(both).toContain(
      'aria-label="Foo.kt modified, in src, 2 comments, 3 outdated comments"'
    );
    expect(outdatedOnly).toContain(
      'aria-label="Foo.kt modified, in src, 1 outdated comment"'
    );

    expect(render(2, 0)).not.toContain('title="Outdated comments"');
  });

  it("renders root files without a directory line", () => {
    const html = renderToStaticMarkup(
      <FileButton
        commentCount={0}
        outdatedCommentCount={0}
        file={reviewFile("README.md")}
        isSelected={false}
        onSelect={vi.fn()}
        position={1}
        total={1}
      />
    );

    expect(html).toContain('aria-label="README.md modified"');
    expect(html).not.toContain("fileDir");
  });

  it("keeps the end of long file names visible", () => {
    const html = renderToStaticMarkup(
      <FileButton
        commentCount={0}
        outdatedCommentCount={0}
        file={reviewFile("src/schema.generated.ts")}
        isSelected={false}
        onSelect={vi.fn()}
        position={1}
        total={1}
      />
    );

    expect(html).toContain('title="src/schema.generated.ts"');
    expect(html).toMatch(/>schema\.gene<\/span><span[^>]*>rated\.ts<\/span>/);
  });

  it("renders neutral stats for files without line changes", () => {
    const html = renderToStaticMarkup(
      <FileButton
        commentCount={0}
        outdatedCommentCount={0}
        file={reviewFile("assets/preview.png", { additions: 0, deletions: 0 })}
        isSelected={false}
        onSelect={vi.fn()}
        position={1}
        total={1}
      />
    );

    expect(html).toContain('title="No line changes"');
    expect(html).not.toContain("+0");
    expect(html).not.toContain('data-kind="del"');
    expect(html).toContain('data-kind="none"');
  });

  it("renders file actions in the row context menu", () => {
    const html = renderToStaticMarkup(
      <FileContextMenu
        filePath="src/renderer/App.tsx"
        left={120}
        onClose={vi.fn()}
        onDismiss={vi.fn()}
        onOpenInEditor={vi.fn()}
        onShowInFinder={vi.fn()}
        top={80}
      />
    );

    expect(html).toContain('aria-label="File actions for App.tsx"');
    expect(html).toContain('role="menu"');
    expect(html).toContain("Open in Editor");
    expect(html).toContain("Show in Finder");
    expect(html).toContain("left:120px");
    expect(html).toContain("top:80px");
  });
});

function reviewFile(path: string, patch: Partial<ReviewFileView> = {}): ReviewFileView {
  return {
    additions: 1,
    deletions: 0,
    diffHash: `hash-${path}`,
    diffLoaded: false,
    generated: false,
    invalidated: false,
    path,
    reviewable: true,
    reviewed: false,
    status: "modified",
    visible: true,
    ...patch
  };
}
