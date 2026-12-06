# Decision 0052: Show Changes Since The Last Review

## Status

Accepted

## Context

A file that changed after it was reviewed shows the changed-after-review marker, and
the reviewer reads its whole diff again. This costs most when an agent keeps changing
the same files between review rounds. Git cannot supply the reviewed version: a
working-tree edit has no blob, and Git collects unreachable blobs.

## Decision

- The desktop saves the reviewed new-side text in its SQLite database when a file is
  marked reviewed. It never reads the text back from Git, never runs
  `git hash-object -w` and never writes into the user's repository.
- It keeps only the newest reviewed text per review target and path, for text files
  up to 2 MiB (`maxTextSnapshotBytes`). It deletes the text when the file leaves the
  diff, when its mark is removed, and when the project is forgotten.
- Saving is always on, with no setting. The security docs say so, and the sanitized
  dev-profile copy leaves the table out.
- The baseline is the saved text of the current review target; without one, the
  newest saved text of the same review lineage
  ([ADR 0048](0048-review-marks-survive-rebases.md), branch and working-tree
  targets). A commit review has no lineage: its saved text moves with the mark when
  [ADR 0050](0050-commit-reviews-follow-rewrites.md) carries the mark to the
  rewritten commit.
- When the old side also changed since the review and the file text differs from the
  saved text, the view still shows, with the note "The base also changed since your
  review, so upstream changes can be mixed in."
- There is no new file state. Amber files with a saved text get the switch
  "Full diff | Since review": on the desktop in a row under the diff toolbar, next to
  the notice, and in the phone's diff options sheet after "Ignore whitespace". The view
  opens on "Since review"; the last choice is remembered without a Settings entry.
  Binary, oversized, symlink, submodule, mode-only and deleted files get no switch.
- The since-review view accepts no new line or file comments and shows "Changes since
  your last review. Switch to Full diff to comment." Marking reviewed from it sends
  the workspace file's diff hash, never a value derived from the since-review render.
- Commit reviews save a text like the other targets: the new side at the commit, the
  old side at its parent. When ADR 0050 moves a mark to the rewritten commit, the
  saved text of the source target and path moves with it, inside the same
  transaction. When the mark merges into a mark already on the rewrite, the source
  text is deleted. When the destination already holds a text for the path, the text
  with the later `reviewed_at` stays. The move log records the mark as before and
  never copies the text.
- Capture is best effort and bracketed: the desktop reads the text, then computes the
  file's diff hash again, and stores the mark without a text when the hash changed. A
  capture error never fails the mark. A file saved and reverted to the same content
  within the few milliseconds of the bracket passes both checks; this case is
  accepted.
- A mark stored without a text deletes the saved text of that target and path and of
  other targets with the same lineage and path. Saving a text deletes the saved texts
  of other targets with the same lineage and path, so one lineage and path has at
  most one row.
- Each workspace load also deletes the project's saved texts that are older than 30
  days and belong to neither the current target nor the current lineage.
- The sanitized dev-profile copy turns on `PRAGMA secure_delete` before it deletes
  the table's rows, and runs `VACUUM` after the commit and before the copy is
  installed.
- The lazy read returns only the saved text, `reviewedDiffHash` and `baseChanged`.
  The client pairs it with the new text of the full diff it already loads. The
  request names the review target id and the full diff's hash that the client shows;
  the desktop computes the file's current hash again and answers only while the
  target and the hash still match and the file is still eligible. Phones read it
  through `GET /companion/v1/projects/:projectId/files/reviewed-baseline` and receive
  the workspace flag only with the `review-since-v1` capability.
- The rendered view of a Markdown or HTML file
  ([ADR 0051](0051-rendered-file-views.md)) wins over this one. It shows the finished
  document, so the switch is hidden while a file is rendered.
- When the saved text equals the file's current new-side text (only the old side
  changed, for example after a rebase), the file is not offered: no switch, full
  diff.
- The since-review diff is parsed with a time bound of 1000 ms, on the desktop and in
  the phone's diff surface. When the bound is hit, the switch disappears for that file
  and the full diff shows. The full diff keeps its unbounded parse. The surface's
  `read_only_diff_unavailable` error names the failed file by `diffHash`, so an error
  that arrives after the phone moved on does not hide the next file's view. The field
  is optional on `error`, and the bridge version stays 1.
- The desktop switch was first built into the toolbar. Below 780 px it had to shorten
  its names to "Full | Since", which did not explain themselves, and the full names
  pushed the file name out. The row has the width for them and leaves the toolbar as it
  was. It costs one line of height on files that offer the switch, and it stays in
  "Full diff" so the way back is in the same place.

## Consequences

Positive:

- After each agent round the reviewer reads only the new changes.
- Review state and diff hashes are unchanged.

Negative:

- Difftray's database holds copies of reviewed source text.
- A commit rewrite that ADR 0050 does not pair (see its negative consequences) leaves
  the saved text on the old commit, so the rewrite shows no since-review view.
- A file renamed after the review has no saved text under its new path.
- A mark stored while the file changes again has no saved text.
- Each mark reads the file once more and computes its hash a second time.

Benchmark (`pnpm bench:performance`, before and after): mark reviewed P50 13 ms to
10 ms, workspace load P50 4372 ms to 3316 ms, file selection P50 5168 ms to
3815 ms; `pnpm bench:agent-reads`: `inspectWorkingTreeMs` 183 to 214,
`inspectBranchMs` 248 to 285. The machine was under heavy load (load average 30 to 210) for every run. A base rerun next to the final run gave 8 ms, 3234 ms and
3796 ms, and agent reads of 210 and 298. The regressions of mark reviewed (against
that rerun) and of `inspectWorkingTreeMs` and `inspectBranchMs` (against the first
before run) above 10 percent are not accepted yet; the user decides before release.
