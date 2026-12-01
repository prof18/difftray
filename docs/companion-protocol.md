# Companion Protocol

The source of truth for the wire contract is the
[`@difftray/companion-protocol`](../packages/companion-protocol) package. It
exports the protocol version, TypeScript request/response/event types, body
parsers, public-key fingerprints, and the `sealEnvelope` / `openEnvelope`
helpers used by both the desktop server and mobile companion.

This document summarizes the current v1 desktop server behavior for client
implementers and reviewers. Update the package first when the contract changes,
then update this overview.

## Transport

The desktop companion server is disabled by default. When enabled, it binds to
the configured companion port, falling back within `48620-48629`, and advertises
Bonjour/mDNS service `_difftray._tcp`. Pairing payloads list every non-internal
IPv4 interface address with the port, which covers LAN and Tailscale (`100.64/10`)
addresses; DNS names are not advertised.

The public unauthenticated endpoint is:

- `GET /companion/v1/handshake`

It returns the desktop app version, protocol version, server id, server name,
server public key, and whether pairing is open. All pairing and authenticated
payloads after that are encrypted envelopes.

## Pairing

Each desktop install has a persisted X25519 server keypair. Each mobile device
has its own X25519 keypair and sends the public key during pairing.

Pairing starts from the desktop settings screen and lasts five minutes. The QR
flow sends a one-time secret in the QR payload and is approved immediately when
the secret matches. The manual-code flow sends the six-digit code, creates a
pending request, and requires desktop approval after the user compares the
device public-key fingerprint shown in the settings UI. Wrong manual-code
attempts lock the active session after three failures.

Pair requests are sent to:

- `POST /companion/v1/pair`

The request body is an encrypted envelope addressed to the server public key.
The response is encrypted back to the device public key.

## Envelopes

Encrypted envelopes have this outer shape:

```ts
type EncryptedEnvelope = {
  readonly box: string;
  readonly devicePk: string;
  readonly nonce: string;
  readonly v: 1;
};
```

`box` and `nonce` are base64url values produced with `tweetnacl` public-key
boxes. Authenticated HTTP requests encrypt this plaintext shape:

```ts
type EnvelopeRequestPlain = {
  readonly body?: unknown;
  readonly capabilities?: readonly string[];
  readonly method: string;
  readonly path: string;
  readonly requestId: string;
  readonly ts: string;
};
```

The server validates the registered device public key, route-bound `method` and
`path`, a five-minute timestamp skew window, and nonce replay within a bounded
ten-minute replay cache. Authenticated responses encrypt the matching
`requestId`, status, timestamp, and response body.

Capabilities are additive, authenticated opt-ins. A client that sends
`project-identity-v1` may receive the optional `repositoryName` and
`worktreeName` fields on project views. The server omits those fields when the
capability is absent so already-shipped v1 clients with strict response parsing
remain compatible with newer desktop releases. Older v1 desktop releases ignore
the additional envelope field and continue returning their legacy project shape.

A client that sends `repository-scan-state-v1` may receive `scanning: true` from
the repository-catalog endpoint while an approved search root is being scanned.
The field is omitted for clients that do not opt in, preserving the strict legacy
`{ repositories }` response. Capable clients can poll only while that flag is set
and stop as soon as discovery completes or fails.

A client that sends `project-summary-state-v1` may receive
`summariesPending: true` from the project-list endpoint while its bounded
background summary queue is still running. The field is omitted for legacy
clients and after the queue settles, including when a project has no available
summary. Capable clients must use this explicit state instead of inferring work
from a missing `reviewSummary` field.

A client that sends `project-commit-subject-v1` may receive the optional
`defaultCommitSubject` field for commit-targeted projects in the project list.
The server resolves the selected ref directly, so the field also works for
commits outside the recent-commit selector window. It omits the field for
clients without the capability and when the ref cannot be resolved.

A client that sends `file-comments-review-notes-v1` may receive two optional
workspace fields from the workspace and diff-target endpoints: `fileComments`
(active whole-file comments) and `reviewNote` (the current review context's note,
or `null`; a dismissed note is still returned with `dismissedAt` so the client can
offer Restore). Both fields are omitted for clients without the capability, so
already-shipped clients with strict workspace parsing keep working. The legacy
`GET /companion/v1/projects/:projectId/comments` route stays line-comment only.

