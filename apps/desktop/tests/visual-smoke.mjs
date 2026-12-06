import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";

import { createReviewTargetId, parseFeedbackExcerpt } from "@difftray/core";
import { loadWorkingTreeReviewTarget } from "@difftray/git";
import { openStorage } from "@difftray/storage";
import { _electron as electron } from "playwright";
import { expectStableCommentTyping } from "./review-comment-typing.mjs";

const require = createRequire(import.meta.url);
const cwd = path.resolve(import.meta.dirname, "..");
const artifactsDir = path.resolve(cwd, "../../artifacts/screenshots");
const executablePath = require("electron");
const repoPath = await createChangedRepository();
const secondaryRepoPath = await createChangedRepository("visual-secondary-repo");
const nonGitPath = await mkdtemp(path.join(tmpdir(), "difftray-non-git-"));
const userDataPath = await mkdtemp(path.join(tmpdir(), "difftray-user-data-"));

await mkdir(artifactsDir, { recursive: true });
await seedRecentProject(userDataPath, secondaryRepoPath);

let app = await electron.launch({
  args: [path.resolve(cwd, "dist/main/index.cjs")],
  cwd,
  env: {
    ...process.env,
    DIFFTRAY_BOOT_PROJECT: repoPath,
    DIFFTRAY_USER_DATA_DIR: userDataPath,
    DIFFTRAY_WINDOW_PRESENTATION: process.env.DIFFTRAY_WINDOW_PRESENTATION ?? "inactive"
  },
  executablePath
});

