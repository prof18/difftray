import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { DiffLoadingState, DiffToolbar, SinceReviewBar } from "./diff-toolbar.js";

describe("diff toolbar components", () => {
  it("renders selected file metadata and enabled split-diff controls", () => {
    const html = renderToStaticMarkup(
      <DiffToolbar
        commentCount={2}
        outdatedCommentCount={0}
        copyDisabled={false}
        copyPending={false}
        diffMode="split"
        diffSideFocus="new"
        disabled={false}
        file={reviewFile("src/renderer/App.tsx", {
          additions: 7,
          deletions: 4,
          invalidated: true
        })}
        onCopyCommentsReport={vi.fn()}
        onToggleViewMode={vi.fn()}
        renderedViewAvailable={false}
        viewMode="diff"
        onDiffSideFocusChange={vi.fn()}
        onOpenEditor={vi.fn()}
        onStartFileComment={vi.fn()}
        onToggleReviewed={vi.fn()}
        refName="against origin/main"
        reportCommentCount={3}
      />
    );

    expect(html).toMatch(/src\/renderer\/<\/span><span[^>]*>App\.tsx</);
    // The header leads with the same change-type tile as the file list (ADR 0043).
    expect(html.indexOf('data-change-type="modified"')).toBeGreaterThan(-1);
    expect(html.indexOf('data-change-type="modified"')).toBeLessThan(
      html.indexOf("App.tsx")
    );
    // The review button keeps its name when its label is hidden in a narrow pane.
    expect(html).toContain('aria-label="Mark reviewed"');
    expect(html).toMatch(/class="[^"]*reviewButtonLabel[^"]*">Mark reviewed</);
    expect(html).toContain("App.tsx");
    expect(html).toContain("Changed after review");
    expect(html).toContain('data-review-state="attention"');
    expect(html).toContain("against origin/main");
    expect(html).toContain("+7");
    expect(html).toContain("-4");
    expect(html).toContain('aria-label="Copy for agent"');
    expect(html).toContain(">Copy for agent<");
    expect(html).not.toContain("updates");
    expect(html).toContain(">Old<");
    expect(html).toContain(">Both<");
    expect(html).toContain(">New<");
    expect(html).toContain('aria-label="Diff side focus"');
    expect(html).toContain('aria-label="Show new version"');
    expect(html).toContain('data-active="true"');
    expect(html).toContain("Mark reviewed");
    expect(html).toContain('aria-label="Comment on file"');
    expect(html.indexOf('aria-label="Comment on file"')).toBeLessThan(
      html.indexOf('aria-label="Copy for agent"')
    );
  });

  it("counts outdated comments apart from the ones on the current diff", () => {
    const render = (commentCount: number, outdatedCommentCount: number) =>
      renderToStaticMarkup(
        <DiffToolbar
          commentCount={commentCount}
          copyDisabled={false}
          copyPending={false}
          diffMode="split"
          diffSideFocus="both"
          disabled={false}
          file={reviewFile("src/Foo.kt")}
          onCopyCommentsReport={vi.fn()}
          onDiffSideFocusChange={vi.fn()}
          onOpenEditor={vi.fn()}
          onStartFileComment={vi.fn()}
          onToggleReviewed={vi.fn()}
          onToggleViewMode={vi.fn()}
          outdatedCommentCount={outdatedCommentCount}
          refName="commit abc123"
          renderedViewAvailable={false}
          reportCommentCount={0}
          viewMode="diff"
        />
      );

    const outdatedOnly = render(0, 1);
    expect(outdatedOnly).not.toContain('title="Review comments"');
    expect(outdatedOnly).toMatch(/title="Outdated comments"><svg.*?<\/svg>1</);

    const both = render(2, 3);
    expect(both).toMatch(/title="Review comments"><svg.*?<\/svg>2</);
    expect(both).toMatch(/title="Outdated comments"><svg.*?<\/svg>3</);

    expect(render(2, 0)).not.toContain('title="Outdated comments"');
  });

  it("omits the directory and line stats when they carry no information", () => {
    const html = renderToStaticMarkup(
      <DiffToolbar
        commentCount={0}
        outdatedCommentCount={0}
        copyDisabled={false}
        copyPending={false}
        diffMode="unified"
        diffSideFocus="both"
        disabled={false}
        file={reviewFile("preview.png", { additions: 0, deletions: 0 })}
        onCopyCommentsReport={vi.fn()}
        onToggleViewMode={vi.fn()}
        renderedViewAvailable={false}
        viewMode="diff"
        onDiffSideFocusChange={vi.fn()}
        onOpenEditor={vi.fn()}
        onStartFileComment={vi.fn()}
        onToggleReviewed={vi.fn()}
        refName="Git changes"
        reportCommentCount={0}
      />
    );

    expect(html).toContain("preview.png");
    expect(html).not.toContain("diffDir");
    expect(html).not.toContain("+0");
    expect(html).not.toContain("-0");
  });

  it("hides the side controls for files that only have one side", () => {
    for (const status of ["added", "deleted"] as const) {
      const html = renderToStaticMarkup(
        <DiffToolbar
          commentCount={0}
          outdatedCommentCount={0}
          copyDisabled={false}
          copyPending={false}
          diffMode="split"
          diffSideFocus="both"
          disabled={false}
          file={reviewFile("src/New.tsx", { status })}
          onCopyCommentsReport={vi.fn()}
          onToggleViewMode={vi.fn()}
          renderedViewAvailable={false}
          viewMode="diff"
          onDiffSideFocusChange={vi.fn()}
          onOpenEditor={vi.fn()}
          onStartFileComment={vi.fn()}
          onToggleReviewed={vi.fn()}
          refName="Git changes"
          reportCommentCount={0}
        />
      );

      expect(html).not.toContain('aria-label="Diff side focus"');
    }
  });

  it("omits split controls in unified mode and shows pending copy state", () => {
    const html = renderToStaticMarkup(
      <DiffToolbar
        commentCount={0}
        outdatedCommentCount={0}
        copyDisabled={true}
        copyPending={true}
        diffMode="unified"
        diffSideFocus="both"
        disabled={true}
        file={reviewFile("README.md", { reviewed: true })}
        onCopyCommentsReport={vi.fn()}
        onToggleViewMode={vi.fn()}
        renderedViewAvailable={false}
        viewMode="diff"
        onDiffSideFocusChange={vi.fn()}
        onOpenEditor={vi.fn()}
        onStartFileComment={vi.fn()}
        onToggleReviewed={vi.fn()}
        refName="worktree"
        reportCommentCount={1}
      />
    );

    expect(html).not.toContain('aria-label="Diff side focus"');
    expect(html).toContain("Generating message");
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("Unmark reviewed");
    expect(html).toContain('disabled=""');
  });

  it("shows no rendered view button for files that cannot be rendered", () => {
    const html = renderToolbarWithView({
      renderedViewAvailable: false,
      viewMode: "diff"
    });

    expect(html).not.toContain('aria-label="Show rendered view"');
    expect(html).not.toContain('aria-label="Show diff"');
  });

  it("offers the rendered view with its limits in the tooltip", () => {
    const html = renderToolbarWithView({ renderedViewAvailable: true, viewMode: "diff" });

    expect(html.match(/aria-label="Show rendered view"/g)).toHaveLength(1);
    expect(html).toContain(
      'title="Show rendered view (static: no scripts or linked files)"'
    );
    expect(html).toMatch(/aria-label="Show rendered view" aria-pressed="false"/);
  });

  it("offers the diff back and hides the side controls in rendered mode", () => {
    const html = renderToolbarWithView({
      renderedViewAvailable: true,
      viewMode: "rendered"
    });

    expect(html).toMatch(/aria-label="Show diff" aria-pressed="true"/);
    expect(html).toContain('title="Show diff"');
    expect(html).not.toContain('aria-label="Diff side focus"');
  });

  it("renders diff loading states", () => {
    expect(
      renderToStaticMarkup(<DiffLoadingState filePath="src/App.tsx" status="loading" />)
    ).toContain("Loading diff");
    expect(
      renderToStaticMarkup(<DiffLoadingState filePath="src/App.tsx" status="idle" />)
    ).toContain("Diff not loaded");
    expect(
      renderToStaticMarkup(<DiffLoadingState filePath="src/App.tsx" status="deferred" />)
    ).toContain('aria-hidden="true"');
  });

  it("turns file comments off in the since-review view and holds no switch", () => {
    const toolbar = (sinceReviewView?: "full" | "since") =>
      renderToStaticMarkup(
        <DiffToolbar
          commentCount={0}
          copyDisabled={false}
          copyPending={false}
          diffMode="unified"
          diffSideFocus="both"
          disabled={false}
          file={reviewFile("src/a.ts", { invalidated: true })}
          onCopyCommentsReport={vi.fn()}
          onDiffSideFocusChange={vi.fn()}
          onOpenEditor={vi.fn()}
          onStartFileComment={vi.fn()}
          onToggleReviewed={vi.fn()}
          onToggleViewMode={vi.fn()}
          outdatedCommentCount={0}
          refName="worktree"
          renderedViewAvailable={false}
          reportCommentCount={0}
          viewMode="diff"
          {...(sinceReviewView ? { sinceReviewView } : {})}
        />
      );

    expect(toolbar("since")).toMatch(
      /<button aria-label="Comment on file"[^>]*disabled=""[^>]*title="Switch to Full diff to comment"/
    );
    expect(toolbar("since")).not.toContain('aria-label="Changes shown"');
    expect(toolbar("full")).toBe(toolbar());
  });

  it("names both views in full and marks the active one", () => {
    const html = renderToStaticMarkup(
      <SinceReviewBar
        disabled={false}
        notice="x-notice"
        onViewChange={vi.fn()}
        view="since"
      />
    );

    expect(html).toContain('role="group" aria-label="Changes shown"');
    expect(html).toMatch(/<button aria-pressed="false"[^>]*>Full diff<\/button>/);
    expect(html).toMatch(/<button aria-pressed="true"[^>]*>Since review<\/button>/);
    expect(html).toMatch(/<p[^>]*role="status"[^>]*>x-notice<\/p>/);
  });

  it("says nothing about the diff in the full view", () => {
    const html = renderToStaticMarkup(
      <SinceReviewBar disabled={false} onViewChange={vi.fn()} view="full" />
    );

    expect(html).toMatch(/<button aria-pressed="true"[^>]*>Full diff<\/button>/);
    expect(html).not.toContain('role="status"');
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

function renderToolbarWithView(input: {
  readonly renderedViewAvailable: boolean;
  readonly viewMode: "diff" | "rendered";
}): string {
  return renderToStaticMarkup(
    <DiffToolbar
      commentCount={0}
      outdatedCommentCount={0}
      copyDisabled={false}
      copyPending={false}
      diffMode="split"
      diffSideFocus="both"
      disabled={false}
      file={reviewFile("docs/plan.md")}
      onCopyCommentsReport={vi.fn()}
      onDiffSideFocusChange={vi.fn()}
      onOpenEditor={vi.fn()}
      onStartFileComment={vi.fn()}
      onToggleReviewed={vi.fn()}
      onToggleViewMode={vi.fn()}
      refName="Git changes"
      renderedViewAvailable={input.renderedViewAvailable}
      reportCommentCount={0}
      viewMode={input.viewMode}
    />
  );
}
