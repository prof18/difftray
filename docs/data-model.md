# Data Model

SQLite is the local source of truth for app settings, projects, review targets, and review marks.

The SQL on this page describes an initial model and is not the final schema syntax.

## Tables

### projects

```sql
projects (
  id text primary key,
  name text not null,
  path text not null unique,
  default_base_ref text,
  created_at text not null,
  updated_at text not null,
  last_opened_at text,
  common_git_dir text,
  common_git_dir_since text,
  repository_root_commit text
)
```

`default_base_ref` is the repository-local diff target selected from the review UI.
When it is null, Difftray reviews working-tree Git changes. When it is set,
Difftray reviews the current `HEAD` branch against the merge base with that base ref.

Closing a project removes it from the explicit open-tab order; it does not delete
this row or its settings, marks, and comments. Forgetting a repository is the
separate destructive operation.

`common_git_dir` is the real path of the worktree's common Git directory, shared by
every worktree of one repository; learn reports group projects by it.
`repository_root_commit` is the repository's smallest root commit SHA. When a path
later holds another common Git directory, or its stored root commit no longer
exists, the path holds a new repository: `common_git_dir_since` records when that
was detected, and comments created and note bodies saved before it no longer count
for learn reports. Projects stored before these columns existed are backfilled with
their current common Git directory and no `common_git_dir_since`
([ADR 0049](decisions/0049-learn-from-review-feedback.md)).

### repository_roots and repository_catalog

```sql
repository_roots (
  id text primary key,
  path text not null unique,
  enabled integer not null,
  last_scan_started_at text,
  last_scan_completed_at text,
  last_scan_error text
)

repository_catalog (
  id text primary key,
  root_id text not null,
  path text not null unique,
  name text not null,
  last_seen_at text not null,
  available integer not null
)

repository_catalog_roots (
  repository_id text not null,
  root_id text not null,
  last_seen_at text not null,
  available integer not null,
  primary key(repository_id, root_id)
)
```

Catalog IDs are deterministic opaque hashes of normalized paths. Root membership
is many-to-many so overlapping approved roots do not duplicate repositories or
make a shared repository disappear when one root is removed. A rescan atomically
updates membership availability while retaining missing entries as unavailable.
The main process still canonicalizes and revalidates the exact Git root immediately
before every open.

### review_targets

```sql
review_targets (
  id text primary key,
  project_id text not null,
  mode text not null,
  base_ref_name text,
  base_ref_sha text,
  head_ref_name text,
  head_ref_sha text,
  merge_base_sha text,
  head_kind text not null,
  anchor_branch text,
  anchor_tip_sha text,
  rewritten_to_sha text,
  created_at text not null,
  last_used_at text not null,
  unique(project_id, mode, base_ref_name, base_ref_sha, head_ref_name, head_ref_sha, merge_base_sha, head_kind)
)
```

`mode` examples:

- `working_tree`
- `branch`
- future: `commit_range`

`head_kind` examples:

- `working_tree`
- `ref`
- future: `commit`

For working tree review:

- `mode` is `working_tree`
- `head_kind` is `working_tree`
- `head_ref_name` should be the current branch name when available
- `head_ref_sha` should be `HEAD`, or Git's empty tree object
  `4b825dc642cb6eb9a060e54bf8d69288fbee4904` when the repository has no commits
- `base_ref_name`, `base_ref_sha`, and `merge_base_sha` are null

For branch review:

- `mode` is `branch`
- `base_ref_name` is the configured local base ref
- `base_ref_sha` is the resolved base commit
- `head_ref_name` is the current branch name when available
- `head_ref_sha` is the resolved `HEAD`
- `merge_base_sha` is `git merge-base base_ref HEAD`

For single commit review (`mode` is `commit`), the row also stores the commit and its
parent, and three columns let the review follow amends and restacks
([ADR 0050](decisions/0050-commit-reviews-follow-rewrites.md)):

- `anchor_branch` is the local branch the commit review belongs to, chosen on the
  first load with no anchor and never changed afterwards. It is null when no local
  branch contains the commit.
- `anchor_tip_sha` is the branch tip the last time a load saw the commit on that
  branch. Loads move it forward by compare-and-set only.
- `rewritten_to_sha` is the commit this review handed its feedback to after a
  rewrite. The `review_targets_rewritten_to_idx` index covers
  `(project_id, rewritten_to_sha)`.

### review_marks

```sql
review_marks (
  id text primary key,
  project_id text not null,
  review_target_id text not null,
  path text not null,
  previous_path text,
  reviewed_diff_hash text not null,
  lineage_id text,
  content_fingerprint text,
  reviewed_at text not null,
  updated_at text not null,
  unique(review_target_id, path, reviewed_diff_hash)
)
```