try {
  let window = await app.firstWindow();
  await window.waitForLoadState("domcontentloaded");
  await window
    .getByRole("button", { name: /tracked\.txt modified/ })
    .waitFor({ timeout: 10_000 });
  await expectSelectedFileFinderActions(app, window, repoPath);
  await window
    .getByRole("button", { name: "Worktrees for visual-repo" })
    .waitFor({ timeout: 10_000 });
  await expectRepositoryDropOverlayDismissal(window);
  const repositoryActions = window.locator('[data-repository-actions="true"]');
  await expectNoDragRegion(repositoryActions, "repository action cluster");
  const repositoryActionsButton = window.getByRole("button", {
    name: "Repository actions for visual-repo"
  });
  await repositoryActionsButton.click();
  const showInFinderItem = window.getByRole("menuitem", { name: "Show in Finder" });
  await showInFinderItem.waitFor({
    timeout: 10_000
  });
  await expectHoverBackgroundChange(showInFinderItem, "repository menu item");
  await window.keyboard.press("Escape");
  await expectNoOuterFocusOutline(repositoryActionsButton, "repository actions button");
  await window.getByRole("button", { name: "Worktrees for visual-repo" }).click();
  await window
    .getByRole("dialog", { name: "Worktrees for visual-repo" })
    .waitFor({ timeout: 10_000 });
  await expectHoverBackgroundChange(
    window.getByRole("button", { name: "Refresh worktrees" }),
    "worktree refresh button"
  );
  await window.getByRole("button", { name: "Close worktrees" }).click();
  const siblingLabel = await expectWorktreeLabelFlow(window, artifactsDir);
  await expectProjectTabSummary(window, "visual-secondary-repo", "0/1");
  await window.locator('[data-open-inline="true"]').waitFor({ timeout: 10_000 });
  await expectProjectTabOrder(window, ["visual-repo", "visual-secondary-repo"]);
  await window
    .locator('[data-project-tab-name="visual-secondary-repo"]')
    .click({ button: "right" });
  const tabContextMenu = window.getByRole("menu", {
    name: "Repository tab actions for visual-secondary-repo"
  });
  await tabContextMenu.waitFor({ timeout: 10_000 });
  const copyTabPathItem = tabContextMenu.getByRole("menuitem", {
    name: "Copy path"
  });
  await expectHoverBackgroundChange(copyTabPathItem, "project tab context menu item");
  await window.screenshot({
    fullPage: true,
    path: path.join(artifactsDir, "desktop-tab-context-menu.png")
  });
  await copyTabPathItem.click();
  await expectClipboardText(app, secondaryRepoPath);
  await window.evaluate(
    ({ projectIds }) => {
      return window.difftray.saveProjectTabOrder(projectIds);
    },
    { projectIds: [secondaryRepoPath, repoPath] }
  );
  const expectedRestoredWindowBounds = await setMainWindowBounds(app);
  await expectWindowBoundsSaved(userDataPath, expectedRestoredWindowBounds);
  const resizedWindowBounds = await resizeMainWindow(app, -40, -30);
  await expectWindowBoundsSaved(userDataPath, resizedWindowBounds);
  const movedWindowBounds = await moveMainWindow(app, 24, 18);
  await expectWindowBoundsSaved(userDataPath, movedWindowBounds);
  await closeMainWindowThroughCloseEvent(app);
  await app.close();
  app = await electron.launch({
    args: [path.resolve(cwd, "dist/main/index.cjs")],
    cwd,
    env: {
      ...process.env,
      DIFFTRAY_BOOT_PROJECT: repoPath,
      DIFFTRAY_USER_DATA_DIR: userDataPath,
      DIFFTRAY_WINDOW_PRESENTATION: process.env.DIFFTRAY_WINDOW_PRESENTATION ?? "inactive"
    },
    executablePath
  });
  window = await app.firstWindow();
  await window.waitForLoadState("domcontentloaded");
  await expectMainWindowNormalBounds(app, movedWindowBounds);
  await window
    .getByRole("button", { name: /tracked\.txt modified/ })
    .waitFor({ timeout: 10_000 });
  await expectProjectTabOrder(window, ["visual-secondary-repo", "visual-repo"]);
  await dragProjectTabBefore(window, "visual-repo", "visual-secondary-repo");
  await expectProjectTabOrder(window, ["visual-repo", "visual-secondary-repo"]);
  await window
    .locator('[data-project-tab-name="visual-repo"][draggable="true"]')
    .waitFor({ timeout: 10_000 });
  await window
    .locator('[data-project-tab-name="visual-secondary-repo"] button')
    .first()
    .click();
  await window
    .locator('[data-project-tab-name="visual-secondary-repo"][data-active="true"]')
    .waitFor({ timeout: 10_000 });
  await expectProjectTabsEnabled(window);
  await expectProjectTabsScrollable(window);
  await writeFile(
    path.join(repoPath, "tracked.txt"),
    "before\nbranch\nafter\ninactive tab update\n",
    "utf8"
  );
  await window.locator('[data-project-tab-name="visual-repo"] button').first().click();
  await window
    .locator('[data-project-tab-name="visual-repo"][data-active="true"]')
    .waitFor({ timeout: 10_000 });
  await expectPersistedWorktreeLabel(window, siblingLabel);
  await window.getByRole("button", { name: /tracked\.txt modified/ }).click();
  await expectFileStats(window, "tracked.txt", "+2", "-0");
  await expectMissing(window, "button", "schema.generated.ts");
  await window.getByRole("button", { name: "Mark reviewed" }).waitFor({
    timeout: 10_000
  });
  await window
    .getByRole("button", { name: "Copy for agent" })
    .waitFor({ state: "detached", timeout: 10_000 });
  await window.getByRole("button", { name: "Show new version" }).click();
  await window.locator('[data-diff-layout="single"]').waitFor({ timeout: 10_000 });
  await expectRenderedFocusedSide(window, "additions");
  await window.screenshot({
    fullPage: true,
    path: path.join(artifactsDir, "desktop-diff-focused-new.png")
  });
  await runCommand(window, "unified", /Switch to unified diff/);
  await window.locator('[data-diff-layout="unified"]').waitFor({ timeout: 10_000 });
  await expectRenderedUnifiedDiff(window);
  await window
    .getByRole("button", { name: "Show new version" })
    .waitFor({ state: "detached", timeout: 10_000 });
  await window
    .getByRole("button", { name: "Show old version" })
    .waitFor({ state: "detached", timeout: 10_000 });
  await window
    .getByRole("button", { name: "Show both diff sides" })
    .waitFor({ state: "detached", timeout: 10_000 });
  await runCommand(window, "split", /Switch to split diff/);
  await window.getByRole("button", { name: "Show both diff sides" }).click();
  await window.locator('[data-diff-layout="split"]').waitFor({ timeout: 10_000 });
  await expectRenderedSplitDiff(window);
  await window.getByRole("button", { name: /preview\.png modified/ }).click();
  await window.getByRole("region", { name: "Image diff" }).waitFor({
    timeout: 10_000
  });
  await expectDecodedImage(window, "Before image, 1 by 1 pixels");
  await expectDecodedImage(window, "After image, 1 by 1 pixels");
  await expectDistinctImageSources(window);
  await window.screenshot({
    fullPage: true,
    path: path.join(artifactsDir, "desktop-image-diff.png")
  });
  await window.getByRole("button", { name: "Show new version" }).click();
  await window
    .getByAltText("Before image, 1 by 1 pixels")
    .waitFor({ state: "detached", timeout: 10_000 });
  await expectDecodedImage(window, "After image, 1 by 1 pixels");
  await window.getByRole("button", { name: "Show both diff sides" }).click();
  await checkRenderedViews(app, window);
  await openSettingsFromApplicationMenu(app, window);
  await expectSettingsWorkspace(window);
  await window.screenshot({
    fullPage: true,
    path: path.join(artifactsDir, "desktop-settings-general.png")
  });
  await openSettingsPage(window, "Review");
  await expectSettingsDiffModeSelector(window, "split");
  await window.getByLabel("Wrap long lines", { exact: true }).uncheck();
  await window.getByLabel("Show generated files", { exact: true }).check();
  await openSettingsPage(window, "Phone companion");
  const companionToggle = window.getByLabel("Enable companion mode");
  await companionToggle.check();
  await window.screenshot({
    fullPage: true,
    path: path.join(artifactsDir, "desktop-settings.png")
  });
  await captureDarkVariant(window, "desktop-settings");
  await window.getByText("How to connect your phone").waitFor({ timeout: 10_000 });
  await expectSettingsDetailScrollable(window);
  await openSettingsPage(window, "General");
  await window.getByRole("combobox", { name: /Appearance/ }).selectOption("light");
  await window.getByRole("button", { name: /Editor:/ }).click();
  await window.screenshot({
    fullPage: true,
    path: path.join(artifactsDir, "desktop-editor-picker.png")
  });
  await window.getByRole("button", { name: /Editor:/ }).click();
  await window.getByRole("listbox", { name: "Editor" }).waitFor({
    state: "detached",
    timeout: 10_000
  });
  await expectAppSettingsPersisted(window, {
    showGeneratedFiles: true,
    themeMode: "light",
    wrapDiffLines: false
  });
  await window.getByRole("button", { name: "Back to review" }).click();
  await window.getByRole("dialog", { name: "Settings" }).waitFor({
    state: "detached",
    timeout: 10_000
  });
  await window
    .getByRole("button", { name: /schema\.generated\.ts/ })
    .waitFor({ timeout: 10_000 });
  await window.getByRole("button", { name: /schema\.generated\.ts/ }).click();
  await window.locator('[data-diff-layout="single"]').waitFor({ timeout: 10_000 });
  await openSettingsFromApplicationMenu(app, window);
  await openSettingsPage(window, "Review");
  await expectChecked(window, "Show generated files");
  await expectUnchecked(window, "Wrap long lines");
  await openSettingsPage(window, "General");
  await expectComboboxValue(window, /Appearance/, "light");
  await expectEditorChoice(window, "System default");
  await window.getByRole("button", { name: "Back to review" }).click();
  await resizeFilePane(window, 220);
  await window.getByRole("button", { name: "Choose diff target" }).click();
  await window.getByRole("dialog", { name: "Diff target" }).waitFor({
    timeout: 10_000
  });
  await expectDiffTargetInsideFilePane(window);
  await expectDiffTargetTabsSingleLine(window);
  await window.getByRole("tab", { name: "Branch" }).click();
  await window.getByLabel("Search branches").fill("main");
  await window.getByRole("option", { name: "main" }).click();
  await window.getByText("against main").waitFor({ timeout: 10_000 });
  await expectDiffTargetLabel(window, "main");
  await window.getByRole("button", { name: "Choose diff target" }).click();
  await window.getByRole("tab", { name: "Git changes" }).click();
  await window
    .getByRole("button", { name: /schema\.generated\.ts/ })
    .waitFor({ timeout: 10_000 });
  await expectDiffTargetLabel(window, "Git changes");
  await expectButtonEnabled(window, "Mark reviewed");
  await window.getByRole("button", { name: "Hide file list" }).click();
  await window.getByRole("button", { name: "Show file list" }).waitFor({
    timeout: 10_000
  });
  await window.keyboard.press("Meta+1");
  await window.getByRole("button", { name: "Hide file list" }).waitFor({
    timeout: 10_000
  });
  await window.getByRole("button", { name: /tracked\.txt modified/ }).click();
  await window.keyboard.press("Meta+KeyK");
  await window.getByRole("dialog", { name: "Command palette" }).waitFor({
    timeout: 10_000
  });
  await window.keyboard.type("tracked");
  await window.keyboard.press("Enter");
  await expectWorkspaceIdle(window);
  await window.getByRole("button", { name: /tracked\.txt modified/ }).click();
  await expectSelectedFile(window, "tracked.txt");
  await window.getByRole("button", { name: /long-context\.txt modified/ }).click();
  await expectSelectedFile(window, "long-context.txt");
  await window.locator('[data-diff-layout="split"]').waitFor({ timeout: 10_000 });
  await expectRenderedDiffText(window, "changed long context line 1");
  await window.waitForTimeout(750);
  await expectDiffScrollTopAtMost(window, 1);
  await window.locator("[data-diff-layout]").evaluate((surface) => {
    surface.scrollTop = surface.scrollHeight - surface.clientHeight;
    surface.dispatchEvent(new Event("scroll", { bubbles: true }));
  });
  await window.waitForTimeout(250);
  await expectHorizontalDiffScrollbar(window);
  await window.waitForTimeout(50);
  await window.screenshot({
    path: path.join(artifactsDir, "desktop-horizontal-scrollbar.png")
  });
  await clickDiffLineNumber(window, "additions", 600);
  await expectStableCommentTyping(window, artifactsDir);
  await window.getByRole("button", { name: "Cancel", exact: true }).click();
  await runCommand(window, "unified", /Switch to unified diff/);
  await window.locator('[data-diff-layout="unified"]').waitFor();
  await setDiffScrollTopFromBottom(window, 0);
  await window.locator('[data-unified] [data-column-number="600"]').last().click();
  await expectStableCommentTyping(window, artifactsDir);
  await window.getByRole("button", { name: "Cancel", exact: true }).click();
  await runCommand(window, "split", /Switch to split diff/);
  await window.locator('[data-diff-layout="split"]').waitFor();
  const restoredContextScrollTop = await setDiffScrollTopFromBottom(window, 900);
  await expectDiffScrollTopBetween(
    window,
    restoredContextScrollTop - 20,
    restoredContextScrollTop + 20
  );
  await window.waitForTimeout(1_250);
  await expectDiffScrollTopBetween(
    window,
    restoredContextScrollTop - 20,
    restoredContextScrollTop + 20
  );
  await window.getByRole("button", { name: /tracked\.txt modified/ }).click();
  await expectSelectedFile(window, "tracked.txt");
  await window.waitForTimeout(750);
  await expectDiffScrollTopAtMost(window, 1);
  await window.getByRole("button", { name: /long-context\.txt modified/ }).click();
  await expectSelectedFile(window, "long-context.txt");
  await expectDiffScrollTopBetween(
    window,
    restoredContextScrollTop - 20,
    restoredContextScrollTop + 20
  );
  await window.waitForTimeout(1_250);
  await expectDiffScrollTopBetween(
    window,
    restoredContextScrollTop - 20,
    restoredContextScrollTop + 20
  );
  await window.getByRole("button", { exact: true, name: "context.txt modified" }).click();
  await window.getByText("changed context line 1", { exact: true }).first().waitFor({
    timeout: 10_000
  });
  await window.locator("[data-unmodified-lines]").first().click();
  await window.getByText("context line 100", { exact: true }).first().waitFor({
    timeout: 10_000
  });
  await window.screenshot({
    fullPage: true,
    path: path.join(artifactsDir, "desktop-expanded-context.png")
  });
  await window.getByRole("button", { name: /tracked\.txt modified/ }).click();
  await expectSelectedFile(window, "tracked.txt");
  // Selection flips before the new file's diff mounts, so wait for tracked.txt's
  // rows. @pierre/diffs then swaps its plain rows for worker-highlighted ones
  // with the same layout, so measure both gutters in one snapshot instead of
  // holding element handles that the swap can detach.
  await expectRenderedDiffText(window, "inactive tab update");
  // A swap that lands between mouse down and up replaces the pressed row, so
  // the drag never completes and no composer opens. Under load it can arrive
  // well after the plain rows, so drag only once the diff stops changing.
  await waitForDiffSettled(window);
  const { dragEnd, dragStart } = await additionGutterBoxes(window, 3, 2);
  if (!dragStart || !dragEnd) throw new Error("Missing review range gutters");
  await window.mouse.move(
    dragStart.x + dragStart.width / 2,
    dragStart.y + dragStart.height / 2
  );
  await window.mouse.down();
  await window.mouse.move(dragEnd.x + dragEnd.width / 2, dragEnd.y + dragEnd.height / 2, {
    steps: 5
  });
  if (await window.locator('textarea[aria-label="Review comment"]').count())
    throw new Error("Range composer opened before mouse release");
  await window.mouse.up();
  const reviewCommentEditor = window.locator('textarea[aria-label="Review comment"]');
  const multilineReviewComment = "Please tighten the added line.\nKeep the context.";
  await reviewCommentEditor.fill("Please tighten the added line.");
  await reviewCommentEditor.press("Enter");
  await reviewCommentEditor.pressSequentially("Keep the context.");
  if ((await reviewCommentEditor.inputValue()) !== multilineReviewComment) {
    throw new Error("Plain Enter did not add a review-comment line break.");
  }
  await clickDiffLineNumber(window, "additions", 1);
  if ((await reviewCommentEditor.inputValue()) !== multilineReviewComment)
    throw new Error("Click extension lost the typed body");
  await clickDiffLineNumber(window, "additions", 2);
  if ((await reviewCommentEditor.inputValue()) !== multilineReviewComment)
    throw new Error("Endpoint adjustment lost the typed body");
  await window.screenshot({
    path: path.join(artifactsDir, "desktop-comment-range-draft.png")
  });
  await reviewCommentEditor.press("Meta+Enter");
  const savedReviewComment = window.locator("p").filter({
    hasText: "Please tighten the added line."
  });
  await savedReviewComment.waitFor({ timeout: 10_000 });
  if ((await savedReviewComment.textContent()) !== multilineReviewComment) {
    throw new Error("Command+Enter did not save the multiline review comment.");
  }
  await expectStoredCommentExcerpt(userDataPath, repoPath, multilineReviewComment);
  await expectFileCommentCount(window, "tracked.txt", "1");
  await window.getByRole("button", { name: "Copy for agent" }).click();
  await window
    .getByText("Copied 1 review comment", { exact: true })
    .waitFor({ timeout: 10_000 });
  await expectClipboardReport(app, [
    "# Difftray Review Feedback",
    "Show it with: `git diff HEAD`",
    "Files in the change",
    "`tracked.txt` (new lines 2-3)",
    "```text",
    "> 3 after",
    "Please tighten the added line.",
    "Keep the context."
  ]);
  await window.screenshot({
    fullPage: true,
    path: path.join(artifactsDir, "desktop-review-workflow.png")
  });
  await captureDarkVariant(window, "desktop-review-workflow");
  await window.keyboard.press("KeyR");
  await expectFileReviewState(window, "tracked.txt", "reviewed");
  await expectSelectedFile(window, "zz-notes.md");
  await expectFocusedFile(window, "zz-notes.md");
  await window.getByRole("button", { name: /tracked\.txt modified/ }).click();
  await window.getByRole("button", { name: "Unmark reviewed" }).waitFor({
    timeout: 10_000
  });
  await window.getByRole("button", { name: "Unmark reviewed" }).click();
  await window.getByRole("button", { name: "Mark reviewed" }).waitFor({
    timeout: 10_000
  });
  await window.getByRole("button", { name: "Mark reviewed" }).click();
  await expectFileReviewState(window, "tracked.txt", "reviewed");
  await expectProjectTabSummary(window, "visual-repo", "1/7");
  await expectReviewStateFilterResets(window);
  await window.waitForTimeout(250);
  await window.screenshot({
    fullPage: true,
    path: path.join(artifactsDir, "desktop-review-marked.png")
  });
  await writeFile(
    path.join(repoPath, "tracked.txt"),
    "before\nbranch\nafter\nagain\n",
    "utf8"
  );
  await window.getByRole("button", { name: "Refresh project" }).click();
  await expectWorkspaceIdle(window);
  await window
    .getByRole("button", { name: /tracked\.txt modified.*changed after review/ })
    .waitFor({ timeout: 10_000 });
  await window.getByText("1 file changed after review").waitFor({ timeout: 10_000 });
  await window.screenshot({
    fullPage: true,
    path: path.join(artifactsDir, "desktop-review-invalidated.png")
  });
  await captureDarkVariant(window, "desktop-review-invalidated");
  await captureNarrowVariant(app, window, "desktop-review-invalidated");
  await expectSinceReviewView(app, window);
  await expectDismissibleOpenProjectError(app, window, nonGitPath);
  await window
    .locator('[data-project-tab-name="visual-secondary-repo"]')
    .click({ button: "right" });
  await window
    .getByRole("menu", {
      name: "Repository tab actions for visual-secondary-repo"
    })
    .getByRole("menuitem", { name: "Close Repository" })
    .click();
  await window
    .locator('[data-project-tab-name="visual-secondary-repo"]')
    .waitFor({ state: "detached", timeout: 10_000 });
  await window
    .locator('[data-project-tab-name="visual-repo"][data-active="true"]')
    .waitFor({ timeout: 10_000 });
  await app.evaluate(({ Menu }) => {
    const closeRepositoryItem =
      Menu.getApplicationMenu()?.getMenuItemById("repository-close");

    if (closeRepositoryItem?.accelerator !== "CommandOrControl+W") {
      throw new Error(
        `Expected the close repository shortcut to be CommandOrControl+W, got ${closeRepositoryItem?.accelerator}`
      );
    }

    closeRepositoryItem.click();
  });
  await window
    .locator('[data-project-tab-name="visual-repo"]')
    .waitFor({ state: "detached", timeout: 10_000 });
  await window.getByRole("heading", { name: "No repository open" }).waitFor({
    timeout: 10_000
  });
  await expectApplicationMenuItemEnabled(app, "file-show-in-finder", false);
  await openRepositoryFromDialog(app, window, secondaryRepoPath);
  await window.getByRole("button", { name: "Close repository" }).click();
  await window.getByRole("heading", { name: "No repository open" }).waitFor({
    timeout: 10_000
  });
  await writeFile(path.join(repoPath, "new-file.txt"), "++counter\nsecond new line\n");
  await openRepositoryFromDialog(app, window, repoPath);
  await expectApplicationMenuItemEnabled(app, "file-show-in-finder", true);
  const newFileRow = window.getByRole("button", { name: "new-file.txt added" });
  await newFileRow.getByText("+2", { exact: true }).waitFor({ timeout: 10_000 });
  await newFileRow.getByText("-0", { exact: true }).waitFor();
  if ((await newFileRow.getAttribute("data-selected")) !== "false") {
    throw new Error("Expected new-file counts to be available before selection.");
  }
  await window.screenshot({
    path: path.join(artifactsDir, "desktop-new-file-before-selection.png")
  });
  await newFileRow.click();
  await window.waitForFunction(() => {
    const pre = document
      .querySelector("diffs-container")
      ?.shadowRoot?.querySelector("pre");
    return pre?.textContent.includes("second new line");
  });
  await newFileRow.getByText("+2", { exact: true }).waitFor();
  await window.screenshot({
    path: path.join(artifactsDir, "desktop-new-file-diff.png")
  });
  await window.close();
  await expectApplicationMenuItemEnabled(app, "file-show-in-finder", false);
} finally {
  await app.close();
}

