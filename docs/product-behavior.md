# Product behavior

This page describes what Difftray does for the person reviewing: which changes it
shows, how review state works, what feedback it keeps and how it hands that feedback
to an agent. Storage and hashing details live in [`data-model.md`](data-model.md),
process boundaries and Git access in [`architecture.md`](architecture.md), the
phone protocol in [`companion-protocol.md`](companion-protocol.md), and the agent
CLI in [`agent-integration.md`](agent-integration.md). Visual direction is in
[`professional-ui-redesign.md`](professional-ui-redesign.md).

Difftray is a local macOS app for file-level review of Git changes. All state is
local SQLite app data; nothing is written into the reviewed repository. That data
includes a copy of the new-side text of each text file you mark reviewed, kept so
Difftray can show what changed since the review.

## Projects

A project is one local Git repository or worktree. Open projects share one window
as tabs; each tab shows the project name, its path as a tooltip, the current review
target and review progress. Difftray remembers recent projects, watches every open
project for changes, and keeps each project's own base ref and last review target.

Difftray closes the tab of a project whose folder is gone or has no `.git` entry, such
as a deleted worktree. It checks at startup and whenever a window gets focus. If the
gone tab is selected, the window shows "Worktree removed" and then the next tab. A
phone viewing that project returns to its projects list with a notice
([Decision 0046](decisions/0046-close-vanished-project-tabs.md)).

With no project open, the window offers Open Repository, Scan a folder… (adds an
approved search folder) and recent projects, and notes that a folder can be
dropped onto the window.

Scan a folder…, from the empty window, the menu, the command palette or the
repository picker, approves the chosen folder, scans it, and opens the repository
picker limited to that folder: it says it is scanning, then lists the repositories
found there or says none were found. Show all returns to every repository.

## Review targets

Each project reviews one target at a time (`ReviewTarget` in
`packages/core/src/index.ts`):

| Target       | Compares                                                                                                                   |
| ------------ | -------------------------------------------------------------------------------------------------------------------------- |
| Working tree | The working tree against `HEAD`, including staged and unstaged changes, deletions, renames Git reports and untracked files |
| Branch       | `HEAD` against the merge base of `HEAD` and the configured local base ref                                                  |
| Commit       | One commit against its parent                                                                                              |

A new project starts on the working tree target. Choosing another target is stored
per project, and an agent `open` can apply a target too. Difftray never fetches;
base refs are local refs. Switching target selects a different review target, so
files can show a different reviewed state.

A commit review belongs to the local branch that held the commit when it was first
loaded. When that branch is rewritten by an amend, a fixup or a restack, Difftray
pairs the reviewed commit with its rewrite and moves the review's marks, comments,
file comments and note to the new commit. When the selected commit was rewritten,
the selection follows it and the desktop shows "Now showing \<new short SHA\>,
rewritten from \<old short SHA\>"; a paired phone reloads on the new commit. A
selection by `HEAD`, a branch name or a short SHA never follows, and neither does a
commit still on its branch. No follow runs while an agent open is waiting for its
acknowledgement, and explicit agent reads never follow. Merge and root commits,
squashes, renamed branches and rewrites that drop more than 30 commits from the
branch do not carry ([ADR 0050](decisions/0050-commit-reviews-follow-rewrites.md)).

## Files

The file list shows modified, added, untracked, deleted and renamed files, with
status, reviewed state and a changed-after-review marker. Each row reads left to
right as change type, name, line counts and review state, using the file-state
vocabulary shared with the phone ([0043](decisions/0043-file-state-vocabulary.md)):

- Change type is a letter tile: `A` added, `M` modified or mode change, `R`
  renamed, `D` deleted.
- Review state is the trailing glyph: a hollow ring when unreviewed, a green check
  when reviewed, an amber alert when the file changed after review.
- A file that changed after review also gets an amber left rule. The header
  progress line counts these as "needs attention".
- Line counts read `+a -d`. Files with no line changes, such as images, show
  neutral blocks instead of `+0 -0`.
- Root-level files show no directory line. Long names truncate in the middle so
  the end of the name stays visible.

Generated files are hidden by default when detection is confident
(`detectGeneratedFile` in `packages/core/src/index.ts`): a generated marker in the
first 20 KB, a high-confidence suffix such as `.pb.go` or `.generated.ts`, or a
path segment such as `__generated__` or `generated`. Lockfiles are never treated as
generated. Hidden generated files do not count toward progress; once shown, they
do.

Progress counts the reviewed visible files out of all visible reviewable files.