A client that sends `review-since-v1` can receive the optional
`sinceReviewAvailable: true` on a workspace file from the workspace and diff-target
endpoints; the server omits it for other clients. A client that got the flag can
call `GET /companion/v1/projects/:projectId/files/reviewed-baseline` with the body
`{ diffHash, expectedReviewTargetId, path }`: everything travels in the encrypted
body, namely the review target id and the `files/diff` hash the client shows. The
server answers only while the workspace still has that target, the file still has
that hash and carries the flag, and the file's freshly computed hash still matches.
It returns `{ baseline: { baseChanged, reviewedDiffHash, text } }` or `404
not_found` "Reviewed baseline not found". The client pairs `text` with the
`newText` of the `files/diff` response and still marks the file with that
response's `diffHash` ([ADR 0052](decisions/0052-since-last-review-view.md)).

Commit reviews that follow amends and restacks
([ADR 0050](decisions/0050-commit-reviews-follow-rewrites.md)) add no wire field and
no capability. The desktop never sends outdated comments or file comments as
records: the server drops them from workspace views and comment lists, and removes
the desktop-only `outdated` key from a comment it returns after an edit. The comment
report is the desktop's report text, so it lists them with their warning, as the
agent prompt does. The server never sends the desktop's `followedCommit` notice. The desktop-only fields are declared in
`apps/desktop/src/shared/desktop-review-views.ts`, not in
`packages/companion-protocol`, so the wire format is unchanged. When the selected
commit follows its rewrite, connected phones get `workspace_changed` with reason
`diff_target`, and a workspace read that started under the old selection is read
again.

## Authenticated API

Authenticated routes use the real HTTP path, but the logical method and body are
inside the encrypted envelope. Current routes cover:

- Project list and workspace loading.
- Project closing through `DELETE /companion/v1/projects/:projectId`. Closing
  removes the open desktop tab and watcher but preserves repository files,
  review marks, comments, and project settings.
- File diff loading, including text, binary, mode-only, symlink, submodule, and
  rename metadata.
- Mark/unmark reviewed with stale-diff rejection when the displayed diff hash no
  longer matches the current workspace.
- The reviewed text of a file changed after review:
  `GET /companion/v1/projects/:projectId/files/reviewed-baseline` (see
  `review-since-v1` above).
- Comment list/create/update/delete and comment report generation. The report
  includes active file comments and the active review note for every client.
- File comments and review notes (see `file-comments-review-notes-v1` above).
  Requests that name a non-current `reviewTargetId` (or a stale file hash on
  create) return `409 stale_diff` "Displayed diff is stale". Bodies are trimmed;
  an empty body returns `400 bad_request` "Comment body is required" and a body
  over 20,000 characters returns `400 bad_request` "Comment body is too long".
  Line comment create/update follow the same body rules.

  | Route                                                          | Body                                                      | Response                                             |
  | -------------------------------------------------------------- | --------------------------------------------------------- | ---------------------------------------------------- |
  | `POST /companion/v1/projects/:projectId/file-comments`         | `{ body, diffHash, path, previousPath?, reviewTargetId }` | `{ fileComment }`                                    |
  | `PATCH /companion/v1/file-comments/:commentId`                 | `{ body }`                                                | `{ fileComment }`, or 404 "File comment not found"   |
  | `DELETE /companion/v1/file-comments/:commentId`                | none                                                      | `{ deleted: true }`, or 404 "File comment not found" |
  | `POST /companion/v1/projects/:projectId/review-note`           | `{ body, reviewTargetId }`                                | `{ reviewNote }`                                     |
  | `POST /companion/v1/projects/:projectId/review-note/dismissal` | `{ dismissed, reviewTargetId }`                           | `{ reviewNote }`, or 404 "Review note not found"     |
  | `POST /companion/v1/projects/:projectId/review-note/delete`    | `{ reviewTargetId }`                                      | `{ deleted: true }`, or 404 "Review note not found"  |

  `fileComment` is `{ body, createdAt, diffHash, id, path, previousPath?, updatedAt }`
  and `reviewNote` is `{ body, createdAt, dismissedAt?, updatedAt }`. Every
  successful mutation sends a `workspace_changed` event with reason `comments`.

- Branch/commit target discovery and diff-target switching.
- Git-recorded worktree listing and opening by opaque, server-issued worktree id;
  listings may include a cached, best-effort `changeCount` and never wait for Git
  status enrichment.
- Batched worktree availability for 1–100 distinct opaque project ids:
  `POST /companion/v1/projects/worktree-availability`. It returns one ordered
  `{ projectId, hasSiblingWorktrees }` entry per requested project, avoiding a
  full worktree listing and Git status refresh per project row.