// The same hostile content as the browser harness fixtures of the phone diff surface.
function renderedMarkdownFixture() {
  const lines = [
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
  return {
    after: `${lines.join("\n")}\n`,
    before: `${[...lines.slice(0, 2), "Intro paragraph.", ...lines.slice(3, 6)].join("\n")}\n`
  };
}

function renderedHtmlFixture() {
  return `${[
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
  ].join("\n")}\n`;
}

async function checkRenderedViews(app, window) {
  const renderedRequests = [];
  const onRenderedRequest = (request) => renderedRequests.push(request.url());
  window.on("request", onRenderedRequest);

  await window.getByRole("button", { name: /zz-notes\.md modified/ }).click();
  await expectCommentEditSurvivesRenderedView(window);
  await window.getByRole("button", { name: "Show rendered view" }).click();
  const markdownView = window.locator(".rendered-view--markdown");
  await markdownView.waitFor({ timeout: 10_000 });
  const markdown = await markdownView.evaluate((view) => {
    return {
      added: view.querySelectorAll('[data-change="added"]').length,
      hostileElements: view.querySelectorAll("script, img, iframe, a[href]").length,
      text: view.textContent ?? ""
    };
  });
  if (markdown.hostileElements !== 0) {
    throw new Error("Rendered Markdown created active elements");
  }
  if (
    !markdown.text.includes("<script>window.__difftrayHarnessXss") ||
    !markdown.text.includes("[image: diagram]")
  ) {
    throw new Error("Rendered Markdown must show raw HTML and images as text");
  }
  if (markdown.added !== 3 || markdown.text.includes("Intro paragraph.")) {
    throw new Error(
      `Rendered Markdown must mark three added blocks and hide removed text: ${JSON.stringify(markdown)}`
    );
  }
  await window.getByRole("button", { name: "Show diff" }).waitFor({ timeout: 10_000 });
  if ((await window.getByRole("group", { name: "Diff side focus" }).count()) !== 0) {
    throw new Error("The rendered view must hide the diff side controls");
  }
  await window.screenshot({
    fullPage: true,
    path: path.join(artifactsDir, "desktop-rendered-markdown.png")
  });

  await window.getByRole("button", { name: /zz-plan\.html modified/ }).click();
  // The override belongs to the Markdown file, so the HTML file opens as a diff.
  await window
    .getByRole("button", { name: "Show rendered view" })
    .waitFor({ timeout: 10_000 });
  await window.getByRole("button", { name: "Show rendered view" }).click();
  const frame = window.frameLocator("iframe.rendered-view__frame");
  await frame
    .locator("#styled")
    .filter({ hasText: "Harness HTML plan" })
    .waitFor({ timeout: 10_000 });
  const color = await frame
    .locator("#styled")
    .evaluate((heading) => getComputedStyle(heading).color);
  if (color !== "rgb(1, 2, 3)") {
    throw new Error(`Inline styles must apply in the frame, saw ${color}`);
  }
  // innerText: textContent would include the source of the inert script elements.
  if ((await frame.locator("body").innerText()).includes("SCRIPT RAN")) {
    throw new Error("Scripts must not run in the sealed frame");
  }
  await window.screenshot({
    fullPage: true,
    path: path.join(artifactsDir, "desktop-rendered-html.png")
  });

  await app.evaluate(({ Menu }) =>
    Menu.getApplicationMenu()?.getMenuItemById("view-toggle-rendered-view")?.click()
  );
  await window
    .locator("iframe.rendered-view__frame")
    .waitFor({ state: "detached", timeout: 10_000 });
  await window
    .getByRole("button", { name: "Show rendered view" })
    .waitFor({ timeout: 10_000 });

  await window.getByRole("button", { name: /zz-notes\.md modified/ }).click();
  await window.getByRole("button", { name: "Show diff" }).click();
  await window.getByRole("button", { name: /preview\.png modified/ }).click();
  window.off("request", onRenderedRequest);
  const hostile = renderedRequests.filter((requestUrl) => requestUrl.includes("hostile"));
  if (hostile.length > 0) {
    throw new Error(`Rendered views made hostile requests:\n${hostile.join("\n")}`);
  }
}

async function expectCommentEditSurvivesRenderedView(window) {
  await expectRenderedDiffText(window, "Intro paragraph, now changed.");
  await waitForDiffSettled(window);
  await clickDiffLineNumber(window, "additions", 3);
  const editor = window.locator('textarea[aria-label="Review comment"]');
  await editor.fill("Saved body");
  await editor.press("Meta+Enter");
  await window.getByRole("button", { name: "Edit review comment" }).click();
  await editor.fill("Unsaved edit");
  await window.getByRole("button", { name: "Show rendered view" }).click();
  await window.locator(".rendered-view--markdown").waitFor({ timeout: 10_000 });
  await window.getByRole("button", { name: "Show diff" }).click();
  await editor.waitFor({ timeout: 10_000 });
  if ((await editor.inputValue()) !== "Unsaved edit") {
    throw new Error("Toggling the rendered view lost an unsaved comment edit");
  }
  await window.getByRole("button", { exact: true, name: "Cancel" }).click();
  await window.locator("p").filter({ hasText: "Saved body" }).waitFor();
  await window.getByRole("button", { name: "Delete review comment" }).click();
  await window
    .getByRole("button", { name: "Delete review comment" })
    .waitFor({ state: "detached", timeout: 10_000 });
}

async function createChangedRepository(name = "visual-repo") {
  const parent = await mkdtemp(path.join(tmpdir(), "difftray-visual-"));
  const repo = path.join(parent, name);
  const includeContextFile = name === "visual-repo";
  const contextLines = Array.from(
    { length: 140 },
    (_, index) => `context line ${index + 1}`
  );
  const longContextLines = Array.from(
    { length: 1_000 },
    (_, index) => `long context line ${index + 1}`
  );

  await mkdir(repo);
  git(repo, ["init", "--initial-branch=main"]);
  git(repo, ["config", "user.email", "visual@example.invalid"]);
  git(repo, ["config", "user.name", "Visual Smoke"]);
  await writeFile(path.join(repo, "tracked.txt"), "before\n", "utf8");
  if (includeContextFile) {
    await writeFile(path.join(repo, "preview.png"), pngFixture("before"));
    await writeFile(
      path.join(repo, "zz-notes.md"),
      renderedMarkdownFixture().before,
      "utf8"
    );
    await writeFile(
      path.join(repo, "zz-plan.html"),
      "<!doctype html><p>before</p>",
      "utf8"
    );
    await writeFile(path.join(repo, "context.txt"), `${contextLines.join("\n")}\n`);
    await writeFile(
      path.join(repo, "long-context.txt"),
      `${longContextLines.join("\n")}\n`
    );
  }
  git(repo, ["add", "."]);
  git(repo, ["commit", "-m", "Initial"]);
  git(repo, ["checkout", "-b", "feature/review"]);
  await writeFile(path.join(repo, "tracked.txt"), "before\nbranch\n", "utf8");
  git(repo, ["commit", "-am", "Branch change"]);
  if (includeContextFile) {
    git(repo, ["worktree", "add", path.join(parent, `${name}-sibling`), "main"]);
  }
  await writeFile(path.join(repo, "tracked.txt"), "before\nbranch\nafter\n", "utf8");
  if (includeContextFile) {
    await writeFile(path.join(repo, "preview.png"), pngFixture("after"));
    await writeFile(
      path.join(repo, "zz-notes.md"),
      renderedMarkdownFixture().after,
      "utf8"
    );
    await writeFile(path.join(repo, "zz-plan.html"), renderedHtmlFixture(), "utf8");
    const changedContextLines = [...contextLines];
    for (let index = 0; index < 90; index += 1) {
      changedContextLines[index] = `changed context line ${index + 1}`;
    }
    await writeFile(
      path.join(repo, "context.txt"),
      `${changedContextLines.join("\n")}\n`,
      "utf8"
    );
    const changedLongContextLines = [...longContextLines];
    for (let index = 0; index < 600; index += 1) {
      changedLongContextLines[index] = `changed long context line ${index + 1}`;
    }
    changedLongContextLines[0] = `changed long context line 1 ${"x".repeat(240)}`;
    changedLongContextLines[599] = `changed long context line 600 ${"x".repeat(240)}`;
    await writeFile(
      path.join(repo, "long-context.txt"),
      `${changedLongContextLines.join("\n")}\n`,
      "utf8"
    );
  }
  await writeFile(
    path.join(repo, "schema.generated.ts"),
    "export const value = 1;\n",
    "utf8"
  );

  return realpath(repo);
}

async function expectStoredCommentExcerpt(userDataPath, repoPath, body) {
  const { reviewTarget } = await loadWorkingTreeReviewTarget(repoPath);
  const reviewTargetId = createReviewTargetId({
    ...(reviewTarget.headRefName ? { headRefName: reviewTarget.headRefName } : {}),
    headSha: reviewTarget.headSha,
    kind: "working_tree",
    projectId: reviewTarget.projectId
  });
  const storage = openStorage(path.join(userDataPath, "data", "difftray.sqlite"));

  try {
    const comment = storage
      .listReviewComments(reviewTargetId)
      .find((stored) => stored.body === body);
    if (!comment) throw new Error("Saved review comment is not in storage.");
    if (
      typeof comment.excerptJson !== "string" ||
      parseFeedbackExcerpt(comment.excerptJson)?.kind !== "lines"
    )
      throw new Error("Saved review comment has no parseable line excerpt.");
  } finally {
    storage.close();
  }
}

async function seedRecentProject(userDataPath, repoPath) {
  const dataDir = path.join(userDataPath, "data");
  await mkdir(dataDir, { recursive: true });
  const storage = openStorage(path.join(dataDir, "difftray.sqlite"));

  try {
    storage.upsertProject({
      id: repoPath,
      lastOpenedAt: "2026-01-01T00:00:00.000Z",
      name: path.basename(repoPath),
      path: repoPath
    });
    storage.appendProjectToTabOrder(repoPath);
  } finally {
    storage.close();
  }
}

function git(cwd, args) {
  execFileSync("git", args, {
    cwd,
    stdio: "ignore"
  });
}

function pngFixture(side) {
  return Buffer.from(
    side === "before"
      ? "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZgL8AAAAASUVORK5CYII="
      : "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64"
  );
}

async function expectDecodedImage(window, accessibleName) {
  await window.waitForFunction((name) => {
    const image = [...document.querySelectorAll("img")].find(
      (candidate) => candidate.alt === name
    );

    return image?.complete === true && image.naturalWidth > 0;
  }, accessibleName);
}

async function expectDistinctImageSources(window) {
  await window.waitForFunction(() => {
    const before = document.querySelector('img[alt^="Before image"]');
    const after = document.querySelector('img[alt^="After image"]');

    return (
      before instanceof HTMLImageElement &&
      after instanceof HTMLImageElement &&
      before.src !== after.src
    );
  });
}

async function expectMissing(window, role, text) {
  await window.waitForFunction(
    ({ roleName, accessibleText }) => {
      return [...document.querySelectorAll(roleName)].every(
        (element) => !element.textContent?.includes(accessibleText)
      );
    },
    { accessibleText: text, roleName: role }
  );
}

async function expectProjectTabSummary(window, projectName, count) {
  await window.waitForFunction(
    ({ expectedCount, targetProjectName }) => {
      const projectTab = [...document.querySelectorAll("button")].find((button) => {
        const text = button.textContent ?? "";

        return text.includes(targetProjectName) && text.includes(expectedCount);
      });

      return Boolean(projectTab) && !projectTab?.querySelector("[data-state]");
    },
    { expectedCount: count, targetProjectName: projectName }
  );
}

async function dismissErrorBanner(window, errorText) {
  await window.getByText(errorText).waitFor({ timeout: 10_000 });
  await window.getByRole("button", { name: "Dismiss error" }).click();
  await window.getByText(errorText).waitFor({ state: "detached", timeout: 10_000 });
}

async function expectSelectedFileFinderActions(app, window, repoPath) {
  const expectedPath = await realpath(path.join(repoPath, "tracked.txt"));

  await app.evaluate(({ shell }) => {
    const originalShowItemInFolder = shell.showItemInFolder;

    globalThis.__difftrayShownFilePaths = [];
    globalThis.__difftrayRestoreShowItemInFolder = () => {
      shell.showItemInFolder = originalShowItemInFolder;
    };
    shell.showItemInFolder = (filePath) => {
      globalThis.__difftrayShownFilePaths.push(filePath);
    };
  });

  try {
    const row = window.getByRole("button", { name: /tracked\.txt modified/ });

    await row.click();
    await expectSelectedFile(window, "tracked.txt");
    await window.keyboard.press("Meta+KeyK");
    const commandPalette = window.getByRole("dialog", { name: "Command palette" });
    await commandPalette.waitFor({ timeout: 10_000 });
    await window.keyboard.type("selected file");
    await commandPalette
      .getByRole("button", { name: "Open selected file in Editor" })
      .waitFor({ timeout: 10_000 });
    await commandPalette
      .getByRole("button", { name: "Show selected file in Finder" })
      .waitFor({ timeout: 10_000 });
    await window.keyboard.press("Escape");
    await commandPalette.waitFor({ state: "detached", timeout: 10_000 });

    await row.click({ button: "right", position: { x: 12, y: 12 } });
    const contextMenu = window.getByRole("menu", {
      name: "File actions for tracked.txt"
    });
    await contextMenu.waitFor({ timeout: 10_000 });
    await window.screenshot({
      fullPage: true,
      path: path.join(artifactsDir, "desktop-file-context-menu.png")
    });
    await window.getByRole("menuitem", { name: "Show in Finder" }).click();
    await expectShownFilePathCount(app, 1);
    await expectFocusedFile(window, "tracked.txt");

    await expectApplicationMenuItemEnabled(app, "file-show-in-finder", true);
    await app.evaluate(({ Menu }) => {
      Menu.getApplicationMenu()?.getMenuItemById("file-show-in-finder")?.click();
    });
    await expectShownFilePathCount(app, 2);

    const shownPaths = await app.evaluate(
      () => globalThis.__difftrayShownFilePaths ?? []
    );
    if (shownPaths.some((shownPath) => shownPath !== expectedPath)) {
      throw new Error(
        `Selected-file Finder action used unexpected paths: ${shownPaths.join(", ")}`
      );
    }
  } finally {
    await app.evaluate(() => {
      globalThis.__difftrayRestoreShowItemInFolder?.();
      delete globalThis.__difftrayRestoreShowItemInFolder;
      delete globalThis.__difftrayShownFilePaths;
    });
  }
}

async function expectShownFilePathCount(app, expectedCount) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const count = await app.evaluate(
      () => globalThis.__difftrayShownFilePaths?.length ?? 0
    );

    if (count === expectedCount) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 25));
  }

  throw new Error(`Expected ${expectedCount} selected-file Finder actions.`);
}

