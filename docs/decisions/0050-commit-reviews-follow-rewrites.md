# Decision 0050: Commit Reviews Follow Amends And Restacks

## Status

Accepted

## Context

In a stacked-PR workflow ([prof18/difftray#73](https://github.com/prof18/difftray/issues/73))
the user reviews single commits, the fixes are amended or fixed up into those
commits, and the stack is restacked. Every rewrite gives the commit a new SHA.
Difftray keys a commit review target, the diff hashes of its comments and the commit
note scope by that SHA, so marks, line comments, file comments and the review note
all disappeared after each round, and the selected commit pointed at a commit that
was no longer on its branch. [ADR 0048](0048-review-marks-survive-rebases.md)
carries marks for branch and working-tree reviews through a review lineage, but
commit targets have no lineage.

## Decision

- **Anchor branch.** The first load of a commit review with no anchor stores its
  anchor branch (`review_targets.anchor_branch`): a local branch that points at the
  commit, otherwise the containing branch with the fewest commits above it. On a tie
  the checked-out branch wins, then the first name in sort order. The anchor never
  changes afterwards. A commit no local branch contains gets no anchor and never
  pairs. `anchor_tip_sha` stores the branch tip the last time a load saw the commit
  on it; loads move it forward only by compare-and-set, so an older load never
  overwrites a fresher tip.
- **Orphaned.** A commit review is orphaned when its anchor branch still exists and
  `git merge-base --is-ancestor <commit> <anchor tip>` exits 1. A missing commit
  (exit 128) or a missing branch ends the carry. Ancestry answers between two fixed SHAs
  are kept for the process; in a shallow clone an orphaned answer is not kept,
  because deepening can correct it.
- **Pairing.** Each load of a commit review checks the project's other anchored,
  unlinked commit reviews used in the last `CANDIDATE_MAX_AGE_DAYS` (30) days. An
  orphaned candidate pairs by
  `git range-diff -s --no-color --no-abbrev <newTip>..<oldTip> <rightBase>..<newTip>`
  over its stored anchor tip and the anchor branch's current tip. A `=` or `!` line
  pairs the reviewed commit with its rewrite. When the reviewed commit was the old
  tip and is the only commit range-diff leaves unmatched, no merge left the branch,
  the new tip is unmatched on the right, and the new tip has the same subject, the
  new tip is the pairing: a heavy amend of a branch tip still carries.
- **Bounded ranges.** Pairing runs only while 1 to `RANGE_DIFF_MAX_COMMITS` (30)
  commits left the branch (`rev-list --count <newTip>..<oldTip>`). The right side
  takes at most the left count plus `RANGE_DIFF_SLACK` (10) first-parent commits from
  the new tip and stops at the first merge. A rebase onto a main that moved by
  hundreds of commits would otherwise put all of main's new commits on the right
  side; the slack still fits a commit that was split.
- **Plain commits only.** Merge commits and root commits never pair: range-diff
  leaves merges out, and a root has no base.
- **Moves along the pairing.** When a candidate pairs with the loaded commit, its
  marks, line comments and file comments on paths of the loaded commit move to the
  loaded review in one transaction, and the source review stores the destination
  SHA in `rewritten_to_sha`. Every move is logged in `review_feedback_moves`; a mark
  merged into an existing one is deleted with its whole row logged, so a wrong
  pairing can be undone by hand. Feedback on paths the new commit does not touch
  stays on the old review. The transaction bumps the project feedback revision once.
- **Marks.** A mark keeps its reviewed state when its hash matched the old commit's
  file and the file's content fingerprint is unchanged, or its per-file patch
  identity is unchanged: the SHA-256 of `git diff-tree -p -M` for that file without
  `index` lines and with hunk headers reduced to `@@`, prefixed with
  `difftray-file-patch-v1`. Carriage returns stay in the identity, so a change of
  line endings alone is a change. A mark that does not keep its state still moves,
  so the file shows the changed-after-review marker.
- **Notes.** The note moves only into an empty scope of the loaded commit. When
  several sources hold a note, the most recently saved body moves first; the others
  stay on their old scopes.
- **Late feedback.** Feedback written on a review after it was linked is carried on
  the next load of the commit it links to, one level only: a load picks up the
  reviews whose `rewritten_to_sha` is the loaded commit, not reviews two or more
  rewrites back. A link is written only on a fresh pairing, and only while the
  source still holds the anchor tip the load paired from. A fresh pairing also
  clears the destination's own old link (left from a reset back to it), so a later
  amend can pair it again; carrying late feedback from an already linked source
  keeps every link.
- **Line comments re-anchor.** A carried line comment whose file content is
  unchanged takes the new hash at its lines. Any other comment of a commit review
  whose hash is not the file's current hash re-anchors by strict excerpt match: every
  stored excerpt line, commented and context, must match the current text of its side
  as one block, and the moved range must stay selectable; the smallest shift wins,
  the earlier position on a tie. The stored excerpt's line numbers move with it.
- **File comments.** A carried file comment matches when its file content is
  unchanged, or when its full stored patch excerpt equals the current patch with hunk
  headers ignored. Without a full excerpt, an unchanged patch identity decides.
- **Outdated comments.** A comment or file comment that does not match takes the file's
  current hash and keeps its lines, with `outdated_at` set. It stays visible in the
  desktop's collapsed "Outdated (n)" group with its stored excerpt until it is deleted,
  the file list and the diff header count it in a muted badge apart from the comments on
  the current diff, and it stays in the agent prompt after the line "Code changed since
  this comment; verify it still applies.". Agent reads flag it `outdated: true` and
  learn reports count it as `diff_changed`. The phone does not receive it. A later
  rewrite tries to re-anchor it again. Re-anchoring and outdated comments apply to
  commit reviews only; branch and working-tree comments keep the rule of ADR 0048.
- **The selection follows.** When a project's selection is a full commit SHA whose
  review was linked or now pairs with a newer commit on its anchor branch, the
  desktop switches the selection to the rewrite, walking at most 10 links or
  pairings, and shows "Now showing \<new short SHA\>, rewritten from \<old short
  SHA\>". The switch is a compare-and-set on `projects.default_commit_ref`, so a
  selection made while the follow reads Git wins. Workspace loads for the window and
  the phone, and agent reads of the selected target, run the follow; the renderer
  and the phone are notified. A selection by `HEAD`, a branch name or a short SHA,
  and a commit still on its branch, never follow. A selected review last used more
  than `CANDIDATE_MAX_AGE_DAYS` ago does not follow either, because the carry would
  skip it; the load that shows it refreshes it, and the next load follows and carries.
- **Agents.** Explicit agent read selectors (`--commit`, `--branch`) read exactly
  what they name and never follow. `review.open` opens and acknowledges exactly the
  target it was given, and no follow runs while an agent open is queued or waiting
  for its acknowledgement.
- **Desktop-only fields.** The follow notice (`followedCommit`) and the outdated view
  fields live in `apps/desktop/src/shared/desktop-review-views.ts`. The companion
  server strips them, so `packages/companion-protocol` and the wire format are
  unchanged.
- **Pairing, not judging.** range-diff is used only to pair commits. A pure restack
  can print `!` because hunk-header context changed, so content is judged per file by
  the content fingerprint and the patch identity.
- **Git only.** No Git hooks, no Change-Id trailers, no keep-alive refs and no
  Graphite metadata. Pairing reads plain Git history.

## Consequences

Positive:

- Marks, comments and the note of a reviewed commit survive an amend, a fixup and a
  restack, and the selected commit follows the rewrite.
- A comment whose code changed stays visible and reaches the agent with a warning
  instead of disappearing.

Negative:

- A heavy amend plus a reword on a one-commit branch does not carry: range-diff
  finds no pair and the tip fallback needs the same subject.
- A squash into several commits does not carry, and a split pairs only one half.
- A renamed branch ends the carry, because the anchor never changes.
- A commit that Git garbage-collected, after about 30 days unreachable, cannot pair.
- An explicit agent read of an old orphaned commit (`--commit <sha>`) shows it
  without its moved feedback; selecting it in the app follows to its rewrite.
- A merge commit or a rewritten root commit never carries.
- A rewritten commit selected on purpose, by a typed full SHA or an agent open,
  follows to its rewrite once the open is acknowledged.
- A binary file whose content fingerprint changed never keeps its mark, because a
  patch without a hunk has no patch identity.
- Feedback written to a review two or more rewrites back stays on that review.
- A comment written before excerpts existed never re-anchors and becomes outdated on
  its first change.
- An amend followed by more than `RANGE_DIFF_SLACK` new commits on the same branch
  before the next load does not pair, because the right side of range-diff stops at
  the left count plus `RANGE_DIFF_SLACK`.
- The first load after a rewrite on a fresh launch reads the old commit's file
  summaries once, about 3 s more for 200 files; within one app run it costs about
  0.3 s. The first load after an anchor tip moves with many old reviews that never
  pair costs about 0.5 s more. Both were measured and accepted. Most of the cold
  cost is one `git show` and SHA-256 identity read per file; reading them with one
  `git cat-file --batch` is a possible follow-up, not part of this decision.
