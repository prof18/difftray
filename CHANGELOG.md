# Changelog

## 0.0.22 - 2027-01-02

### Improved

- Connections from your phone can use a newer encryption that makes new keys for every
  connection. Phones that are already paired keep working, without pairing again.

## 0.0.21 - 2026-12-09

### Added

- Read Markdown and HTML files rendered: a toolbar toggle and View › Toggle Rendered
  View switch the selected file between the diff and the rendered page, with changed
  Markdown blocks marked. Settings can open these files rendered by default. On the
  phone you can also comment on a Markdown block from the rendered view.
- See what changed since your last review: a file that changed after you reviewed
  it can show only the new changes, on the desktop and on the phone. Difftray keeps
  a copy of the reviewed text in its own database for this.
- Filter the file list by review state: two toggles in the Filter files field show
  only unreviewed or only reviewed files, on the desktop and on the phone.

### Improved

- Keep commit reviews after an amend, a fixup or a restack: reviewed files, comments
  and the review note move to the rewritten commit, and the selected commit follows
  it.
- Comments whose code changed stay visible in an Outdated group with their own count
  in the file list, and the agent gets them with a note to check that they still
  apply.

### Fixed

- The agent CLI reaches an app that has been running for days instead of failing with
  a startup timeout.
- `review files` lists text files as text instead of binary.
- Files with accented or other non-ASCII names show their changed line counts.

## 0.0.20 - 2026-11-26

### Added

- Learn from past review feedback: the new `/difftray-learn` agent command turns
  a repository's past comments and review notes into proposed agent rules and
  docs, and writes only the edits you approve.

### Improved

- Keep review progress after a rebase or a commit: files the rebase did not touch
  stay reviewed, and files it changed show the changed-after-review marker.
- New line and file comments save the code they point at, so agents still see it
  after the file changes.
- When fixing review feedback, the agent now checks each request against the code.
  It declines changes that would introduce a bug, and its recap lists anything it
  declined.

## 0.0.19 - 2026-11-10

### Improved

- Make line and file comments easier to read: their text is now the same size as
  the code, and the agent that wrote a comment is shown more clearly.
- Close the tab of a worktree whose folder was deleted, at startup, when the
  window regains focus and while loading. A paired phone returns to its projects
  list for that worktree.

## 0.0.18 - 2026-11-06

### Added

- Ignore leading and trailing whitespace when drawing a diff, from Settings ›
  Review or View › Toggle Ignore Whitespace. Re-indented lines show as context;
  the review itself stays based on the full diff.
- Filter the file list by path (Cmd+F or View › Filter Files), and open Go to
  File (Cmd+P) from the View menu.

### Fixed

- Keep range comments visible when ignoring whitespace hides some of their lines.

## 0.0.17 - 2026-10-26

### Improved

- Make agent setup a single step: the Agents settings section is now Install the
  skill, a successful install checks the agent connection straight away, and the
  optional terminal command-line tool sits in a collapsed Terminal (optional)
  section.

## 0.0.16 - 2026-10-25

### Added

- Let local coding agents read a review and write feedback through the bundled
  `difftray` CLI and agent skills, installed and repaired from a new Agents
  settings page.
- Show which agent wrote or last edited a comment on desktop and on paired phones.
- Give worktrees display names, editable in the app, through the CLI and from
  paired phones.
- Show the scanned folder's results in the repository picker after Scan a folder.

### Improved

- Draw buttons, fields, menus, segmented controls, cards and icons from one shared
  style, with one focus ring and WCAG AA contrast for secondary text.
- Group settings into panels with real switches.
- Use the file-state vocabulary shared with the phone in the file list and command
  palette, and show review progress in the file list header.
- Stack toasts, keep the end of long file names visible, and honour Reduce Motion
  everywhere.
- Size inline comments with the diff font setting.

### Fixed

- Stop stretching small images in the image diff and drop misleading binary stats.
- Run the command palette row that is highlighted on screen.

## 0.0.15 - 2026-10-12

### Added

- Add file comments and one dismissible review note per change on desktop; paired
  phones with a matching version see and edit them too.
- Name the reviewed change and feedback scopes in the copied agent report.

### Improved

- Close the repository drop overlay reliably after detached or cancelled drags.
- Keep focus and comment saves reliable when a reload overtakes an edit.
- Reuse committed blob fingerprints across diff summary reloads.