async function expectApplicationMenuItemEnabled(app, itemId, expectedEnabled) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const enabled = await app.evaluate(
      ({ Menu }, id) => Menu.getApplicationMenu()?.getMenuItemById(id)?.enabled,
      itemId
    );

    if (enabled === expectedEnabled) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 25));
  }

  throw new Error(
    `Expected application menu item ${itemId} enabled=${String(expectedEnabled)}.`
  );
}

async function expectDismissibleOpenProjectError(app, window, folderPath) {
  await app.evaluate(({ dialog }, selectedPath) => {
    const originalShowOpenDialog = dialog.showOpenDialog;

    globalThis.__difftrayRestoreShowOpenDialog = () => {
      dialog.showOpenDialog = originalShowOpenDialog;
    };
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [selectedPath]
    });
  }, folderPath);

  try {
    await window.getByRole("button", { name: "Open repository" }).click();
    await window.getByRole("button", { name: "Open Repositories…" }).click();
    await dismissErrorBanner(window, "Selected folder is not inside a Git repository.");
  } finally {
    await app.evaluate(() => {
      globalThis.__difftrayRestoreShowOpenDialog?.();
      delete globalThis.__difftrayRestoreShowOpenDialog;
    });
  }
}

async function openRepositoryFromDialog(app, window, folderPath) {
  await app.evaluate(({ dialog }, selectedPath) => {
    const originalShowOpenDialog = dialog.showOpenDialog;

    globalThis.__difftrayRestoreShowOpenDialog = () => {
      dialog.showOpenDialog = originalShowOpenDialog;
    };
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [selectedPath]
    });
  }, folderPath);

  try {
    await window.getByRole("button", { name: "Open repository" }).click();
    await window.getByRole("button", { name: "Open Repositories…" }).click();
    await window
      .getByRole("button", { name: /tracked\.txt modified/ })
      .waitFor({ timeout: 10_000 });
  } finally {
    await app.evaluate(() => {
      globalThis.__difftrayRestoreShowOpenDialog?.();
      delete globalThis.__difftrayRestoreShowOpenDialog;
    });
  }
}

async function dragProjectTabBefore(window, draggedProjectName, targetProjectName) {
  // Dispatch the HTML5 drag sequence in the page instead of using locator.dragTo.
  // Playwright intercepts a mouse-driven drag only when its utility-world probe
  // sees dragstart; when that probe misses (as right after a relaunch), Chromium
  // starts a real OS drag that synthetic mouse events never finish. That leaves
  // the order unchanged, and the dragged tab's path can surface as a folder
  // drop that keeps the repository drop overlay up.
  await window
    .locator(`[data-project-tab-name="${draggedProjectName}"][draggable="true"]`)
    .waitFor({ timeout: 10_000 });
  await window.evaluate(
    ({ draggedName, targetName }) => {
      const draggedTab = document.querySelector(
        `[data-project-tab-name="${draggedName}"]`
      );
      const targetTab = document.querySelector(`[data-project-tab-name="${targetName}"]`);

      if (!draggedTab || !targetTab) {
        throw new Error(`Missing project tabs ${draggedName} or ${targetName}`);
      }

      const targetBounds = targetTab.getBoundingClientRect();
      const dataTransfer = new DataTransfer();
      const position = {
        clientX: targetBounds.left + 8,
        clientY: targetBounds.top + targetBounds.height / 2
      };
      const dispatch = (element, type, init = {}) =>
        element.dispatchEvent(
          new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer, ...init })
        );

      dispatch(draggedTab, "dragstart");
      dispatch(targetTab, "dragenter", position);
      dispatch(targetTab, "dragover", position);
      dispatch(targetTab, "drop", position);
      dispatch(draggedTab, "dragend", position);
    },
    { draggedName: draggedProjectName, targetName: targetProjectName }
  );
}

async function expectRepositoryDropOverlayDismissal(window) {
  if (!(await window.url()).endsWith("/dist/renderer/index.html")) {
    throw new Error(`Unexpected desktop renderer URL: ${window.url()}`);
  }
  if ((await window.title()) !== "Difftray") {
    throw new Error("Unexpected desktop renderer title");
  }
  const runtimeErrors = [];
  const onConsole = (message) => {
    if (message.type() === "error") runtimeErrors.push(message.text());
  };
  const onPageError = (error) => runtimeErrors.push(error.message);
  window.on("console", onConsole);
  window.on("pageerror", onPageError);
  const overlay = window.getByRole("status").filter({
    hasText: "Drop repositories to open"
  });

  async function beginExternalFolderDrag() {
    await window.evaluate(() => {
      const file = new File([""], "repository", { type: "application/x-directory" });
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(file);
      const event = new DragEvent("dragenter", {
        bubbles: true,
        cancelable: true,
        dataTransfer
      });
      document.body.dispatchEvent(event);
    });
    await overlay.waitFor({ timeout: 10_000 });
  }

  async function expectOverlayCleared(label) {
    await overlay.waitFor({ state: "detached", timeout: 10_000 });
    // Allow any queued React update to settle before beginning the next drag.
    await window.waitForTimeout(50);
    if (await overlay.count()) {
      throw new Error(`Expected repository drop overlay to clear after ${label}`);
    }
  }

  await beginExternalFolderDrag();
  await window.screenshot({
    path: path.join(artifactsDir, "desktop-repository-drop-overlay.png")
  });
  await window.evaluate(() => {
    const parent = document.body;
    const child = document.querySelector("#root") ?? parent.firstElementChild;
    if (!child) throw new Error("Missing nested target for repository drag transition");
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(
      new File([""], "repository", { type: "application/x-directory" })
    );
    const enterChild = new DragEvent("dragenter", {
      bubbles: true,
      cancelable: true,
      dataTransfer
    });
    child.dispatchEvent(enterChild);
    const leaveParent = new DragEvent("dragleave", {
      bubbles: true,
      cancelable: true,
      dataTransfer
    });
    Object.defineProperty(leaveParent, "relatedTarget", { value: child });
    parent.dispatchEvent(leaveParent);
  });
  await overlay.waitFor({ timeout: 10_000 });

  // The final window exit can omit dragleave events for still-connected nested
  // targets after Chromium changes the target under an external file drag.
  await window.evaluate(() => {
    const event = new DragEvent("dragleave", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "relatedTarget", { value: null });
    document.body.dispatchEvent(event);
  });
  await expectOverlayCleared("a final leave with an unmatched nested target");

  await beginExternalFolderDrag();
  await window.keyboard.press("Escape");
  await expectOverlayCleared("Escape");

  await beginExternalFolderDrag();
  await window.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expectOverlayCleared("window blur");

  await beginExternalFolderDrag();
  await window.evaluate(() => {
    document.body.dispatchEvent(new DragEvent("dragend", { bubbles: true }));
  });
  await expectOverlayCleared("dragend");

  await beginExternalFolderDrag();
  await window.evaluate(() =>
    window.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }))
  );
  await expectOverlayCleared("normal pointer movement");
  await window.getByRole("button", { name: /tracked\.txt modified/ }).click();
  await window.getByRole("button", { name: "Mark reviewed" }).waitFor();
  await window.screenshot({
    path: path.join(artifactsDir, "desktop-repository-drop-dismissed.png")
  });
  window.off("console", onConsole);
  window.off("pageerror", onPageError);
  if (runtimeErrors.length > 0) {
    throw new Error(`Repository drop interaction errors: ${runtimeErrors.join("; ")}`);
  }
}

