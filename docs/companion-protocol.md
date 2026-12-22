# Companion Protocol

The source of truth for the wire contract is the
[`@difftray/companion-protocol`](../packages/companion-protocol) package. It
exports the protocol version, TypeScript request/response/event types, body
parsers, public-key fingerprints, and both encryption formats: `sealEnvelope` /
`openEnvelope` for version 1 and `sealRequestV2` / `openRequestV2` for version 2.

The server accepts both encryption versions at the same time and on the same paths.
A client uses one of them for everything it sends. The protocol version in headers
and bodies is 1 for both, because only the envelope differs.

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
- `GET /companion/v2/handshake`

Both return the same six fields: the desktop app version, protocol version, server id,
server name, server public key, and whether pairing is open. A desktop without
encryption version 2 answers the second path with 404. A version 2 client then asks the
user to update the desktop; it never falls back to version 1. All pairing and
authenticated payloads after the handshake are encrypted envelopes.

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

A client that waits for approval asks for the status at:

- `/companion/v1/pair/:pairRequestId`

In version 1 this is a plain `GET`. In version 2 it is an encrypted request, and the
server answers it only for the device key that sent the pair request.

## Encryption Version 1

Version 1 envelopes have this outer shape:

```ts
type EncryptedEnvelope = {
  readonly box: string;
  readonly devicePk: string;
  readonly nonce: string;
  readonly v: 1;
};
```

`box` and `nonce` are base64url values produced with `tweetnacl` public-key
boxes. Authenticated HTTP requests of both versions encrypt this plaintext shape:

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

## Encryption Version 2