The filter field above the rows narrows the list to paths containing every
space-separated term, ignoring case ([0044](decisions/0044-file-list-filter.md)).
`Cmd+F` focuses it, `Enter` opens the first match, and `Escape` clears the text,
then leaves the field. While a filter is on, file navigation keys and the advance after
marking a file reviewed stay within the matching rows; the header count and
progress still cover the whole diff. A filter is dropped when the project or review
target changes. While the file list is collapsed, navigation covers every file, as
the rail does.

Two toggles at the end of the field, drawn with the review-state glyphs, show only
unreviewed or only reviewed files; the active one also shows its word, and pressing
it again shows every file.
A file changed after review counts as unreviewed. The review state combines with
the text, steers navigation and the advance after a mark the same way, and resets
with it. With no matching rows, "Clear filter" resets both.

With the file list hidden, a narrow rail keeps one mark per file showing its
review state; each mark opens its file, names it for assistive technology, and the
open file is ringed.

## Diff viewer

Diffs render side by side or unified (a setting), with syntax highlighting. The
diff header leads with the same change-type tile as the file list. When the diff
pane is narrower than 640 px, the review button shows only its check and `R`
shortcut so the toolbar stays inside the window.
Deleted, added, untracked, renamed, binary, symlink, submodule-pointer and
mode-only changes each have their own presentation. Static PNG, JPEG and WebP
changes show bounded, lazy image previews; other binaries show a summary.

"Ignore leading/trailing whitespace" (Settings → Review, View → Toggle Ignore
Whitespace) draws diffs with lines compared after trimming leading and trailing
whitespace. It only changes what is shown: review state and agent reads use the
canonical diff. A whitespace-only file shows "Only whitespace changed"; a file without
full snapshots, or with comments on whitespace-only lines, shows its canonical diff
with a note. See [Decision 0045](decisions/0045-ignore-whitespace-display.md).

Markdown (`.md`, `.markdown`) and HTML (`.html`, `.htm`) files also have a rendered
view once their diff and the text of the shown side have loaded; the raw diff stays
the default. The toolbar button switches the selected file: an eye whose tooltip says
the view is static, with no scripts or linked files, and in the rendered view a code
icon labelled "Show diff". "Open Markdown and HTML files rendered" (Settings → Review)
opens every such file rendered. A per-file choice wins over the setting until the
window closes. The pane is read-only and draws the new side, or the old side of a
deleted file. Markdown renders without raw HTML (shown as text), images (shown as
`[image: alt]`) or navigating links; in a changed file, a bar in the addition colour
marks the blocks that hold added lines. Removed text shows only in the diff, and new
and deleted files have no marks. HTML renders as a static page in a sealed frame where
scripts, linked files and forms do nothing; it has no change marks. The side-focus
control is hidden while a file is rendered, and line comments stay in the diff.
Switching views keeps unsaved comment text. Files over the 2 MB snapshot limit, or
whose text was not loaded, have no rendered view. See [Decision
0051](decisions/0051-rendered-file-views.md).

A file changed after review whose reviewed text is saved shows the switch "Full
diff | Since review" in a row under the diff toolbar, in both views and with its full
names at every width. "Since review" draws only the difference
between the reviewed text and the current text. The view opens on "Since review"
and remembers the last choice. It accepts no new comments, and marking the file
reviewed from it works as in the full diff. When the comparison base also changed,
a note says that upstream changes can be mixed in. Binary, oversized, symlink,
submodule, mode-only and deleted files have no switch. A file whose text is the
same as when it was reviewed (only the comparison base changed) has no switch
either, and a since-review diff that cannot be computed within one second falls
back to the full diff. While "Since review" is shown, file comments, outdated
comments and an open file-comment draft are hidden; they come back in "Full diff".
A Markdown or HTML file shown in its rendered view has no switch until the diff is
shown again.
See [ADR 0052](decisions/0052-since-last-review-view.md).

A file whose patch or old/new text exceeds 2 MB (`maxPatchBytesPerFile` in
`packages/git/src/git-command.ts`, `maxTextSnapshotBytes` in
`packages/git/src/git-diff-content.ts`) shows a summary instead of the full diff.
It stays in the list and can still be marked reviewed.

## Review state

Review is per file. Marking a file reviewed stores its diff hash under the current
review target, and the file counts as reviewed while that hash matches or while an
earlier review on the same branch matches its content fingerprint. A changed diff
makes the file unreviewed. After a rebase or a commit on the same branch, a file
stays reviewed when neither its base version nor its branch version changed. A file
the rebase changed, including a file that the base branch also edited, shows the
changed-after-review marker ([ADR 0048](decisions/0048-review-marks-survive-rebases.md)).
A commit review carried to its rewrite keeps a file reviewed while the commit's own
change to it is the same apart from line numbers and blob ids, so a file that only a
lower branch of the stack edited elsewhere stays reviewed after a restack; any other
change to the file shows the changed-after-review marker
([ADR 0050](decisions/0050-commit-reviews-follow-rewrites.md)).
The main process re-checks the
hash before storing a mark and rejects a stale one. Paths are part of the hash, so
a rename does not inherit the old path's reviewed state.