async function expectProjectTabOrder(window, projectNames) {
  const deadline = Date.now() + 30_000;
  let actualProjectNames = [];

  while (Date.now() < deadline) {
    actualProjectNames = await window
      .locator("[data-project-tab-name]")
      .evaluateAll((tabs) =>
        tabs.map((tab) => tab.getAttribute("data-project-tab-name")).filter(Boolean)
      );

    if (
      projectNames.every(
        (projectName, index) => actualProjectNames[index] === projectName
      )
    ) {
      return;
    }

    await window.waitForTimeout(100);
  }

  throw new Error(
    `Expected project tab order ${projectNames.join(", ")}, got ${actualProjectNames.join(", ")}`
  );
}

async function expectProjectTabsEnabled(window) {
  await window.waitForFunction(() => {
    return [...document.querySelectorAll("[data-project-tab-name] button")].every(
      (button) => !button.disabled
    );
  });
}

async function expectProjectTabsScrollable(window) {
  const tabBar = window.locator('[data-project-tab-bar="true"]');
  const tabScroller = window.locator('[data-project-tab-scroller="true"]');

  await expectNoDragRegion(tabBar, "project tab bar");
  await tabScroller.evaluate((element) => {
    element.style.flex = "0 0 160px";
    element.style.maxWidth = "160px";
    element.scrollLeft = 0;
  });

  const metrics = await tabScroller.evaluate((element) => ({
    clientWidth: element.clientWidth,
    scrollWidth: element.scrollWidth
  }));

  if (metrics.scrollWidth <= metrics.clientWidth) {
    throw new Error(`Expected overflowing project tabs, got ${JSON.stringify(metrics)}`);
  }

  await window.locator('[data-project-tab-name="visual-repo"]').hover();
  await window.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  });
  await window.mouse.wheel(0, 120);
  await window.waitForFunction(() => {
    const element = document.querySelector('[data-project-tab-scroller="true"]');
    return element instanceof HTMLElement && element.scrollLeft > 0;
  });

  await tabScroller.evaluate((element) => {
    element.scrollLeft = 0;
  });
  await window.mouse.wheel(60, 0);
  await window.waitForFunction(() => {
    const element = document.querySelector('[data-project-tab-scroller="true"]');
    return element instanceof HTMLElement && element.scrollLeft > 0;
  });

  await tabScroller.evaluate((element) => {
    element.style.removeProperty("flex");
    element.style.removeProperty("max-width");
    element.scrollLeft = 0;
  });
}

async function expectReviewStateFilterResets(window) {
  const reviewFilter = window.getByRole("group", { name: "Review state filter" });
  const filterInput = window.getByRole("textbox", { name: "Filter files" });
  const pendingRow = window.getByRole("button", { name: /schema\.generated\.ts/ });

  await reviewFilter.getByRole("button", { name: "Show reviewed files only" }).click();
  await pendingRow.waitFor({ state: "detached", timeout: 10_000 });
  await window
    .getByRole("button", { name: /tracked\.txt modified/ })
    .waitFor({ timeout: 10_000 });
  await filterInput.fill("zzz-no-match");
  await expectReviewTogglesInsideFilterField(window);
  await window.screenshot({
    path: path.join(artifactsDir, "desktop-review-filter-narrow.png")
  });
  await window
    .getByText("No reviewed files match “zzz-no-match”", { exact: true })
    .waitFor({ timeout: 10_000 });
  await window.getByRole("button", { name: "Clear filter", exact: true }).click();
  await pendingRow.waitFor({ timeout: 10_000 });

  if ((await filterInput.inputValue()) !== "") {
    throw new Error("Clear filter left text in the file filter");
  }

  const reviewedPressed = await reviewFilter
    .getByRole("button", { name: "Show reviewed files only" })
    .getAttribute("aria-pressed");

  if (reviewedPressed !== "false") {
    throw new Error("Clear filter left the reviewed files toggle on");
  }
}

// The smoke run leaves the file pane at its 220px minimum, where the active
// review word once pushed the last toggle past the field's edge.
async function expectReviewTogglesInsideFilterField(window) {
  const field = await window
    .locator("div", { has: window.getByRole("textbox", { name: "Filter files" }) })
    .last()
    .boundingBox();
  const toggle = await window
    .getByRole("button", { name: "Show reviewed files only" })
    .boundingBox();

  if (!field || !toggle || toggle.x + toggle.width > field.x + field.width + 0.5) {
    throw new Error(
      `Review toggle overflows the filter field: ${JSON.stringify({ field, toggle })}`
    );
  }
}

async function expectFileReviewState(window, filename, state) {
  await window.waitForFunction(
    ({ expectedState, targetFilename }) => {
      const fileButton = [...document.querySelectorAll("button")].find((button) =>
        button.textContent?.includes(targetFilename)
      );

      return Boolean(fileButton?.querySelector(`[data-review-state="${expectedState}"]`));
    },
    { expectedState: state, targetFilename: filename }
  );
}

async function expectFileStats(window, filename, additions, deletions) {
  await window.waitForFunction(
    ({ expectedAdditions, expectedDeletions, targetFilename }) => {
      const fileButton = [...document.querySelectorAll("button")].find((button) =>
        button.textContent?.includes(targetFilename)
      );
      const text = fileButton?.textContent ?? "";

      return text.includes(expectedAdditions) && text.includes(expectedDeletions);
    },
    {
      expectedAdditions: additions,
      expectedDeletions: deletions,
      targetFilename: filename
    }
  );
}

async function expectFileCommentCount(window, filename, count) {
  await window.waitForFunction(
    ({ expectedCount, targetFilename }) => {
      const fileButton = [...document.querySelectorAll("button")].find((button) =>
        button.textContent?.includes(targetFilename)
      );
      const badge = fileButton?.querySelector('[title="Review comments"]');

      return badge?.textContent?.trim() === expectedCount;
    },
    { expectedCount: count, targetFilename: filename }
  );
}

async function expectSelectedFile(window, filename) {
  await window.waitForFunction((targetFilename) => {
    const selectedButton = document.querySelector('button[data-selected="true"]');

    return selectedButton?.textContent?.includes(targetFilename);
  }, filename);
}

async function expectWorkspaceIdle(window) {
  await window.locator('section[aria-busy="false"]').waitFor({ timeout: 10_000 });
}

async function additionGutterBoxes(window, startLine, endLine) {
  const [dragStart, dragEnd] = await window
    .locator("[data-additions] [data-column-number]")
    .evaluateAll(
      (gutters, lineNumbers) =>
        lineNumbers.map((lineNumber) => {
          const gutter = gutters.find(
            (element) => element.getAttribute("data-column-number") === String(lineNumber)
          );
          if (!gutter) return null;
          const { height, width, x, y } = gutter.getBoundingClientRect();

          return { height, width, x, y };
        }),
      [startLine, endLine]
    );

  return { dragEnd, dragStart };
}

async function waitForDiffSettled(window, quietMs = 400, timeoutMs = 15_000) {
  await window.evaluate(
    ({ quietMs, timeoutMs }) =>
      new Promise((resolve, reject) => {
        const root = document.querySelector(
          "[data-diff-layout] diffs-container"
        )?.shadowRoot;
        if (!root) {
          reject(new Error("Missing diff shadow root"));
          return;
        }
        let quiet;
        const settle = () => {
          clearTimeout(quiet);
          quiet = setTimeout(() => {
            observer.disconnect();
            clearTimeout(deadline);
            resolve();
          }, quietMs);
        };
        const observer = new MutationObserver(settle);
        const deadline = setTimeout(() => {
          observer.disconnect();
          clearTimeout(quiet);
          reject(new Error(`Diff kept changing for ${String(timeoutMs)}ms`));
        }, timeoutMs);
        observer.observe(root, { attributes: true, childList: true, subtree: true });
        settle();
      }),
    { quietMs, timeoutMs }
  );
}

async function clickDiffLineNumber(window, side, lineNumber) {
  const selector = `[data-${side}] [data-column-number="${String(lineNumber)}"]`;

  await window.locator(selector).first().click({ timeout: 10_000 });
}

async function expectClipboardReport(app, snippets) {
  const text = await app.evaluate(({ clipboard }) => clipboard.readText());
  const missing = snippets.filter((snippet) => !text.includes(snippet));

  if (missing.length > 0) {
    throw new Error(`Clipboard report is missing: ${missing.join(", ")}`);
  }
}

async function expectClipboardText(app, expectedText) {
  const text = await app.evaluate(({ clipboard }) => clipboard.readText());

  if (text !== expectedText) {
    throw new Error(`Expected clipboard text ${expectedText}, got ${text}`);
  }
}

async function expectFocusedFile(window, filename) {
  await window.waitForFunction((targetFilename) => {
    return document.activeElement?.textContent?.includes(targetFilename);
  }, filename);
}

async function setDiffScrollTopFromBottom(window, offsetFromBottom) {
  await window.locator("[data-diff-layout]").evaluate((surface) => {
    surface.scrollTop = surface.scrollHeight - surface.clientHeight;
    surface.dispatchEvent(new Event("scroll", { bubbles: true }));
  });
  await window.waitForTimeout(250);

  return window
    .locator("[data-diff-layout]")
    .evaluate((surface, nextOffsetFromBottom) => {
      const maxScrollTop = surface.scrollHeight - surface.clientHeight;
      const nextScrollTop = Math.max(0, maxScrollTop - nextOffsetFromBottom);

      surface.scrollTop = nextScrollTop;
      surface.dispatchEvent(new Event("scroll", { bubbles: true }));

      return nextScrollTop;
    }, offsetFromBottom);
}

async function expectDiffScrollTopBetween(window, minimumScrollTop, maximumScrollTop) {
  try {
    await window.waitForFunction(
      ({ maximum, minimum }) => {
        const surface = document.querySelector("[data-diff-layout]");

        return (
          surface instanceof HTMLElement &&
          surface.scrollTop >= minimum &&
          surface.scrollTop <= maximum
        );
      },
      { maximum: maximumScrollTop, minimum: minimumScrollTop }
    );
  } catch (error) {
    const actual = await diffScrollState(window);

    throw new Error(
      `Expected diff scrollTop between ${minimumScrollTop} and ${maximumScrollTop}, got ${actual.scrollTop} of max ${actual.maxScrollTop}`,
      { cause: error }
    );
  }
}