- Approved-root repository catalog listing and batch opening by opaque catalog ids:
  `GET /companion/v1/repositories` and `POST /companion/v1/projects/open`.
  Batch requests contain 1–100 distinct ids and return opened projects plus
  per-id `invalid`, `missing`, or `unauthorized` failures.

The WebSocket endpoint is:

- `WS /companion/v1/events`

The first frame must be an encrypted auth envelope from a paired device, sent
within 5 seconds or the server closes the socket. Server events are then encrypted
per connected device. Events include `hello`, `workspace_changed`,
`device_revoked`, `server_stopping`, and encrypted `pong` responses to client
`ping` frames.

`workspace_changed` carries a `projectId` and a reason: `filesystem`,
`review_state`, `comments` or `diff_target`. File watching and mutations from any
client, the desktop UI included, trigger it, debounced per project by one second
(`CompanionWorkspaceChangeBroadcaster` in `apps/desktop/src/main/companion/lifecycle.ts`).
Clients invalidate their cached data for that project rather than patching it from
the event.

## Errors and Versioning

Every response carries `x-difftray-protocol` with the server's
`COMPANION_PROTOCOL_VERSION`; a client that sees a different version stops and asks
the user to update the older app. Error bodies are
`{ error: { code, message, protocolVersion } }`, where `code` is one of
`bad_request`, `forbidden`, `internal`, `not_found`, `pairing_expired`,
`protocol_mismatch`, `stale_diff` or `unauthorized`, and `message` is safe to show.
The HTTP status mirrors the code; `stale_diff` is `409` and `pairing_expired` is
`410`.

On authenticated routes both successes and application errors are enveloped, so an
attacker cannot forge either. Plaintext error bodies appear only on unauthenticated
routes and for envelope failures, where the server cannot reply encrypted; those
are `401 unauthorized`, and a request outside the clock-skew window gets a
`401` whose message asks the user to check both clocks. A client accepts a
plaintext body on an authenticated route only in that `401` form and rejects any
other unenveloped or undecryptable response.

## Request Guards

`apps/desktop/src/main/companion/router.ts` checks every request before routing:

- **Host header**: accepted when it is an IP literal, `localhost`, the computer's
  hostname or `<hostname>.local`; any other DNS name gets `403 forbidden`. IP
  literals cannot be rebound, so this blocks DNS-rebinding pages in a browser.
- **Size**: URLs over 4096 bytes get `414`, and JSON bodies are capped at 256 KB.
- **Rate limits**: per remote IP and route, over a one-minute window, with `429`
  past the limit.

  | Route                                                                     | Requests per minute |
  | ------------------------------------------------------------------------- | ------------------- |
  | `GET /companion/v1/handshake`                                             | 120                 |
  | `POST /companion/v1/pair`                                                 | 10                  |
  | `GET /companion/v1/pair/:id` (the phone polls while waiting for approval) | 40                  |
  | `POST /companion/v1/projects/open`                                        | 10                  |
  | `POST /companion/v1/projects/worktree-availability`                       | 20                  |
  | `POST /companion/v1/projects/:projectId/worktrees`                        | 20                  |
  | `POST .../worktrees/open`, `.../worktrees/label`                          | 10                  |
  | Everything else                                                           | 60                  |

## Security Model

An unauthenticated network observer can see the desktop host, chosen companion
port, HTTP paths, packet timing and sizes, Bonjour service metadata, and the
plaintext handshake identity metadata. Encrypted envelopes also expose the
sender device public key, nonce, and envelope version. Observers cannot decrypt
project lists, local repository paths, file paths, diff contents, comments,
review state, comment reports, WebSocket events, or pairing responses without
the paired device secret key.

A paired device is trusted to view and update review workflow state for projects
already opened in Difftray. It may also enumerate and open repositories inside
desktop-approved search roots, and Git-recorded sibling worktrees of a known
project. Those capabilities use opaque ids: clients cannot submit filesystem
paths. The desktop re-lists/revalidates candidates immediately before opening,
resolves real paths to reject symlink escapes, and never grants general directory
browsing. A paired device is not given shell execution, Git credential access,
worktree creation/removal, staging/fetch/push controls, or arbitrary file reads.
File paths are validated as safe relative paths before diff lookup.

Revoking a device in desktop settings prevents future authenticated requests
from that device public key. Existing clients should also treat
`device_revoked`, `server_stopping`, protocol mismatches, and envelope-open
failures as reasons to disconnect and require user action.