Marking a file reviewed collapses it and advances to the next unreviewed file. A
manual file selection while that advance is pending cancels it.

## Feedback

| Kind         | Scope                                                                                                                             | Lifetime                                                                                           |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Line comment | A line or line range on one diff side                                                                                             | Shown while the file's diff hash matches; on commit reviews, follows its code or shows as outdated |
| File comment | A whole file                                                                                                                      | Shown while the file's diff hash matches; on commit reviews, follows its code or shows as outdated |
| Review note  | One per review context: the head branch for working tree reviews, base and head for branch reviews, the commit for commit reviews | Survives new commits and commit rewrites; can be dismissed, restored or deleted                    |

The exact scope rules are in [`data-model.md`](data-model.md). People write feedback
on the desktop and on paired phones; agents write it through the CLI, and agent
feedback carries attribution.

On a commit review, a comment whose code moved follows it: Difftray finds its stored
lines, with their context, in the current diff and moves the comment there. A comment or
file comment whose code changed becomes outdated. Outdated comments show in a collapsed
"Outdated (n)" group above the file's comments, each with the code it was written
against and a delete button, and they stay until deleted. The file list and the diff
header count them in a muted badge, apart from the comments on the current diff. The
agent report keeps them, with "Code changed since this comment; verify it still
applies." before each one, and the phone does not show them. Branch and working-tree
comments are hidden once their file's diff changes ([ADR
0050](decisions/0050-commit-reviews-follow-rewrites.md)).

Feedback keeps the code context it was written against. Saving a line comment stores
the commented lines with a few lines around them, a file comment stores the file's
patch, and a review note stores the list of changed files, whether it comes from the
desktop, a phone or an agent. Stale feedback is kept with that context, so typing
`/difftray-learn` in an agent can turn the repository's past feedback into proposed
rules and docs even after its review target is gone; the agent writes only the edits
the user approves ([decision 0049](decisions/0049-learn-from-review-feedback.md)).

The agent report puts the active review note first, then each file's comments with
file comments before line comments. "Copy for agent" in the diff toolbar puts it on the clipboard,
and `difftray review export` returns the same text to an agent. The report names the reviewed
change and explains the three scopes (`packages/core/src/review-comments-report-templates.ts`).
It tells the agent to check each request against the code and decline changes that
don't make sense for the implementation (never only on style), to answer questions
without editing, and to
end with a recap of what it addressed, answered, declined or left unresolved
([decision 0047](decisions/0047-agent-report-weighs-feedback.md)).

## External editor

Difftray does not edit code. "Open in editor" uses the system default or a preset
for an installed editor app, discovered from the local application folders
(`apps/desktop/src/main/editor-discovery.ts`). Presets are structured command and
argument lists; the main process expands only supported tokens and never runs an
editor through a shell. Stored configs that match no built-in preset are ignored,
and free-form editor commands are not supported.

## Keyboard shortcuts

| Shortcut                           | Action                                                            |
| ---------------------------------- | ----------------------------------------------------------------- |
| `j` / `k`, `ArrowDown` / `ArrowUp` | Next / previous file                                              |
| `R`                                | Toggle the selected file's reviewed state                         |
| `Cmd+O`                            | Open a repository                                                 |
| `Cmd+K`                            | Command palette                                                   |
| `Cmd+P`                            | File-only command palette                                         |
| `Cmd+F`                            | Filter the file list                                              |
| `Cmd+1`                            | Collapse or expand the file list                                  |
| `Cmd+,`                            | Settings                                                          |
| `Cmd/Ctrl+Enter`                   | Save the focused review comment (plain `Enter` adds a line break) |
| `Cmd+W`                            | Close the current repository tab                                  |
| `Cmd+Shift+W`                      | Close the window                                                  |
| `Escape`                           | Dismiss the drift notification or close the active overlay        |

The command palette groups results as projects, files, then actions, with the best
matches first inside each group. Arrows move through the rows in that drawn order,
`Enter` runs the highlighted row (the first row when the palette opens) and
`Escape` closes it. Its footer names each shortcut (`Cmd+K` all, `Cmd+P` files
only), and action rows use neutral icons, keeping colour for change type and review
state. Single-key shortcuts do not fire while a button or field has focus. Refresh,
project switching and diff-mode switching are available from visible controls and
the palette. The View menu lists Go to File… (`Cmd+P`) and Filter Files (`Cmd+F`).
View → Toggle Rendered View switches the selected Markdown or HTML file between the
diff and the rendered view when the file has one, and does nothing otherwise; it has
no shortcut.