async function expectDiffScrollTopAtMost(window, scrollTop) {
  try {
    await window.waitForFunction((maximumScrollTop) => {
      const surface = document.querySelector("[data-diff-layout]");

      return surface instanceof HTMLElement && surface.scrollTop <= maximumScrollTop;
    }, scrollTop);
  } catch (error) {
    const actual = await diffScrollState(window);

    throw new Error(
      `Expected diff scrollTop at most ${scrollTop}, got ${actual.scrollTop} of max ${actual.maxScrollTop}`,
      { cause: error }
    );
  }
}

async function diffScrollState(window) {
  return window.locator("[data-diff-layout]").evaluate((surface) => {
    return {
      clientHeight: surface.clientHeight,
      maxScrollTop: surface.scrollHeight - surface.clientHeight,
      scrollHeight: surface.scrollHeight,
      scrollTop: surface.scrollTop
    };
  });
}

async function runCommand(window, query, commandName) {
  await window.keyboard.press("Meta+KeyK");
  await window.getByRole("dialog", { name: "Command palette" }).waitFor({
    timeout: 10_000
  });
  await window.keyboard.type(query);
  await window.getByRole("button", { name: commandName }).click();
  await window.getByRole("dialog", { name: "Command palette" }).waitFor({
    state: "detached",
    timeout: 10_000
  });
}

async function expectRenderedFocusedSide(window, side) {
  try {
    await window.waitForFunction((expectedSide) => {
      const diffElement = document.querySelector("[data-diff-layout] diffs-container");
      const pre = diffElement?.shadowRoot?.querySelector("pre[data-diff-type='single']");

      return (
        pre instanceof HTMLElement &&
        Boolean(pre.querySelector(`[data-${expectedSide}]`)) &&
        !pre.querySelector("[data-deletions]")
      );
    }, side);
  } catch (error) {
    const debugState = await window.evaluate(() => {
      const diffElement = document.querySelector("[data-diff-layout] diffs-container");
      const pre = diffElement?.shadowRoot?.querySelector("pre");

      return {
        diffElementClassName:
          diffElement instanceof HTMLElement ? diffElement.className : undefined,
        layout: document
          .querySelector("[data-diff-layout]")
          ?.getAttribute("data-diff-layout"),
        preDiffType: pre?.getAttribute("data-diff-type"),
        hasAdditions: Boolean(pre?.querySelector("[data-additions]")),
        hasDeletions: Boolean(pre?.querySelector("[data-deletions]")),
        hostCount: document.querySelectorAll("diffs-container").length
      };
    });

    throw new Error(`Expected focused ${side} diff, got ${JSON.stringify(debugState)}`, {
      cause: error
    });
  }
}

async function expectRenderedUnifiedDiff(window) {
  await window.waitForFunction(() => {
    const diffElement = document.querySelector("[data-diff-layout] diffs-container");
    const pre = diffElement?.shadowRoot?.querySelector("pre[data-diff-type='single']");

    return pre instanceof HTMLElement && Boolean(pre.querySelector("[data-unified]"));
  });
}

async function expectRenderedSplitDiff(window) {
  await window.waitForFunction(() => {
    const diffElement = document.querySelector("diffs-container");
    const pre = diffElement?.shadowRoot?.querySelector("pre[data-diff-type='split']");

    return (
      pre instanceof HTMLElement &&
      Boolean(pre.querySelector("[data-deletions]")) &&
      Boolean(pre.querySelector("[data-additions]"))
    );
  });
}

async function expectRenderedDiffText(window, expectedText) {
  try {
    await window.waitForFunction((text) => {
      const diffElement = document.querySelector("[data-diff-layout] diffs-container");

      return Boolean(diffElement?.shadowRoot?.textContent?.includes(text));
    }, expectedText);
  } catch (error) {
    const debugState = await window.evaluate(() => {
      const surface = document.querySelector("[data-diff-layout]");
      const diffElement = surface?.querySelector("diffs-container");

      return {
        layout:
          surface instanceof HTMLElement
            ? surface.getAttribute("data-diff-layout")
            : undefined,
        scrollTop: surface instanceof HTMLElement ? surface.scrollTop : undefined,
        shadowTextSample: diffElement?.shadowRoot?.textContent?.slice(0, 500)
      };
    });

    throw new Error(
      `Expected rendered diff text ${expectedText}, got ${JSON.stringify(debugState)}`,
      { cause: error }
    );
  }
}

async function expectHorizontalDiffScrollbar(window) {
  const scrollbar = window.getByRole("scrollbar").last();
  try {
    await scrollbar.waitFor({ timeout: 10_000 });
  } catch (error) {
    const debugState = await window.evaluate(() => {
      const host = document.querySelector("[data-diff-layout] diffs-container");
      const codes = Array.from(host?.shadowRoot?.querySelectorAll("[data-code]") ?? []);

      return {
        codeWidths: codes.map((code) => ({
          clientWidth: code.clientWidth,
          scrollWidth: code.scrollWidth
        })),
        overflow: host?.shadowRoot?.querySelector("pre")?.getAttribute("data-overflow"),
        overlays: document.querySelectorAll("[data-diff-horizontal-scrollbars]").length
      };
    });

    throw new Error(
      `Horizontal scrollbar was not visible: ${JSON.stringify(debugState)}`,
      {
        cause: error
      }
    );
  }
  await scrollbar.focus();
  await window.keyboard.press("ArrowRight");
  const bounds = await scrollbar.boundingBox();
  if (!bounds) {
    throw new Error("Horizontal scrollbar has no pointer target");
  }
  await window.mouse.move(bounds.x + 40, bounds.y + bounds.height / 2);
  await window.mouse.down();
  await window.mouse.move(bounds.x + 140, bounds.y + bounds.height / 2);
  await window.mouse.up();

  const state = await window.evaluate(() => {
    const diffElement = document.querySelector("[data-diff-layout] diffs-container");
    const pre = diffElement?.shadowRoot?.querySelector("pre");
    const code = Array.from(
      diffElement?.shadowRoot?.querySelectorAll("[data-code]") ?? []
    )
      .filter((candidate) => candidate instanceof HTMLElement)
      .sort(
        (left, right) =>
          right.scrollWidth - right.clientWidth - (left.scrollWidth - left.clientWidth)
      )[0];

    if (!(code instanceof HTMLElement)) {
      return {
        error: "missing code scroller",
        overflow: pre?.getAttribute("data-overflow")
      };
    }

    const maxScrollLeft = code.scrollWidth - code.clientWidth;
    const track = document.querySelector('[role="scrollbar"]:focus');
    const thumb = track?.firstElementChild;

    return {
      maxScrollLeft,
      overflow: pre?.getAttribute("data-overflow"),
      scrollLeft: code.scrollLeft,
      thumbBackground:
        thumb instanceof HTMLElement
          ? getComputedStyle(thumb).backgroundColor
          : undefined,
      thumbHeight:
        thumb instanceof HTMLElement ? thumb.getBoundingClientRect().height : 0,
      thumbWidth: thumb instanceof HTMLElement ? thumb.getBoundingClientRect().width : 0,
      trackHeight: track instanceof HTMLElement ? track.getBoundingClientRect().height : 0
    };
  });

  if (
    "error" in state ||
    state.maxScrollLeft <= 0 ||
    state.scrollLeft <= 0 ||
    state.trackHeight !== 10 ||
    state.thumbHeight !== 4 ||
    state.thumbWidth < 44 ||
    !state.thumbBackground ||
    state.thumbBackground === "rgba(0, 0, 0, 0)"
  ) {
    throw new Error(
      `Expected a visible horizontal diff scrollbar, got ${JSON.stringify(state)}`
    );
  }

  await scrollbar.evaluate((element) => element.blur());
}

async function expectChecked(window, label) {
  const checked = await window.getByLabel(label, { exact: true }).isChecked();

  if (!checked) {
    throw new Error(`Expected ${label} to be checked`);
  }
}

async function expectUnchecked(window, label) {
  const checked = await window.getByLabel(label, { exact: true }).isChecked();

  if (checked) {
    throw new Error(`Expected ${label} to be unchecked`);
  }
}

async function expectButtonEnabled(window, text) {
  await window.waitForFunction((targetText) => {
    return [...document.querySelectorAll("button")].some((button) => {
      return button.textContent?.includes(targetText) && !button.disabled;
    });
  }, text);
}

async function expectComboboxValue(window, name, expectedValue) {
  const actualValue = await window.getByRole("combobox", { name }).inputValue();

  if (actualValue !== expectedValue) {
    throw new Error(`Expected combobox to be ${expectedValue}, got ${actualValue}`);
  }
}

async function expectDiffTargetLabel(window, expectedLabel) {
  await window.waitForFunction((targetLabel) => {
    const button = [...document.querySelectorAll("button")].find(
      (candidate) => candidate.getAttribute("aria-label") === "Choose diff target"
    );

    return button?.textContent?.trim() === targetLabel;
  }, expectedLabel);
}

async function expectDiffTargetInsideFilePane(window) {
  await window.waitForFunction(() => {
    const dialog = document.querySelector('[role="dialog"][aria-label="Diff target"]');
    const filePane = document.querySelector('nav[aria-label="Changed files"]');

    if (!(dialog instanceof HTMLElement) || !(filePane instanceof HTMLElement)) {
      return false;
    }

    const dialogRect = dialog.getBoundingClientRect();
    const filePaneRect = filePane.getBoundingClientRect();

    return dialogRect.right <= filePaneRect.right + 0.5;
  });
}

async function expectDiffTargetTabsSingleLine(window) {
  await window.waitForFunction(() => {
    const tabs = [
      ...document.querySelectorAll(
        '[role="tablist"][aria-label="Diff target type"] button'
      )
    ];

    return (
      tabs.length === 3 && tabs.every((tab) => tab.getBoundingClientRect().height <= 28)
    );
  });
}

async function resizeFilePane(window, targetWidth) {
  const filePane = window.locator('nav[aria-label="Changed files"]');
  const resizeHandle = window.getByRole("separator", { name: "Resize file list" });
  const [filePaneBox, handleBox] = await Promise.all([
    filePane.boundingBox(),
    resizeHandle.boundingBox()
  ]);

  if (!filePaneBox || !handleBox) {
    throw new Error("Unable to measure file pane resize handles");
  }

  const handleX = handleBox.x + handleBox.width / 2;
  const handleY = handleBox.y + handleBox.height / 2;

  await window.mouse.move(handleX, handleY);
  await window.mouse.down();
  await window.mouse.move(filePaneBox.x + targetWidth, handleY);
  await window.mouse.up();
}

async function expectSettingsDiffModeSelector(window, expectedMode) {
  await window.waitForFunction((mode) => {
    const group = document.querySelector(
      '[role="group"][aria-label="Default diff view"]'
    );

    if (!(group instanceof HTMLElement)) {
      return false;
    }

    const buttons = [...group.querySelectorAll("button")];
    const activeButton = buttons.find((button) => button.dataset.active === "true");

    return (
      buttons.length === 2 &&
      buttons.some((button) => button.textContent?.trim() === "Split") &&
      buttons.some((button) => button.textContent?.trim() === "Unified") &&
      activeButton?.textContent?.trim().toLowerCase() === mode &&
      buttons.every((button) => {
        const rect = button.getBoundingClientRect();

        return rect.width >= 54 && rect.height >= 28;
      })
    );
  }, expectedMode);
}