## 0.0.14 - 2026-09-28

### Added

- Draft multiline comments anchored to a range of diff lines on desktop.
- Show code previews for comment drafts with the shared diff surface.
- Show the selected commit subject in the desktop target list and its full title
  in a tooltip.

### Improved

- Recover companion connections more reliably after server restarts, network
  changes, and discovery failures.
- Improve diff text contrast and file change counts.
- Rename the development build channel to Alpha; companion server names now
  include (Alpha) or (Dev) outside the store release.

## 0.0.13 - 2026-09-07

### Added

- Open and search repositories from a durable Quick Open catalog, with approved
  search folders, background discovery, drag-and-drop batch preview, and explicit
  close-versus-forget behavior.
- Discover and open linked Git worktrees from desktop or a paired mobile device.
- Paired mobile devices can search and open approved catalog entries individually
  without sending arbitrary filesystem paths.

### Improved

- Preserve project and workspace response compatibility for already-shipped mobile
  clients while allowing newer clients to opt into structured worktree identity.

## 0.0.12 - 2026-08-27

### Improved

- Companion project lists now stay responsive when one repository is slow to
  load, with review progress filled in as it becomes available.
- Already-released mobile clients reliably refresh companion project summaries
  after reconnecting.

## 0.0.11 - 2026-08-21

### Improved

- **Difftray Companion is now available on iOS.** Get it from the App Store or
  Google Play directly from Difftray’s Companion settings or the website.

## 0.0.10 - 2026-08-07

### Added

- **Difftray Companion, the mobile companion app.** Pair your phone with
  Difftray and take the review with you: browse changed files, read diffs, mark
  them reviewed, leave line-level comments, and copy a ready-made prompt back to
  your agent. Available on Google Play; iOS is coming soon.
- Turn it on in `Settings → Companion`, then use **Pair new device** to show a
  QR code. Pairing confirms a key fingerprint on both screens, and each paired
  phone can be revoked individually. Companion stays off until you enable it.
- Phones connect over your local network out of the box, or from anywhere with
  both devices signed into Tailscale. Nothing leaves your machine.

### Improved

- Revoking a device now disconnects the phone immediately instead of on its next
  request.
- Companion discovery survives transient Bonjour network errors.
- Difftray Dev keeps its own storage, so debug builds no longer share companion
  devices and credentials with the production app.
- Fixed scrolling in the settings panel and the review overlay.

## 0.0.9 - 2026-07-21

### Improved

- Improved app reliability and compatibility.

## 0.0.8 - 2026-07-16

### Improved

- Improved compatibility with Difftray mobile.

## 0.0.7 - 2026-07-11

### Improved

- Improved review-workflow reliability and internal foundations.

## 0.0.6 - 2026-06-27

### Added

- Check for app updates from the native menu bar in production builds.

## 0.0.5 - 2026-06-27

### Added

- Reorder open project tabs by dragging; tabs rearrange live as you drag.
- Remember project tab order across app restarts.

## 0.0.4 - 2026-06-08

### Added

- Check for app updates once per day while Difftray remains open.
- Added a manual update check action to the review toolbar.

### Fixed

- Kept downloaded updates ready to install even if a later automatic check runs.
- Show update-check errors instead of reporting the app as up to date when the
  updater cannot be loaded.

## 0.0.3 - 2026-06-08

### Fixed

- Improved file-list sizing in narrow panes so diff targets remain readable and
  aligned during local review.

## 0.0.2 - 2026-06-07

### Added

- Review a single commit, branch changes, or current working-tree changes from
  the same review flow.
- Pick what you want to review from a clearer selector with Git changes, branch,
  and recent commit choices.
- Open the selected file in the system default editor or a detected editor
  preset.

### Improved

- Reviewing large diffs feels faster and smoother, especially while selecting
  files, marking files reviewed, and saving comments.
- Copying review comments now shows when the report is being prepared, avoiding
  duplicate copy actions.
- Release downloads are smaller.
- The README now explains installation, key workflows, and release downloads
  more clearly.

### Fixed

- New empty Git repositories now load more reliably.
- Error banners can be dismissed.
- The app is stricter about trusted windows, navigation, and renderer messages.