`lineage_id` and `content_fingerprint` hold the review lineage and the file's content
fingerprint at the time of the mark, so the mark can carry over to a later target on
the same branch (see [Review Lineage And Content Fingerprint](#review-lineage-and-content-fingerprint)).
Rows written before [ADR 0048](decisions/0048-review-marks-survive-rebases.md) hold
null in both columns. The `review_marks_lineage_path_idx` index covers
`(lineage_id, path)`.

This allows a file to become reviewed again if its diff returns to a previously reviewed hash.

### review_baselines

```sql
review_baselines (
  review_target_id text not null references review_targets(id) on delete cascade,
  path text not null,
  project_id text not null references projects(id) on delete cascade,
  lineage_id text,
  content_fingerprint text,
  reviewed_diff_hash text not null,
  old_blob_id text,
  reviewed_at text not null,
  new_text text not null,
  primary key (review_target_id, path)
)
```

A row holds the reviewed new-side text of one file for one review target, so the
desktop and the phone can show what changed since the review
([ADR 0052](decisions/0052-since-last-review-view.md)). It is written when a file is marked
reviewed, for working-tree, branch and commit targets, and only for text files up
to 2 MiB. `old_blob_id` is the Git object id of the old side at mark time, or null
when the file had none. `reviewed_diff_hash`, `lineage_id` and
`content_fingerprint` hold the values of the mark it was saved with. `new_text`
is the last column, so reads of the other columns never walk its overflow pages.
The `review_baselines_lineage_path_idx` index covers `(lineage_id, path)` and
`review_baselines_project_idx` covers `(project_id, reviewed_at)`.

- A newer mark of the same target and path replaces the row, and a mark without a
  readable text deletes it.
- Saving a text deletes the texts of other targets with the same lineage and path,
  so one lineage and path has at most one row.
- Unmarking deletes the row.
- When [ADR 0050](decisions/0050-commit-reviews-follow-rewrites.md) moves a mark to
  a rewritten commit, the row moves with it. The move log never holds the text.
- A workspace load deletes the texts whose file left the diff and that were saved
  before the load started, when they belong to the current target or to any target
  of its lineage. It also deletes texts older than 30 days that belong to neither.
- Forgetting the project deletes its rows.

SQLite can keep the bytes of a deleted row in free pages of the main database
until it reuses them. The sanitized dev-profile copy deletes the rows with
`secure_delete` on and then runs `VACUUM`, so the copy holds neither the rows nor
text deleted earlier on the source.

### review_comments

```sql
review_comments (
  id text primary key,
  project_id text not null,
  review_target_id text not null,
  path text not null,
  previous_path text,
  diff_hash text not null,
  side text not null,
  line_start integer not null,
  line_end integer not null,
  body text not null,
  excerpt_json text,
  outdated_at text,
  created_at text not null,
  updated_at text not null
)
```

`side` is either `additions` for the new/right side or `deletions` for the
old/left side.

Inline review comments are separate from `review_marks`. A file can be reviewed
with comments still present, and comment export does not change reviewed state.

For branch and working-tree reviews, comments are active only while
`review_target_id`, `path`, and `diff_hash` match the current file diff. When a diff
changes, old comments are kept for auditability but are hidden from the active
review UI and omitted from the ready-made agent prompt.

For commit reviews, a comment whose `diff_hash` is not the file's current hash is
re-anchored on load: it moves to the lines its stored excerpt matches, with the new
hash. A comment that does not match takes the current hash, keeps its lines and
gets `outdated_at`. An outdated comment stays active: the desktop shows it in an
outdated group, the agent prompt lists it with a warning, and the phone does not
receive it. Comments of a rewritten commit move to its rewrite (see
[review_feedback_moves](#review_feedback_moves)).

### review_file_comments

```sql
review_file_comments (
  id text primary key,
  project_id text not null,
  review_target_id text not null,
  path text not null,
  previous_path text,
  diff_hash text not null,
  body text not null,
  excerpt_json text,
  outdated_at text,
  created_at text not null,
  updated_at text not null
)
```

Whole-file comments follow the same active rule as `review_comments`. For branch and
working-tree reviews, a file comment is active only while its `review_target_id` is
the current target and its `diff_hash` matches the current file diff. For commit
reviews, a file comment carried to a rewritten commit takes the new hash; it gets
`outdated_at` unless the file's content is unchanged or its stored patch excerpt
equals the current patch with hunk headers ignored. Stale file comments are kept,
not deleted. Within a file, the agent prompt lists file comments before line
comments.

### review_notes

```sql
review_notes (
  scope_id text primary key,
  project_id text not null,
  body text not null,
  dismissed_at text,
  excerpt_json text,
  body_saved_at text,
  created_at text not null,
  updated_at text not null
)
```

A review note is one multi-line message for the whole change, with at most one
note per scope. `scope_id` is `note-scope-v1:<sha256>` from
`createReviewNoteScopeId`, which deliberately ignores commit SHAs so the note
survives new commits:

- Uncommitted changes: project + head branch name (head SHA only on a detached
  HEAD).
- Branch comparison: project + base ref name + head branch name (same detached
  fallback).
- Single commit: project + commit SHA. When the commit is rewritten, the note moves
  to the scope of the paired rewrite if that scope has no note yet.

A note is active when it exists and `dismissed_at` is null. Only an active note
is included in the agent prompt, under "Overall review notes" before the
per-file comments. A dismissed note still appears in workspace views so it can be
restored. Saving a body clears `dismissed_at` and sets `body_saved_at`, which
dismissing or restoring leaves alone. Notes are removed when their project is
forgotten.

### Feedback excerpts

`excerpt_json` on `review_comments`, `review_file_comments` and `review_notes` keeps
the code context the feedback was written against. It is versioned JSON
(`version: 1`) written when the feedback is saved from the desktop, the phone or an
agent:

- `lines` for a line comment: the commented lines on its side plus 3 lines either
  side.
- `patch` for a file comment: the file's unified patch.
- `files` for a review note: the changed paths with addition and deletion counts,
  up to 100 paths, with the number left out.

Line and patch excerpts keep at most 40 lines of at most 400 characters each and
record whether they were cut. Capture is best effort: when the diff cannot be read
as text, or its hash changed during the save, the column stays null and the save
still succeeds. Rows written before excerpts existed are null; learn reports try to
recover their text from Git.

### review_feedback_moves

```sql
review_feedback_moves (
  id text primary key,
  project_id text not null references projects(id) on delete cascade,
  kind text not null check (kind in ('mark', 'comment', 'file_comment', 'note')),
  item_id text not null,
  from_json text not null,
  to_json text not null,
  moved_at text not null
)
```

Every move of a mark, comment, file comment or note between commit reviews, and
every re-anchor of a comment, writes one row. `from_json` and `to_json` hold the
columns that changed, before and after. A mark merged into an existing mark of the
destination is deleted; its row keeps the whole deleted mark in `from_json`, so a
wrong pairing can be restored by hand. The `review_feedback_moves_item_idx` index
covers `(project_id, item_id)`.

Moves run in one transaction per source review and bump the project feedback
revision once. The update triggers on the comment and note tables also bump it when
a row's target, diff hash, lines, `outdated_at` or note scope changes. They do not
name `excerpt_json`, which a move rewrites when a comment's lines shift; the move
functions bump the revision themselves.

### repository_learn_cursors

```sql
repository_learn_cursors (
  common_git_dir text primary key,
  cursor_at text not null,
  updated_at text not null
)
```

One "last learned" point per repository, keyed by `projects.common_git_dir`.
`difftray learn mark` moves `cursor_at` forward and never back; learn reports list
feedback updated after it as new. The row is deleted when a path keeps its common
Git directory but its stored root commit no longer exists (a new repository in the
same place), and when the last project with that common Git directory is forgotten.

### project_settings

```sql
project_settings (
  project_id text primary key,
  show_generated_files integer not null default 0,
  editor_launch_config_json text,
  file_list_width integer not null default 340,
  file_list_collapsed integer not null default 0,
  default_diff_mode text not null default 'split',
  hide_whitespace_only_changes integer not null default 0,
  auto_collapse_hunks_over integer not null default 120,
  notify_on_drift integer not null default 1,
  review_reset_trigger text not null default 'diff_content',
  updated_at text not null
)
```

Only repository-local workspace layout is actively stored per repository: file-list
width and collapsed state. The older review/editor columns remain in the table for
compatibility with existing databases, but new review behavior is app-level.

### app_settings

```sql
app_settings (
  key text primary key,
  value text not null,
  updated_at text not null
)
```

App settings store user-level preferences that should follow the user across
repositories:

- `theme_mode`
- `editor_launch_config_json`
- `default_diff_mode`
- `show_generated_files`
- `hide_whitespace_only_changes`
- `render_matching_files`: open Markdown and HTML files rendered, `1` or `0`,
  default `0`
- `auto_collapse_hunks_over`
- `notify_on_drift`
- `review_reset_trigger`
- `wrap_diff_lines`
- `show_since_review`
- `project_tab_order_json`

`companion_future_message_times` is not a preference. It holds, as JSON by device id, the
latest time of an accepted companion message that was later than its arrival. See
[Repeated Messages](companion-protocol.md#repeated-messages).

`project_tab_order_json` stores the ordered open-project IDs as JSON. The
`project_tabs_explicit_v1` key marks that the tab order has been initialized;
before that marker exists, existing projects are treated as initially open and
the order is seeded from recency. Closing a project removes it from this
explicit order without deleting the project or its settings, marks, and
comments. Open-tab order is an app setting, not a `project_tab_order` table.
Forgetting a repository remains the separate destructive operation.

Installed editor presets are not stored as separate rows. Selecting a preset writes
the existing `editor_launch_config_json` command/args shape. The Electron main
process only launches stored configs that still match a built-in preset; stale,
malformed, or free-form configs are ignored.

If an existing database has no app-level review settings yet, Difftray seeds the
runtime defaults from the most recently updated legacy `project_settings` row. Once
app settings are saved, app-level values are the source of truth.

## Diff Hashing

The diff hash identifies the exact reviewable content for a file under a review target.

The hash is a versioned SHA-256 fingerprint with prefix:

```text
difftray-file-diff-v1
```

Inputs include:

- fingerprint version
- review target identity
- normalized file status
- old path, when applicable
- new path
- old mode, when available
- new mode, when available
- content kind: `text`, `binary`, `symlink`, `submodule`, or `mode_only`
- canonical textual diff payload, for text
- binary/content fingerprint payload, for binary
- symlink target payload, for symlink changes
- submodule commit payload, for submodule changes

Use a stable cryptographic hash such as SHA-256.

Text payloads normalize line endings to LF before hashing.

Text diffs may also carry old and new file snapshot text so the UI can expand
unchanged context omitted from the compact patch. Snapshot text is display-only
context and is intentionally excluded from the diff hash.

Binary files must include real content identity. Working-tree binary content is fingerprinted with SHA-256 of file bytes plus byte size. Committed binary content should use Git object id plus byte size when available.

## Review Lineage And Content Fingerprint

A review lineage groups the review targets of one branch across rebases and
commits. Its id is a versioned SHA-256 with prefix `difftray-review-lineage-v1`:

- branch targets: project id, target kind, base ref name and head ref name
- working-tree targets: project id, target kind and head branch name
- commit targets and targets without a head branch name have no lineage

The content fingerprint identifies a file's change without the review target. It
is the diff-summary hash with prefix `difftray-file-content-v1`, so it changes
whenever the file's old or new blob or worktree identity changes. A file the base
branch also edited therefore gets a new fingerprint. A mode-only change holds no
content identity, so its fingerprint stays the same when upstream edits the file's
content.

When a target has a lineage, a mark stores both values, and the workspace load
passes every earlier mark of that lineage to `resolveReviewStates`. The same load
deletes the lineage marks of earlier targets whose file is no longer in the diff, so
a later edit to a committed or reverted file starts unreviewed. Unmarking
deletes the exact mark and every lineage mark with the same path and current
fingerprint. Mark and unmark for one project run one after another in the main
process. See [ADR 0048](decisions/0048-review-marks-survive-rebases.md).

Commit targets have no lineage. A commit review follows an amend, fixup or restack
by pairing the rewritten commit on its anchor branch instead, and moves its marks,
comments, file comments and note to the rewrite. A moved mark keeps its reviewed
state when its file's content fingerprint or per-file patch identity is unchanged.
The patch identity is the SHA-256 of the file's `git diff-tree -p -M` patch without
`index` lines and with hunk headers reduced to `@@`, prefixed with
`difftray-file-patch-v1`; carriage returns stay part of it. Re-anchoring and
outdated comments apply to commit reviews only. See
[ADR 0050](decisions/0050-commit-reviews-follow-rewrites.md).

## Rename Behavior

For v0, review identity is path-sensitive. The model stores `previous_path` so the UI can explain the rename.

A pure rename does not automatically inherit review from the old path. The rename itself must be reviewed once, then remains reviewed while the exact rename diff fingerprint remains current.

Future work may add a stronger file identity abstraction if rename edge cases become painful.

## Generated Files

Generated-file detection is derived state, not a persisted review mark.

Sources can include:

- filename conventions
- generated file headers
- common generated directories
- project-level ignore patterns in future versions

Hidden generated files do not count toward progress. Generated-file visibility is an
app-level review preference.

## Important Invariant

A file is reviewed if and only if a `review_marks` row for the current review target has the file's current diff hash, or a row with the same lineage id and path has the file's current content fingerprint.

When the user marks a file reviewed, the main process must verify that the currently computed diff hash still equals the hash displayed by the renderer before writing the review mark.
