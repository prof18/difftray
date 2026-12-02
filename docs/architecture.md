# Architecture

## Goals

- Keep core review behavior independent from Electron.
- Make Git and filesystem behavior testable.
- Keep UI state separate from persisted review state.
- Share review behavior across the desktop, bundled CLI, and mobile companion.

## Workspace Layout

The repository is a pnpm workspace; package scripts are the only build
orchestration.

```text
apps/
  desktop/                  Electron main process, React renderer, preload IPC,
                            bundled agent CLI (src/cli)
packages/
  core/                     review targets, diff hashing, review invalidation,
                            generated-file detection, agent report formatting
  git/                      Git CLI adapter, diff and snapshot loading, worktrees
  storage/                  SQLite schema, migrations and stores
  companion-protocol/       shared wire types and validation for the phone app
  companion-diff-surface/   single-file WebView diff renderer for the phone app
  rendered-view/            Markdown and sealed-HTML rendering for Markdown and
                            HTML files, shared by the desktop and the phone
integrations/
  agents/                   the agent skill the app bundles and installs
```

Keep business logic in the packages so it can be tested without launching Electron.

## Process Boundaries

The bundled CLI uses the local agent protocol; mobile clients use the separate
encrypted companion protocol. Both reach the same main-process review services
and SQLite storage. The portable skill resolver selects a known app bundle and
executes its fixed CLI entry point. A cold CLI connection starts only that bundle
with its canonical profile; quiet reads do not create a renderer window.

```mermaid
flowchart LR
  Skill[Agent skill] --> Resolver[App bundle resolver]
  Resolver --> CLI[Bundled CLI]
  CLI -->|Authenticated local socket| Main[Electron main]
  Main --> Context[Persisted review contexts]
  Context --> Git[Git identity and file manifest]
  Context --> Storage[Shared SQLite review storage]
  Desktop[Desktop renderer] -->|Typed preload IPC| Main
  Mobile[Mobile client] -->|Encrypted companion protocol| Companion[Desktop companion]
  Companion --> Main
  Main --> Storage
```

Contexts pin canonical worktrees, Git targets, file identities, and expiry.
Feedback submission validates that snapshot before an atomic write of single-line,
inclusive-range, file, or overall findings. Line and range anchors support either
diff side. Receipt replay precedes freshness checks so an acknowledged batch can
be retried after source changes or context expiry without duplicating feedback.
Overall notes use an independent version for compare-and-swap. Human edits retain
agent creator attribution while recording the last editor separately.

Messages on the local socket use strict, bounded envelopes that carry a protocol
version. The `doctor` command adds local CLI diagnostics to the authenticated
`hello` identity, and it adds no fields to the wire schema. A companion client
receives attribution only after it opts in with a capability; responses to older
clients omit the provenance and version fields at every level. See
[agent integration](agent-integration.md) and
[Decision 0041](decisions/0041-local-agent-integration.md).

Electron main process:

- filesystem access
- Git command execution
- project file watching
- SQLite access
- external editor launch
- installed editor preset discovery and app icon lookup

Renderer process:

- project sidebar
- file list
- diff viewer
- keyboard navigation
- settings UI

The renderer should not concentrate review workflow behavior in a single React
component. Pure view-model helpers, command palette ranking, workspace loading
status formatting, and review-comment annotation logic live in small tested
renderer modules. React components and hooks compose those modules, so behavior
can change outside the top-level app component.

IPC boundary:

- typed request/response contracts
- installed editor preset responses are read-only app metadata, while saved editor
  preferences remain structured launch configs
- no raw shell command execution from renderer
- no direct database access from renderer
- context isolation enabled
- Node integration disabled in the renderer
- narrow typed preload API

## Core Concepts

### Project

A project is a local Git repo or worktree that the user opened.

### Review Target

A review target is the comparison that review state belongs to.

Examples:

- working tree compared to `HEAD`
- current branch compared to `origin/main`
- future: commit range `A..B`

Review state is scoped to a review target.

### File Diff

A file diff is the normalized representation of a single changed file in a review
target. It includes:

- current path
- previous path for renames
- status
- patch text or structured diff
- optional old/new text snapshots for expandable unchanged context
- binary flag
- generated flag
- diff hash

### Review Mark

A review mark is a persisted record that a file's diff hash was reviewed for a
review target.

## Git Strategy

Use the Git CLI initially instead of a JS Git implementation.

Reasons:

- Git already handles worktrees, renames, deletions, and untracked state.
- CLI behavior matches developer expectations.
- It avoids reimplementing Git semantics.

Core commands will likely include:

- `git status --porcelain=v2`
- `git diff --patch --find-renames`
- `git diff --patch --find-renames HEAD`
- `git diff --name-status --find-renames`
- `git show <ref>:<path>` for committed text snapshots used by expandable context
- `git ls-files --others --exclude-standard`
- `git rev-parse`
- `git merge-base`
- `git worktree list --porcelain`

Use NUL-delimited Git output where possible for paths.