Version 2 is `Noise_KK_25519_AESGCM_SHA256` from the
[Noise Protocol Framework](https://noiseprotocol.org/noise.html), revision 34. The
client is the initiator. The X25519 key pairs of the device and the desktop are the
same as in version 1. [ADR 0053](decisions/0053-companion-encryption-v2.md) explains the
choice.

```text
-> e, es, ss     message 1, from the client
<- e, ee, se     message 2, from the desktop
```

```ts
type RequestV2 = { v: 2; devicePk: string; m: string }; // m is message 1
type ResponseV2 = { v: 2; m: string }; // m is message 2 or a later frame
```

`devicePk` and `m` are base64url without padding. A message is the 32-byte ephemeral key
followed by the encrypted UTF-8 JSON and its 16-byte tag.

- The protocol name has 28 bytes, so the first hash is the name and four zero bytes.
- The prologue is the UTF-8 text `difftray-companion-v2/` followed by the purpose:
  `pair`, `request` or `events`. After it, both sides hash the device public key and then
  the desktop public key.
- The AES-GCM nonce is four zero bytes and the counter as 8 bytes, big-endian.
- The key derivation is HKDF-SHA-256 with the chaining key as salt and an empty info.
- A failed X25519 call and a result of 32 zero bytes count as a failed decryption.
- A message can be longer than the 65,535 bytes that Noise allows, because a diff can be.
  This is the only difference from the standard.

`apps/desktop/src/main/companion/noise.test.ts` checks both sides against the public
test vector. The Noise code gets its cryptography as a parameter; the desktop passes the
functions of Node.

### Requests and Pairing

Every HTTP call is one complete exchange: a `POST` with message 1 and an answer with
message 2. Nothing is kept after the answer. The plaintext of message 1 is
`EnvelopeRequestPlain`, as in version 1, and the plaintext of message 2 is
`{ body, requestId, status, ts }`. Every `ts` is an ISO 8601 text. The HTTP status repeats `status`, but only the
encrypted one is authenticated.

The purpose is `pair` for `/companion/v1/pair` and `/companion/v1/pair/:pairRequestId`,
and `request` for every other path. The pair body goes into `body`.

The server decrypts a request once and then finds its route by the encrypted `method`
and `path`. The path must be the path of the URL. The server ignores a URL query. The
encrypted `method` is the one of the route list below, for example `GET` for the status
of a pairing, while the HTTP method is always `POST`.

### Live Events

The first WebSocket frame is a `RequestV2` with the purpose `events` and the plaintext
`{ kind: "auth", ts }`. The answer is `hello` as message 2. After that, each direction
has its own key from the Noise `Split()` and counts its frames from 0; the first key is
for frames from the client. Every later frame has the shape of `ResponseV2`, and its
plaintext is the bare event or `{ kind: "ping" }`, as in version 1. The server
closes the socket with 1008 when a frame does not decrypt with the next number, and a
client must do the same. A frame from a client can have at most 256 KB, in both versions;
a larger one closes the socket with 1009. The code 1011 means that the desktop failed; the
client can connect again.

When the server refuses a first frame that decrypts, message 2 carries the error body
`{ error: { code, message, protocolVersion } }`, or `{ kind: "device_revoked" }` for a
revoked device. Then it closes the socket with 1008. When the first frame does not
decrypt or the companion server stops, it closes the socket without an answer.

### Repeated Messages

The server remembers the ephemeral key of a message 1 for ten minutes and refuses a
second message with the same key. Ten minutes cover the allowed clock difference of five
minutes in both directions. A message takes an entry only after it decrypts and its
clock check passes. When a memory of 10,000 entries is full, the server refuses new
messages and never drops a valid entry. Paired devices, pairing messages and revoked
devices each have their own memory, so an unpaired sender cannot lock out a paired
device.

The memory is empty after a start, so the server also refuses a message with a time from
before its own start. A client whose clock is ahead sends messages with a later time than
that. When the server accepts such a message from a paired device, it first saves the
latest time per device in `app_settings`, and after the next start it refuses every
message of the device that is not later. Pairing messages save nothing: a repeated one
finds no open pairing after a start.

This protection depends on the clock of the desktop. When that clock is set back, a
recorded message can pass once more in two cases: around a restart, when its time is then
after the new start, and when its entry was already dropped from the memory.

These rules follow for a client:

- Build a new message 1 for every attempt, also for a retry and for each address of the
  desktop. A second copy of a message is refused. When the same QR secret goes to several
  addresses of one desktop at once, one answer is the pairing and the others are
  `pairing_expired`. Send a typed code to one address at a time: every copy counts as an
  attempt, and three wrong ones lock the pairing.
- Expect the clock error for a short time after the desktop starts. A client whose clock
  is some seconds behind is refused for as many seconds, at most five minutes.
- Expect the same error when the clock of the client was ahead, the desktop restarted and
  the clock was then set back: until the clock reaches the last time it sent, at most five
  minutes.
- Expect it for longer when the clock of the desktop is set back while the companion server
  runs. The server then refuses every message until its clock reaches the time of its start
  again. Turning the companion server off and on usually ends this.
- Treat the 404 of a pair status like the 410. The server answers 410 at most once for an
  expired pair request and then forgets it, and it forgets an approved or denied one when
  the pairing time ends. An approved client can get this 404 too, so it tries a normal
  request before it reports a failure.

### Answers

After message 1 decrypts, every answer is encrypted. These are the refusals:

| Status | Code                | Message                                                      | Meaning                                                                                   |
| ------ | ------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| 400    | `bad_request`       | Invalid request                                              | No JSON object, or no valid `ts`, `method`, `requestId` or auth kind                      |
| 400    | `bad_request`       | Names the wrong field                                        | Invalid pair body, or a pair body with another device key                                 |
| 400    | `protocol_mismatch` | Unsupported protocol version                                 | The pair body has another protocol version                                                |
| 401    | `unauthorized`      | Check that the clocks on your phone and computer are correct | The clocks differ by more than five minutes, or `ts` is from before the start (see above) |
| 401    | `unauthorized`      | Unauthorized                                                 | A repeated message, or `path` is not the path of the URL                                  |
| 401    | `unauthorized`      | Pairing code is incorrect                                    | Wrong code                                                                                |
| 401    | `unauthorized`      | Pairing is locked after too many incorrect codes             | Third wrong code; the desktop must start a new pairing                                    |
| 401    | `pairing_expired`   | Pairing has expired                                          | The pair request has no open pairing, or its QR secret is used or wrong                   |
| 403    | `forbidden`         | Pair request was denied                                      | The user denied the pairing                                                               |
| 403    | `forbidden`         | Device was revoked                                           | The user removed the device; pair again                                                   |
| 404    | `not_found`         | Route not found                                              | No route for this method and path                                                         |
| 404    | `not_found`         | Pair request not found                                       | Unknown or forgotten id, or another device key started that pairing                       |
| 410    | `pairing_expired`   | Pairing has expired                                          | The pair request waited too long for approval                                             |
| 429    | `bad_request`       | Rate limit exceeded                                          | The memory for repeated messages is full                                                  |
| 500    | `internal`          | Internal server error                                        | The desktop failed                                                                        |

The routes add their own errors, as in version 1.

Some answers come before the decryption and are plain text. A client tells them apart
only by trying to decrypt: both kinds can have the same status and body, such as 429.
Anybody on the network can
forge them, so a client must not change its state because of one, for example forget a
pairing:

| Status | Code           | Meaning                                                                                         |
| ------ | -------------- | ----------------------------------------------------------------------------------------------- |
| 400    | `bad_request`  | The body is not JSON                                                                            |
| 401    | `unauthorized` | Unknown device key, the message does not decrypt, or the companion server stops; not told apart |
| 403    | `forbidden`    | The `Host` header is not allowed                                                                |
| 404    | `not_found`    | The body is not an encrypted envelope and the path is unknown                                   |
| 413    | `bad_request`  | The body is too large                                                                           |
| 414    | `bad_request`  | The URL is too long                                                                             |
| 429    | `bad_request`  | Too many requests from this address                                                             |
| 500    | `internal`     | The desktop failed before the decryption                                                        |

## Capabilities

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

The first frame must be an encrypted auth envelope of either version from a paired
device, sent within 5 seconds or the server closes the socket. Server events are then encrypted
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

This paragraph is about version 1; "Answers" above has the rules of version 2. On
authenticated routes both successes and application errors are enveloped, so an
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
  | `GET /companion/v2/handshake`                                             | 120                 |
  | `POST /companion/v1/pair`                                                 | 10                  |
  | `GET /companion/v1/pair/:id` (the phone polls while waiting for approval) | 40                  |
  | `POST /companion/v1/pair/:id` (the same in version 2, all ids together)   | 40                  |
  | `POST /companion/v1/projects/open`                                        | 10                  |
  | `POST /companion/v1/projects/worktree-availability`                       | 20                  |
  | `POST /companion/v1/projects/:projectId/worktrees`                        | 20                  |
  | `POST .../worktrees/open`, `.../worktrees/label`                          | 10                  |
  | Everything else                                                           | 60                  |

## Security Model

An unauthenticated network observer can see the desktop host, chosen companion
port, HTTP paths, packet timing and sizes, Bonjour service metadata, and the
plaintext handshake identity metadata. Encrypted envelopes also expose the
sender device public key, the nonce or ephemeral key, and the envelope version. Observers cannot decrypt
project lists, local repository paths, file paths, diff contents, comments,
review state, comment reports, WebSocket events, or encrypted pairing responses without
a secret key.

What a stolen secret key opens depends on the version:

- Version 1 has one fixed key per device. The secret key of the device or of the desktop
  opens everything that somebody recorded before. An attacker can also repeat or reorder
  live events, and can fake the plain-text answer "denied" while a code pairing waits.
- Version 2 has new keys for every exchange and closes these three gaps. The secret key
  of the desktop still opens recorded requests, such as comments and file paths, but no
  recorded responses or live events. The secret key of the device opens no recorded
  traffic.

In both versions, pairing with a typed code is only safe when the user compares the
fingerprint. The QR code carries the desktop's key and does not have this weakness.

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
from that device public key. A version 2 client learns this from an encrypted 403. Existing clients should also treat
`device_revoked`, `server_stopping`, protocol mismatches, and envelope-open
failures as reasons to disconnect and require user action.
