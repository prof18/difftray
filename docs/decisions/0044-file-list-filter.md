# Decision 0044: Filter Field In The Desktop File List

## Status

Accepted

## Context

In a large diff, the only way to find a file in the list was to scroll. `Cmd+P`
already opened a files-only command palette, but no menu item or control showed
it, and it opens a single file: it cannot show, for example, every changed file in
one folder together with its review state.

## Decision

- The file list has a filter field above its rows. `Cmd+F` (View → Filter Files)
  focuses it, expanding a collapsed file list first.
- A file matches when its path contains every space-separated term, ignoring
  case. Rows keep their order and their file-state markers.
- `Enter` opens the first match. `Escape` clears the text, and with no text it
  leaves the field; the field's clear button also clears only the text. With no
  matches, the list says so, and its "Clear filter" resets both the text and the
  review state filter.
- Two toggles at the end of the field, drawn with the rows' review-state glyphs,
  narrow the rows to unreviewed or to reviewed files; pressing the active one
  again shows every file. The active toggle also shows its word (Unreviewed or
  Reviewed), because the glyphs alone did not say what they filter. They sit inside the field rather than in a row of their
  own so the file list keeps its height. A file changed after review counts as
  unreviewed. The review state combines with the text, steers navigation and the
  advance after a mark like the text does, shows in the match count, and resets
  with the text when the project or review target changes.
- While a filter is on, `j`/`k` and the arrow keys step through the matching rows
  only, and marking a file reviewed advances to the next unreviewed match. With no
  unreviewed match left, the reviewed file stays selected.
  While the file list is collapsed, the rail shows every file, so navigation and
  the advance cover every file too; the filter applies again on expand.
- The header count, progress bar and "needs attention" count keep describing the
  whole diff, so a filter never makes review look further along than it is. The
  collapsed rail also keeps every file.
- A filter applies to one project and review target. Switching either drops it,
  and switching back does not restore it; refreshes and new commits on the same
  target keep it.
- `Cmd+F` closes any open picker or palette before focusing the field, so focus
  never lands behind a modal dialog.
- The existing `Cmd+P` palette stays and is listed as View → Go to File….

## Consequences

- Both ways to find a file are reachable from the menu bar, so they can be
  discovered without knowing the shortcuts.
- The filter is renderer-only state: it is not persisted and does not reach the
  companion server or the phone.