async function openSettingsFromApplicationMenu(app, window) {
  await app.evaluate(({ Menu }) => {
    Menu.getApplicationMenu()?.getMenuItemById("settings")?.click();
  });
  await window.getByRole("heading", { name: "Settings" }).waitFor({
    timeout: 10_000
  });
}

async function openSettingsPage(window, pageName) {
  await window
    .getByRole("navigation", { name: "Settings sections" })
    .getByRole("button", { name: pageName, exact: true })
    .click();
  await window
    .getByRole("region", { name: pageName, exact: true })
    .waitFor({ timeout: 10_000 });
}

async function expectSettingsWorkspace(window) {
  const dialog = window.getByRole("dialog", { name: "Settings" });
  const detail = window.getByRole("region", { name: "General", exact: true });
  const sidebar = dialog.locator("aside");
  const [
    appearanceSelectorBox,
    backBox,
    contentBox,
    detailBox,
    dialogBox,
    editorSelectorBox,
    sidebarBox,
    viewport
  ] = await Promise.all([
    window.getByRole("combobox", { name: "Appearance" }).boundingBox(),
    window.getByRole("button", { name: "Back to review" }).boundingBox(),
    detail.locator("section").first().boundingBox(),
    detail.boundingBox(),
    dialog.boundingBox(),
    window.getByRole("button", { name: /Editor:/ }).boundingBox(),
    sidebar.boundingBox(),
    window.evaluate(() => ({ height: innerHeight, width: innerWidth }))
  ]);

  if (
    !dialogBox ||
    dialogBox.width < viewport.width - 2 ||
    dialogBox.height < viewport.height - 2
  ) {
    throw new Error(
      `Expected settings to fill the app window, got ${JSON.stringify({ dialogBox, viewport })}`
    );
  }

  if (
    !sidebarBox ||
    sidebarBox.x > 1 ||
    sidebarBox.y > 1 ||
    !dialogBox ||
    sidebarBox.height < dialogBox.height - 2
  ) {
    throw new Error(
      `Expected the settings sidebar to own the full left edge, got ${JSON.stringify({ dialogBox, sidebarBox })}`
    );
  }

  if (
    !backBox ||
    backBox.y < 44 ||
    backBox.x < sidebarBox.x ||
    backBox.x + backBox.width > sidebarBox.x + sidebarBox.width
  ) {
    throw new Error(
      `Expected Back to review to be the first sidebar row below the macOS traffic lights, got ${JSON.stringify({ backBox, sidebarBox })}`
    );
  }

  if (!contentBox || !detailBox) {
    throw new Error("Expected centered settings detail content");
  }

  if (
    !appearanceSelectorBox ||
    !editorSelectorBox ||
    Math.abs(appearanceSelectorBox.width - editorSelectorBox.width) > 1 ||
    Math.abs(appearanceSelectorBox.width - 160) > 1
  ) {
    throw new Error(
      `Expected settings selectors to share the compact 160px width, got ${JSON.stringify({ appearanceSelectorBox, editorSelectorBox })}`
    );
  }

  const leftInset = contentBox.x - detailBox.x;
  const rightInset = detailBox.x + detailBox.width - contentBox.x - contentBox.width;
  if (Math.abs(leftInset - rightInset) > 2) {
    throw new Error(
      `Expected centered settings content, got ${JSON.stringify({ leftInset, rightInset })}`
    );
  }

  if (
    (await window.getByRole("button", { name: "Save", exact: true }).count()) > 0 ||
    (await window.getByRole("button", { name: "Cancel", exact: true }).count()) > 0
  ) {
    throw new Error("Expected settings preferences to autosave without form actions");
  }

  const navigationLabels = await window
    .getByRole("navigation", { name: "Settings sections" })
    .getByRole("button")
    .allTextContents();
  const sidebarLabels = await sidebar.getByRole("button").allTextContents();
  if (
    JSON.stringify(sidebarLabels.map((label) => label.trim())) !==
    JSON.stringify([
      "Back to review",
      "General",
      "Review",
      "Repositories",
      "Agents",
      "Phone companion"
    ])
  ) {
    throw new Error(`Unexpected settings sidebar: ${JSON.stringify(sidebarLabels)}`);
  }
  if (
    JSON.stringify(navigationLabels.map((label) => label.trim())) !==
    JSON.stringify(["General", "Review", "Repositories", "Agents", "Phone companion"])
  ) {
    throw new Error(
      `Unexpected settings navigation: ${JSON.stringify(navigationLabels)}`
    );
  }
}

async function expectAppSettingsPersisted(window, expectedSettings) {
  await window.waitForFunction(async (expected) => {
    const settings = await window.difftray.getAppSettings();

    return Object.entries(expected).every(([key, value]) => settings[key] === value);
  }, expectedSettings);
}

async function setMainWindowBounds(app) {
  return app.evaluate(({ BrowserWindow, screen }) => {
    const window = BrowserWindow.getAllWindows()[0];

    if (!window) {
      throw new Error("Expected a main window to resize");
    }

    const workArea = screen.getDisplayMatching(window.getBounds()).workArea;
    const height = Math.min(700, workArea.height);
    const width = Math.min(1_000, workArea.width);
    const bounds = {
      height,
      width,
      x: workArea.x + Math.max(0, Math.floor((workArea.width - width) / 2)),
      y: workArea.y + Math.max(0, Math.floor((workArea.height - height) / 2))
    };

    window.setBounds(bounds);
    return window.getNormalBounds();
  });
}

async function moveMainWindow(app, deltaX, deltaY) {
  return app.evaluate(
    ({ BrowserWindow }, offsets) => {
      const window = BrowserWindow.getAllWindows()[0];

      if (!window) {
        throw new Error("Expected a main window to move");
      }

      const bounds = window.getBounds();
      window.setPosition(bounds.x + offsets.deltaX, bounds.y + offsets.deltaY);
      return window.getNormalBounds();
    },
    { deltaX, deltaY }
  );
}

async function captureDarkVariant(window, name) {
  const originalTheme = await window.evaluate(() => {
    const theme = document.documentElement.dataset.theme;
    document.documentElement.dataset.theme = "dark";
    return theme;
  });
  await window.waitForTimeout(150);
  await window.screenshot({
    fullPage: true,
    path: path.join(artifactsDir, `${name}-dark.png`)
  });
  await window.evaluate((theme) => {
    document.documentElement.dataset.theme = theme;
  }, originalTheme);
}

// tracked.txt was marked as "before/branch/after" and then gained the line "again".
async function expectSinceReviewView(app, window) {
  const sinceReviewNotice =
    "Changes since your last review. Switch to Full diff to comment.";
  await expectSelectedFile(window, "schema.generated.ts");
  await window
    .getByRole("button", { name: /tracked\.txt modified.*changed after review/ })
    .click();
  const group = window.getByRole("group", { name: "Changes shown" });
  await group.waitFor({ timeout: 10_000 });
  await window.getByText(sinceReviewNotice).waitFor({ timeout: 10_000 });
  await expectRenderedDiffText(window, "again");
  await window.screenshot({
    fullPage: true,
    path: path.join(artifactsDir, "desktop-since-review.png")
  });
  await captureDarkVariant(window, "desktop-since-review");
  await captureNarrowVariant(app, window, "desktop-since-review");
  await expectSinceReviewFits(app, window, group);

  await window.getByRole("button", { name: "Full diff" }).click();
  await window.getByText(sinceReviewNotice).waitFor({ state: "hidden", timeout: 10_000 });
  await group.waitFor({ timeout: 10_000 });
  await expectRenderedDiffText(window, "again");
  await window.screenshot({
    fullPage: true,
    path: path.join(artifactsDir, "desktop-since-review-full-diff.png")
  });
  await captureDarkVariant(window, "desktop-since-review-full-diff");
  await window.getByRole("button", { name: "Comment on file" }).click();
  const fileComment = window.getByRole("textbox", { name: "File comment" });
  await fileComment.waitFor({ timeout: 10_000 });
  await fileComment.fill("since-review draft");

  await window.getByRole("button", { name: "Since review" }).click();
  await window.getByText(sinceReviewNotice).waitFor({ timeout: 10_000 });
  const draftShown = await window.evaluate(() =>
    [...document.querySelectorAll("textarea")].some((element) =>
      element.value.includes("since-review draft")
    )
  );
  if (draftShown || (await window.getByText("since-review draft").count()) > 0) {
    throw new Error("The since-review view shows the file comment draft");
  }
  if (!(await window.getByRole("button", { name: "Comment on file" }).isDisabled())) {
    throw new Error("Comment on file stays enabled in the since-review view");
  }

  await window.getByRole("button", { name: "Full diff" }).click();
  await fileComment.waitFor({ timeout: 10_000 });
  if ((await fileComment.inputValue()) !== "since-review draft") {
    throw new Error("The file comment draft did not come back in the full diff");
  }
  await window
    .getByRole("group", { name: "File comments" })
    .getByRole("button", { name: "Cancel" })
    .click();

  await window.getByRole("button", { name: "Since review" }).click();
  await window.getByText(sinceReviewNotice).waitFor({ timeout: 10_000 });
  await window.getByRole("button", { name: "Mark reviewed" }).click();
  await expectFileReviewState(window, "tracked.txt", "reviewed");

  await window.getByRole("button", { name: /tracked\.txt modified/ }).click();
  await window.getByRole("button", { name: "Unmark reviewed" }).click();
  await window
    .getByRole("button", { name: /tracked\.txt modified.*changed after review/ })
    .waitFor({ timeout: 10_000 });
  await group.waitFor({ state: "hidden", timeout: 10_000 });

  await window.getByRole("button", { name: /schema\.generated\.ts/ }).click();
  await expectSelectedFile(window, "schema.generated.ts");
}