Branch review compares `git merge-base <base-ref> HEAD` to `HEAD`.

Working tree review compares the effective working tree to `HEAD` and includes staged, unstaged, mixed, deleted, renamed, and untracked files. Untracked files require synthesized added-file diffs or file snapshots.

## Watching Strategy

Use Chokidar from the Electron main process to monitor opened projects. The renderer
subscribes to typed project-change notifications through preload, but it does not
watch files or read Git metadata directly.

The watcher only signals that a project may have changed; Git remains the source
of truth. Raw filesystem events debounce into project-change notifications. The renderer then asks the existing
main-process project loader for current Git state, review state, and progress. The
app should not recompute large diffs on every filesystem event.

Watch each opened project, including inactive projects, so project tabs and
summaries can become stale-aware without requiring focus changes. Keep manual and
focus-driven refresh as fallbacks when filesystem events are missed or the watcher
reports an error.

Per project, watch:

- the worktree root
- resolved Git metadata paths such as `HEAD`, `index`, `refs`, `packed-refs`, and
  merge/rebase/cherry-pick marker files
- linked-worktree Git directories resolved from Git instead of assuming `.git` is a
  directory

Use conservative Chokidar options:

```ts
{
  ignoreInitial: true,
  persistent: true,
  followSymlinks: false,
  atomic: true,
  awaitWriteFinish: false,
  ignorePermissionErrors: true,
  usePolling: false
}
```

The watcher should ignore high-noise paths:

- `node_modules`
- build outputs such as `build`, `dist`, and `out`
- common cache directories such as `.cache`, `.turbo`, `.next`, and `.gradle`
- recursive symlink traversal

The ignore list must not affect Git's source of truth for changed files. It only
reduces watcher noise. Polling should remain off by default and only become an
explicit setting if native filesystem events prove unreliable for a user.

## Diff Rendering

The desktop renderer uses `@pierre/diffs` for text diff parsing, split/unified
layout, syntax highlighting, expandable unchanged regions, and diff
virtualization.

Difftray still owns the review model around the renderer. `packages/git`
provides Git-derived patch text and bounded old/new text snapshots. Review
hashes and invalidation use those Git-derived payloads and never the Diffs
render output.

Keep the existing performance boundary. Summaries load without full patch text,
and selected file content loads lazily. Parsing waits until after paint, and
highlighting uses a bounded worker pool. Inactive repository tabs must not mount
hidden diff viewers.

See [Decision 0024](decisions/0024-diffs-rendering-engine.md).

`packages/rendered-view` draws the rendered view of Markdown and HTML files. The
desktop renderer loads it lazily for its rendered pane, and the phone diff surface
bundles it. A diff renders as text. A Markdown file can render as React elements
built from its mdast syntax tree: no HTML from the file is injected, raw HTML in the
file shows as text, images are not loaded and links do not navigate; added blocks
carry the addition colour, and when the old text is available, removed blocks show
inline from the old side with the deletion colour. An HTML file can render as a static page in a frame with an empty
`sandbox` attribute, whose document starts with the policy
`default-src 'none'; style-src 'unsafe-inline'; img-src data:`. Scripts do not run,
remote or relative resources do not load, and the frame makes no HTTP request. Links
cannot navigate because the host policy has `frame-src 'none'`; CSS also makes most
links unclickable. The phone bundle carries its own policy that allows only the
SHA-256 hash of its inline script and has `frame-src 'none'`, and the desktop policy
has `frame-src 'none'`.
See [Decision 0051](decisions/0051-rendered-file-views.md).

## Styling Architecture

Use CSS Modules for component-local styles and CSS custom properties for app-wide tokens.

Use Radix UI primitives for accessible overlays and controls when native elements are not enough.

Use lucide-react icons for action buttons and status indicators where an icon improves scan speed.

Avoid adopting a broad component kit in v0, because its generic dashboard styling would replace the review workspace's own visual design.

## Failure Modes

The UI should handle:

- project path missing
- project no longer a Git repo
- Git command failure
- base branch missing
- branch changed while reviewing
- file changed while open
- huge diff fallback
- binary file diff
- stale displayed diff hash when marking reviewed
- path quoting, spaces, and unicode
- symlinks
- submodules
- mode-only changes

## Mark-Reviewed Flow

Marking a file reviewed is a main-process verified operation:

1. The renderer sends the project id, review target id, file path, and displayed
   diff hash.
2. The main process recomputes or reloads the current file diff hash.
3. If the hashes match, storage writes the review mark.
4. If the hashes differ, storage does not change and the renderer refreshes.

## Performance Notes

Large monorepos are not v0's primary target, but obvious traps should be avoided:

- debounce watcher events
- compute per-file diff hashes lazily where possible
- virtualize large file lists
- rely on diff viewer virtualization
- avoid loading all huge diffs at once
- use per-file large-diff fallback above 2 MB of patch text or text snapshot
  payload, with bounded Git output buffers for aggregate metadata
