# Agent integration

## In-app setup

Open **Settings → Agents** in a packaged macOS app to install or repair the
portable skill, check the bundled CLI, or read this guide. The app bundles the
canonical skill at `Contents/Resources/skills/difftray`, its
[command skills](#command-skills) beside it, and the CLI at
`Contents/Resources/bin/difftray`. Choose **Install** for a known agent or use
the folder chooser for another agent:

| Agent        | Destination                                             |
| ------------ | ------------------------------------------------------- |
| Claude Code  | `~/.claude/skills/difftray`                             |
| Codex        | `~/.agents/skills/difftray`                             |
| Pi           | `~/.pi/agent/skills/difftray`                           |
| Other agents | Choose a native skills folder; the app adds `/difftray` |

Install creates an app-owned symlink from the selected destination to the
bundled skill, plus one sibling link per command skill (`difftray-open` and the
others) in the same skills folder. An agent counts as installed only when every
link is in place. When some command links are missing, for example after an
update that added a command, the agent shows **Repair**, which adds only the
missing links. If any of these names is taken by something else, nothing is
linked for that agent.

The skill folder stays inside the app, so the link receives skill updates
whenever the app is updated at the same path. The host agent may need to restart
or reload its skills to see those updates. **Repair** updates an app-owned link
when the app has moved. If the destination already contains an unrelated folder,
file, or symlink, the app keeps it and does not overwrite it. You can use the
folder chooser again at any time to choose another destination.

The page has four sections: **About**, **Install the skill**, **Status** and
**Terminal (optional)**. The skill is the only thing an agent needs.

**Check** runs that app's bundled `bin/difftray doctor --json` against the current
profile with a 20-second timeout. It reports **Connected** or the CLI's error
message. A successful Install or Repair runs the same check straight away, so the
Status row shows the result without a second click. **Full guide** opens this
guide. **Terminal (optional)** is collapsed by default and holds the command-line
tool installer, which only adds a `difftray` command to the user's own shell.

The app resolves its own location from the installed skill symlink, including
Alpha and custom-named bundles. If the app moves, use **Repair** to update the
link. An explicit `DIFFTRAY_APP_PATH` override still takes precedence for
manual or developer use. Unpackaged development runs show “Agent setup is
available in packaged builds.” An isolated profile override cannot install into
the actual agent directories.

## Agent skill setup

The repository is the source for contributors, with one canonical portable
skill at `integrations/agents/difftray/skills/difftray` and its command skills
beside it. The app bundles only that `skills` folder and the existing CLI. This
installation flow needs no plugin wrappers or marketplace catalogs, and it
supersedes their earlier repository-based installation instructions. This page
does not claim that any host skill installation or live agent session has been
validated.

The skill's sibling `scripts/difftray` resolver uses `DIFFTRAY_APP_PATH` first
when set. Otherwise, an installed skill link identifies its owning app bundle,
including Alpha and custom-named bundles. When used from the repository source
checkout, the resolver keeps the default production lookup of
`/Applications/Difftray.app`, then `~/Applications/Difftray.app`. It validates
the app bundle and executable paths before calling the bundled CLI. It does not
search `PATH` or change the caller's working directory. The direct launcher at
`Difftray.app/Contents/Resources/bin/difftray` determines its own bundle.

The optional **Install command-line tool** action in Settings → Agents adds a
terminal convenience command under `~/.local/bin` when possible. Use **Repair
command-line tool** after moving an app if that symlink points at its old
location. This action is unnecessary for the agent skill, which uses its own
resolver. If `~/.local/bin` is not on `PATH`, use the absolute bundled CLI path
or add that directory to the shell environment yourself.

The [canonical skill](../integrations/agents/difftray/skills/difftray/SKILL.md)
and [command reference](../integrations/agents/difftray/skills/difftray/references/commands.md)
cover opening the current worktree, reading every feedback page, reviewing exact
anchors, and submitting authorized single-line, inclusive-range, file, and overall
findings. Loading a skill alone authorizes no write, code edit, other agent, or chat
message.

### Command skills

Six short skills give each common request its own slash command. Each one
loads the canonical skill from `../difftray/SKILL.md` and narrows the request;
the CLI path, safety rules and recovery live only in the canonical skill. They
set `disable-model-invocation: true`, so Claude Code runs them only when typed,
and their descriptions say the same for agents that ignore that field.

| Command            | Does                                                                     | Writes                                              |
| ------------------ | ------------------------------------------------------------------------ | --------------------------------------------------- |
| `/difftray-open`   | Opens the worktree, keeping its selected diff                            | Nothing                                             |
| `/difftray-read`   | Reads every feedback page and summarizes it                              | Nothing                                             |
| `/difftray-fix`    | Fixes the code for active feedback and reports each item                 | Code only                                           |
| `/difftray-review` | Reviews the diff and submits findings in one batch                       | Feedback only                                       |
| `/difftray-label`  | Sets the given label, picks one when none is given, or resets on `reset` | The worktree label only                             |
| `/difftray-learn`  | Turns past review feedback into proposed agent rules and docs            | Approved rule and doc edits, then the learned point |

Typing `/difftray-review` is the user's request to submit, and typing
`/difftray-fix` is the request to change code; the plain `difftray` skill
still writes nothing unless asked. Typing `/difftray-learn` is only a request to
propose: the agent writes each rule or doc edit after the user approves it.

Difftray's local agent protocol is version 1 and is separate from the companion protocol. The bundled CLI connects to a private local socket, starts its own desktop bundle when necessary, and opens an exact repository worktree. Review reads, exports, and attributed feedback submission use explicit persisted contexts.

A connection exchanges exactly one UTF-8 JSON object followed by LF. Requests carry `version`, transport `id`, a 32-byte hex `token`, `method`, and method-specific `params`. Responses carry the same version and transport ID, then either `ok: true` with a validated result or `ok: false` with `{ code, message, retryable }`. The separate feedback `submission.requestId` identifies an idempotent batch.

Frames are bounded to 1 MiB for requests and 16 MiB for responses. The server rejects unknown properties, malformed UTF-8, unknown methods or enum values, and unbounded fields.

`open` takes `{ repoPath, selector }`. With `working-tree`, `branch` with `base`, or `commit` with `commit`, it selects that desktop target. With `selected`, it keeps the worktree's current target (the working tree for a worktree never opened before). When that review is already on screen, `open` focuses it without reloading. `review.inspect` takes the same parameters and can also specify `selected`; it resolves that selection into a context without changing the GUI.

`review.files`, `review.file`, `review.feedback`, and `review.export` take a `contextId`. File and feedback reads support bounded pagination. A context records the canonical worktree and Git identity, target, file manifest, snapshot hash, and expiry. Later operations must reject stale code or expired contexts instead of silently switching targets.

`feedback.submit` accepts an actor name and run ID, a request ID, and 1–100 items. The four scopes are single line, inclusive range, file, and overall note. Single-line and range items both use wire kind `line` and may address additions or deletions. Line and file items carry the context file path and diff hash; line positions are positive safe integers. An overall item carries the expected note version.

Bodies are nonblank and at most 10,000 Unicode code points. The server fixes attribution to agent; callers cannot claim human authorship. Feedback pagination uses a separate feedback version and reports `stale_feedback` if rows change between pages.

The protocol error codes are `invalid_request`, `unsupported_version`, `unauthorized`, `app_unavailable`, `profile_mismatch`, `repository_missing`, `invalid_target`, `context_missing`, `context_expired`, `stale_review`, `stale_diff`, `stale_feedback`, `note_conflict`, `idempotency_conflict`, `limit_exceeded`, `busy`, `request_timeout`, and `internal_error`. `request_timeout` maps to the CLI I/O exit category; `stale_feedback` maps to the conflict category. No token should appear in CLI output.

The internal context service persists snapshots without opening a repository tab. It pins commit contexts to a SHA, checks working-tree and branch identities before and after Git loads, and checks the context on every read.

The service checks commit and branch contexts by re-resolving their target SHAs. It also fingerprints the inputs that together fix the diff: the working-tree `.gitattributes`, `info/attributes`, the global attributes file (configured or Git's XDG default) and diff configuration. Working-tree contexts reload the saved file manifest and visibility setting.

Reads of repository content (`review file`, prompt `review export`, `feedback submit`) are checked again afterwards. Manifest and feedback pages are checked once, since the manifest is frozen and feedback cursors carry their own version. `pnpm bench:agent-reads` measures these costs. The manifest includes hidden generated files.

Replacing the repository directory invalidates its contexts even when its Git content is identical. Contexts expire after 24 hours. Creating a context purges expired entries, and it rejects a new context beyond 128 live entries instead of evicting one.

Every note change from the desktop or the companion increments a persistent revision in the same SQLite transaction. Deleting a note keeps that revision. The snapshot API returns the current note together with an opaque version token, so a client can tell apart two edits with the same timestamp, or a note that was deleted and created again.

Report excerpts use the target that the report recorded and leave out content from any other target. Agent reads and clipboard reports use the same target-aware formatter.

## Connecting and opening

Run `Difftray.app/Contents/Resources/bin/difftray doctor --json` to connect quietly and inspect the authenticated bundle/profile identity. `open [PATH] --json` selects the canonical containing worktree and returns only after the renderer commits the requested target. Paths default to the caller’s working directory.

Without `--target`, opening keeps the worktree's current selection. Branch and commit modes require `--base` and `--commit` respectively. Unknown arguments and invalid selectors fail before startup. Help and version work offline without standalone Node on PATH.

`doctor` is a CLI command built on the strict wire `hello` operation. Fields such
as `connected`, `bundlePath`, and `cliVersion` are CLI diagnostics assembled
locally; clients must not add them to a wire `hello` response. Neither surface
prints the endpoint token.

The CLI launches only its own bundle executable, with the standard streams detached and the Electron runtime injection variables removed from its environment. Difftray canonicalizes every profile before Electron acquires its single-instance lock or opens storage. A background second-instance launch does not focus the UI, but a normal launch or an explicit open does. Context reads use the same connection path without opening a window.

The socket lives beneath a per-user, profile-hashed directory with mode 0700. Socket and endpoint metadata must be owned by the current user with mode 0600. The app rejects existing unsafe paths instead of repairing them. It publishes the endpoint only after it verifies the socket permissions, independent of the launching shell’s umask. macOS deletes files in `/tmp` that were not used for three days, so the endpoint file of a long-running app can disappear. The CLI then finds no endpoint and launches its bundle in the background, and the running app answers that second-instance launch by publishing the same endpoint again.

Connections are capped at 16, incomplete requests at five seconds, and authenticated dispatch plus response drain at 120 seconds. Disconnects cancel pending opens; queued expired selections never execute.

Startup waits at most 30 seconds. Authentication failures normally stop immediately. A caller with pre-crash metadata can refresh once after a verified generation change within that same deadline, without launching another process because of an authentication error. A profile, flavor, executable or protocol mismatch requires quitting and restarting the intended bundle; the CLI never kills or substitutes an existing app.

`pnpm --filter @difftray/desktop test:cli:e2e` builds an unsigned temporary bundle and exercises isolated profiles. `--app` can reuse an explicit fixture bundle. The smoke-only `DIFFTRAY_AGENT_SMOKE_DEBUG_PORT` environment variable enables loopback browser inspection only when an explicit `DIFFTRAY_USER_DATA_DIR` is supplied. This fixture evidence does not show compatibility with signed releases or real agent hosts.

The full gate runs that process test after visual verification with `--skip-build`,
reusing the gate's build outputs. Read, write, invalidation, label, learn and
companion compatibility matrix helpers exercise the bundled CLI and actual Electron
services. The companion helper enables only its isolated fixture server, pairs
fresh ephemeral keys, and reads encrypted legacy/current capability responses.
Expiry and corruption cases manipulate only owned fixture state; SQL or clock
manipulation is test infrastructure, not a supported agent API. A global
ten-minute deadline bounds the process matrix and cleanup targets only owned
fixture processes/profiles. The heavier `test:cli:bundle` archive check remains a
separate pre-handoff check. See [testing strategy](testing-strategy.md).

M6 acceptance and coordinated handoff remain pending until the final checks are
recorded. Actual Codex/Claude/Pi sessions, signed arm64 and x64 archives, and any
publication remain user validation or explicit authorization tasks.

## Reading and exporting

Run `review inspect [--repo PATH] --json` (selected target by default), then pass its
`contextId` to `review files --context ID`, `review file --context ID --path PATH`,
`review feedback --context ID`, or `review export --context ID`. Explicit
`--target working-tree`, `--target branch --base REF`, and
`--target commit --commit REF` selectors override the stored selection. Export also supports a `--repo PATH` shorthand. Read commands never
change the selected tab or feedback.

File reads require an exact manifest path. `diffHash` is the stored review summary
fingerprint that comment anchors use, and `renderDiffHash` identifies the loaded content.
These can differ for ordinary text. `selectableRanges` lists valid source line spans
on each side, including unchanged lines available in full snapshots. Nontext and
oversized content have no selectable line ranges.

File and feedback cursors bind the context, filter and sort. Feedback cursors also
bind a project feedback revision. Start again after `stale_feedback`; inspect again
after stale code or context expiry. `--include-inactive` includes historical feedback
with `target_changed`, `diff_changed`, or `dismissed` reasons. Every feedback page
reports the current overall note (or explicit null), its independent `noteVersion`,
and `inactiveCount`. No read marks a finding handled.

On a commit review, a line or file comment whose code changed after a rewrite stays
active as outdated ([ADR 0050](decisions/0050-commit-reviews-follow-rewrites.md)).
Feedback items flag it with `outdated: true`; it keeps its path, side and lines. The
prompt report prints "Code changed since this comment; verify it still applies."
before an outdated item's attribution and body, and uses the comment's stored excerpt
as its context, so the agent checks it against the current code before acting. Learn
reports give an outdated comment on the current target the status `diff_changed`.
Explicit selectors such
as `--commit <sha>` read exactly that commit: an old commit that was rewritten shows
without the feedback that moved to its rewrite. With the selected target, an inspect
first follows a rewritten selected commit to its rewrite, unless an agent open is
still waiting for its acknowledgement.

`review export --format prompt` writes only the report text to stdout. `--json` or
`--format json` writes a versioned result envelope. Export metadata reports the
feedback version, inactive count and reviewed-path cap: reports list up to 100 visible
paths and disclose any remainder. Feedback itself is never silently truncated. If
an export exceeds 16 MiB, use paginated feedback JSON with a smaller limit.

Exit codes: 0 success, 1 internal error, 2 invalid input, 3 unavailable app/repository,
missing or expired context, or incompatible protocol, 4 stale review/feedback or
write conflict, and 5 transport/timeout/capacity failure. JSON errors preserve the
typed code. Text and JSON work without a TTY; closed output pipes are handled cleanly.

## Worktree display names

`worktree label set --repo ROOT --label TEXT` and `worktree label reset --repo ROOT`
send the `worktree.label.set` method (reset sends `label: null`). The CLI resolves
`--repo` against the working directory; the desktop requires it to be the exact
Git root of a main or linked worktree and rejects subdirectories, bare, prunable,
missing and foreign targets. The label is validated by the shared
`normalizeWorktreeLabel` rules: control characters, malformed Unicode and
invisible or bidirectional formatting characters are rejected before trimming,
then 1–80 code points with at least one visible character remain. The result is `{repoPath, worktree}` with the
canonical root and the `RepositoryWorktreeView` the picker shows; a reset omits
`customLabel`. Its `state` is `open` when a Difftray tab shows the worktree and
`available` otherwise; the CLI has no source project, so it is never `current`.
Both commands are idempotent.

Labels are desktop-profile display metadata (see
[the decision](decisions/worktree-display-labels.md)). Setting one does not
rename a branch, move a directory, change Git config, open the worktree, change
the selected diff or invalidate reviews and review contexts, and needs no
context ID. The method keeps protocol version 1. An app older than its CLI
rejects the unknown method; the CLI reports `app_unavailable` and asks for the
CLI bundled with the same build instead of falling back to Git.

## Submitting feedback

`feedback submit --context ID --input FILE` (or `--input -` for stdin) validates a
bounded UTF-8 JSON document before connecting. Bodies never need to be placed on
argv. The document contains `actor: {name, runId}`, `requestId`, and an ordered
`items` array. Use distinct run IDs for separate reviewer runs and a fresh request
ID for each new batch. `--request-id` can supply an omitted JSON request ID; two
supplied values must agree.

The desktop validates all paths, summary hashes and source-line anchors before a
single atomic write. It does not downgrade unavailable line findings to file
comments. An overall item needs the `expectedNoteVersion` returned by inspection
or feedback reads. After a conflict, the caller must reread the note and deliberately preserve or
replace it. Difftray never concatenates notes automatically.

Successful receipts are durable under `(actor name, runId, requestId)`. An exact
retry using the original context and payload returns the same IDs even after a
restart, context expiry or later code changes, for 30 days; committing a new
batch prunes older receipts. Reusing that key with another
payload returns `idempotency_conflict`. Receipt replay changes neither feedback
nor revisions and emits no repeated notifications. New batches increment the
project feedback revision once; note revisions remain independent.

Author labels are display names that the caller supplies; Difftray does not
authenticate them as provider identities. Comments retain their original creator when a human edits them, and
record the last editor separately. Overall notes show their last editor. Human
request routes reject caller-supplied provenance and version fields. Agent
submission fixes the actor kind to agent.

Companion clients opt in with `feedback-attribution-v1`. Without that capability,
all response routes omit `createdBy`, `lastEditedBy`, and `noteVersion` recursively;
existing response shapes and the `{report}` envelope remain unchanged. Reports
use the same compact attribution text in clipboard, companion and CLI output.
Desktop comments, file cards and overall notes display the optional attribution.
The shared mobile inline diff renders agent labels as escaped text alongside the
source-line location. Agent creator and later human editor remain distinct;
overall notes display only their last editor.

## Learning from past feedback

`learn report [--repo PATH] [--since ISO | --all] [--out PATH] [--format markdown|json] [--json]`
and `learn mark --cursor ISO [--repo PATH] [--json]` send the `learn.report` and
`learn.mark` methods. Neither needs a review context. `--repo` defaults to the
working directory; both commands resolve it to its repository and cover every
worktree that shares the same common Git directory, including removed ones. The
`/difftray-learn` skill runs them; see the
[command reference](../integrations/agents/difftray/skills/difftray/references/commands.md)
for the exact output.

`learn report` collects the repository's line comments, file comments and review
notes from people, agents and the phone, and writes them to a report file. By
default the file goes to a new name in `learn-reports` under the profile's data
folder, created with mode 0700, and the file has mode 0600. `--out PATH` writes to a
new path in an existing folder instead; Difftray never cleans that file up. The
default format is Markdown grouped by path, with a summary header; `--format json`
writes the same data as JSON. The CLI prints the path and the counts, not the
feedback. Writing a report and starting the app delete report files older than 24
hours.

The report has two sections. "New since last run" lists, in full, every item
updated after the repository's last learned point (or after `--since`, or every
item with `--all`), each with its author, status (`active`, `target_changed`,
`diff_changed`, `dismissed`), a separate dismissed flag, date, lines and excerpt.
"Earlier feedback (before last run)" lists up to 500 older items from the last 183
days in compact form, without excerpts, with the first body line cut to 200
characters. It is empty when the report has no start point.

Each new item's excerpt carries its source. `saved` excerpts were stored when the
feedback was saved. Older feedback is recovered from Git: `recovered` comes from
the live diff of an active item or the exact refs of its review target, and
`approximate` comes from a later review of the same branch or the first commit that
touched the path after the comment, with that commit's SHA. `unavailable` means no
source had the text; working-tree feedback saved before excerpts existed often ends
here. Recovery stops after 500 Git reads or 45 seconds per report, and the remaining
items are `not_looked_up`; on the 300-file, 600-comment benchmark fixture a full
report reaches the time budget.

The report's cursor is the newest `updatedAt` among its new items, or null.
Reporting never moves the last learned point. `learn mark` moves it forward to the
given cursor after the user approved and the agent applied at least one edit; it
never moves it back and rejects a time in the future. The point is stored per
common Git directory in `repository_learn_cursors`. When a worktree path holds a
new repository (another common Git directory, or a stored root commit that no
longer exists), its earlier feedback stops counting; when the common Git directory
is unchanged, the point is deleted too.
Switching to a branch with unrelated history keeps the point, because the stored
root commit still exists.

Exit codes are the CLI's usual ones: 2 for invalid usage or request, such as
`--since` with `--all`, an unreadable time or an existing `--out` path, 3 when the
app is unavailable, 5 for I/O failures and timeouts, and 1 for internal errors.
Neither command writes rule or doc files; see
[decision 0049](decisions/0049-learn-from-review-feedback.md).