// At the narrow window with either file pane width, the toolbar and the row under it
// must not overflow, and the file name, status pill and review button stay visible.
// A 450 px file pane leaves no room for the whole pill: it is cut, never drawn over the
// actions.
async function expectSinceReviewFits(app, window, group) {
  const bounds = await app.evaluate(({ BrowserWindow }) => {
    const mainWindow = BrowserWindow.getAllWindows()[0];

    if (!mainWindow) {
      throw new Error("Expected a main window to resize");
    }

    const original = mainWindow.getBounds();
    mainWindow.setSize(900, original.height);
    return original;
  });
  const measurements = {};

  for (const paneWidth of [450, 340, 220]) {
    await resizeFilePane(window, paneWidth);
    await window.waitForTimeout(250);
    measurements[paneWidth] = await group.evaluate((element) => {
      const row = element.parentElement;
      const toolbar = row?.previousElementSibling;
      const size = (box) => ({ client: box?.clientWidth, scroll: box?.scrollWidth });
      const shown = (selector) => {
        const target = toolbar?.querySelector(selector);
        if (!target) return 0;
        let { left, right } = target.getBoundingClientRect();
        const full = right - left;
        for (let box = target.parentElement; box; box = box.parentElement) {
          const clip = box.getBoundingClientRect();
          if (getComputedStyle(box).overflowX !== "visible" || box === toolbar) {
            left = Math.max(left, clip.left);
            right = Math.min(right, clip.right);
          }
        }
        const cut = target.scrollWidth - target.clientWidth;
        return full === 0 ? 0 : (right - left) / (full + Math.max(0, cut));
      };
      const title = toolbar?.querySelector('[class*="diffTitleBlock"]');
      return {
        titleSpills:
          !title ||
          (title.scrollWidth > title.clientWidth &&
            getComputedStyle(title).overflowX === "visible"),
        fileName: shown('[class*="diffFileName"]'),
        pill: shown('[class*="diffChangedPill"]'),
        reviewButton: shown('[aria-label="Mark reviewed"]'),
        row: size(row),
        toolbar: size(toolbar)
      };
    });
    if (paneWidth === 340) {
      await window.screenshot({
        fullPage: true,
        path: path.join(artifactsDir, "desktop-since-review-wide-file-pane.png")
      });
    }
  }

  await app.evaluate(({ BrowserWindow }, original) => {
    BrowserWindow.getAllWindows()[0]?.setBounds(original);
  }, bounds);
  await window.waitForTimeout(250);
  const summary = JSON.stringify(measurements);
  console.log(`since-review fit at 900 px: ${summary}`);

  for (const [paneWidth, measured] of Object.entries(measurements)) {
    const { fileName, pill, reviewButton, row, titleSpills, toolbar } = measured;
    if (
      titleSpills ||
      row.scroll > row.client ||
      toolbar.scroll > toolbar.client ||
      // The toolbar shortens a file name with an ellipsis before it cuts anything else.
      (paneWidth !== "450" && (fileName < 0.5 || pill < 0.99)) ||
      reviewButton < 0.99
    ) {
      throw new Error(`Since-review header does not fit at 900 px: ${summary}`);
    }
  }
}

async function captureNarrowVariant(app, window, name) {
  const bounds = await app.evaluate(({ BrowserWindow }) => {
    const mainWindow = BrowserWindow.getAllWindows()[0];

    if (!mainWindow) {
      throw new Error("Expected a main window to resize");
    }

    const original = mainWindow.getBounds();
    mainWindow.setSize(900, original.height);
    return original;
  });
  await window.waitForTimeout(250);
  await window.screenshot({
    fullPage: true,
    path: path.join(artifactsDir, `${name}-narrow.png`)
  });
  await app.evaluate(({ BrowserWindow }, original) => {
    BrowserWindow.getAllWindows()[0]?.setBounds(original);
  }, bounds);
  await window.waitForTimeout(250);
}

async function resizeMainWindow(app, widthDelta, heightDelta) {
  return app.evaluate(
    ({ BrowserWindow }, deltas) => {
      const window = BrowserWindow.getAllWindows()[0];

      if (!window) {
        throw new Error("Expected a main window to resize");
      }

      const bounds = window.getBounds();
      window.setSize(
        bounds.width + deltas.widthDelta,
        bounds.height + deltas.heightDelta
      );
      return window.getNormalBounds();
    },
    { heightDelta, widthDelta }
  );
}

async function closeMainWindowThroughCloseEvent(app) {
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];

    if (!window) {
      throw new Error("Expected a main window to close");
    }

    window.close();
  });
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const windowCount = await app.evaluate(
      ({ BrowserWindow }) => BrowserWindow.getAllWindows().length
    );
    if (windowCount === 0) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("Expected the close event to close the main window");
}

async function expectWindowBoundsSaved(userDataPath, expectedBounds) {
  const statePath = path.join(userDataPath, "window-state.json");
  const deadline = Date.now() + 5_000;

  while (Date.now() < deadline) {
    try {
      const state = JSON.parse(await readFile(statePath, "utf8"));

      if (JSON.stringify(state.bounds) === JSON.stringify(expectedBounds)) {
        return;
      }
    } catch {
      // The move or resize event may still be in flight.
    }

    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  throw new Error(
    `Expected window bounds to be saved before closing: ${JSON.stringify(expectedBounds)}`
  );
}

async function expectMainWindowNormalBounds(app, expectedBounds) {
  const actualBounds = await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];

    if (!window) {
      throw new Error("Expected a restored main window");
    }

    return window.getNormalBounds();
  });

  if (JSON.stringify(actualBounds) !== JSON.stringify(expectedBounds)) {
    throw new Error(
      `Expected restored window bounds ${JSON.stringify(expectedBounds)}, got ${JSON.stringify(actualBounds)}`
    );
  }
}

async function expectSettingsDetailScrollable(window) {
  const dialog = window.getByRole("dialog");
  const detailScrollRegion = dialog
    .getByRole("region", { name: "Phone companion" })
    .locator('[tabindex="0"]');
  const before = await detailScrollRegion.evaluate((element) => ({
    clientHeight: element.clientHeight,
    overflowY: getComputedStyle(element).overflowY,
    scrollHeight: element.scrollHeight,
    scrollTop: element.scrollTop
  }));

  if (before.overflowY !== "auto" && before.overflowY !== "scroll") {
    throw new Error(
      `Expected settings detail to own vertical scrolling, got ${JSON.stringify(before)}`
    );
  }

  if (before.scrollHeight > before.clientHeight) {
    await window.getByRole("heading", { name: "Phone companion" }).hover();
    await window.mouse.wheel(0, 500);
    await window.waitForTimeout(100);

    const after = await detailScrollRegion.evaluate((element) => element.scrollTop);
    if (after <= before.scrollTop) {
      throw new Error(
        `Expected overflowing settings to scroll, got ${JSON.stringify({ after, before })}`
      );
    }
  }

  // Synthetic wheel events bypass macOS drag-region hit testing, so also assert
  // the overlay cancels drag regions underneath it (e.g. the no-file empty
  // state). Without no-drag, real trackpad/wheel input never reaches the panel.
  const appRegion = await dialog.evaluate(
    (element) =>
      getComputedStyle(element.parentElement).getPropertyValue("-webkit-app-region") ||
      getComputedStyle(element.parentElement).webkitAppRegion
  );
  if (appRegion !== "no-drag") {
    throw new Error(
      `Expected settings overlay to be -webkit-app-region: no-drag, got "${appRegion}"`
    );
  }
}

async function expectHoverBackgroundChange(locator, label) {
  const before = await locator.evaluate(
    (element) => getComputedStyle(element).backgroundColor
  );
  await locator.hover();
  const after = await locator.evaluate(
    (element) => getComputedStyle(element).backgroundColor
  );

  if (before === after) {
    throw new Error(`Expected ${label} hover background to change from ${before}`);
  }
}

async function expectNoDragRegion(locator, label) {
  const appRegion = await locator.evaluate(
    (element) =>
      getComputedStyle(element).getPropertyValue("-webkit-app-region") ||
      getComputedStyle(element).webkitAppRegion
  );

  if (appRegion !== "no-drag") {
    throw new Error(
      `Expected ${label} to be -webkit-app-region: no-drag, got "${appRegion}"`
    );
  }
}

async function expectNoOuterFocusOutline(locator, label) {
  // The shared focus ring is drawn inset (negative offset) inside the tab bar, which
  // keeps it from spilling past the button the way an outer outline would.
  const { outlineOffset, outlineStyle } = await locator.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      outlineOffset: parseFloat(style.outlineOffset),
      outlineStyle: style.outlineStyle
    };
  });

  if (outlineStyle !== "none" && !(outlineOffset < 0)) {
    throw new Error(
      `Expected ${label} to avoid an outer focus outline, got "${outlineStyle}"`
    );
  }
}

async function expectEditorChoice(window, expectedValue) {
  await window
    .getByRole("button", { name: `Editor: ${expectedValue}` })
    .waitFor({ timeout: 10_000 });
}

async function expectWorktreeLabelFlow(window, artifactsDir) {
  const longLabel =
    "Café 🚀 修正 — release candidate with a deliberately long display name";
  await window.getByRole("button", { name: "Worktrees for visual-repo" }).click();
  const picker = window.getByRole("dialog", { name: "Worktrees for visual-repo" });
  await picker.waitFor({ timeout: 10_000 });
  const siblingRow = picker.getByRole("option", { name: /visual-repo-sibling/ });
  await siblingRow.click({ button: "right" });
  await window.getByRole("menuitem", { name: "Set display name…" }).click();
  const dialog = window.getByRole("dialog", { name: "Worktree display name" });
  await dialog.waitFor({ timeout: 10_000 });
  await dialog.getByRole("textbox", { name: "Display name" }).fill("bad\u0007label");
  await dialog.getByRole("button", { name: "Save" }).click();
  await dialog
    .getByRole("alert")
    .filter({ hasText: "control characters" })
    .waitFor({ timeout: 10_000 });
  await window.screenshot({
    fullPage: true,
    path: path.join(artifactsDir, "desktop-worktree-label-error.png")
  });
  await dialog.getByRole("textbox", { name: "Display name" }).fill(longLabel);
  await dialog.getByRole("button", { name: "Save" }).click();
  await dialog.waitFor({ state: "detached", timeout: 10_000 });
  await picker
    .getByRole("option", { name: new RegExp(escapeRegExp(longLabel)) })
    .waitFor({ timeout: 10_000 });
  await picker.getByText(/main · /).waitFor({ timeout: 10_000 });
  await window.screenshot({
    fullPage: true,
    path: path.join(artifactsDir, "desktop-worktree-label-picker.png")
  });
  await window.getByRole("button", { name: "Close worktrees" }).click();

  await window
    .locator('[data-project-tab-name="visual-repo"]')
    .click({ button: "right" });
  await window.getByRole("menuitem", { name: "Set display name…" }).click();
  await dialog.waitFor({ timeout: 10_000 });
  await dialog.getByRole("textbox", { name: "Display name" }).fill("Main checkout ✨");
  await dialog.getByRole("button", { name: "Save" }).click();
  await dialog.waitFor({ state: "detached", timeout: 10_000 });
  const tabName = window.locator(
    '[data-project-tab-name="visual-repo"] [data-tab-worktree-name="true"]'
  );
  await tabName.filter({ hasText: "Main checkout ✨" }).waitFor({ timeout: 10_000 });
  await window
    .locator('[data-project-tab-name="visual-repo"][data-active="true"]')
    .waitFor({ timeout: 10_000 });
  await window
    .getByRole("button", { name: /tracked\.txt modified/ })
    .waitFor({ timeout: 10_000 });
  await window.screenshot({
    fullPage: true,
    path: path.join(artifactsDir, "desktop-worktree-label-tab.png")
  });

  await window
    .locator('[data-project-tab-name="visual-repo"]')
    .click({ button: "right" });
  await window.getByRole("menuitem", { name: "Reset display name" }).click();
  await tabName.waitFor({ state: "detached", timeout: 10_000 });
  await window
    .locator('[data-project-tab-name="visual-repo"][data-active="true"]')
    .waitFor({ timeout: 10_000 });
  return longLabel;
}

async function expectPersistedWorktreeLabel(window, label) {
  await window.getByRole("button", { name: "Worktrees for visual-repo" }).click();
  const picker = window.getByRole("dialog", { name: "Worktrees for visual-repo" });
  await picker
    .getByRole("option", { name: new RegExp(escapeRegExp(label)) })
    .waitFor({ timeout: 10_000 });
  await window.getByRole("button", { name: "Close worktrees" }).click();
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
