# AGENTS.md

## Repository Relationship

- This is the public, Apache-2.0 Difftray repository. It contains the desktop app,
  companion server, companion protocol, and shared companion diff surface.
- For cross-platform development, this repository is checked out as the Git
  submodule `vendor/difftray` inside the private `difftray-mobile` repository. The
  private repository root is the preferred single workspace for agents working on
  desktop and mobile together; a separate public checkout is not required.
- This remains an independent Git repository even when it is nested. Run status,
  branch, diff, commit, and push commands for public changes from this repository's
  root. The outer private repository records only this repository's commit SHA.
- Push public commits before updating or pushing the private repository's submodule
  pointer so every recorded SHA is fetchable by collaborators and CI.
- Never add private mobile source, store configuration, signing material, release
  credentials, or private-repository implementation details here.
- Keep shared wire types, validation, cryptography, and the reusable diff surface in
  this public repository. Do not create private copies of shared protocol code.
- Avoid maintaining multiple active local checkouts of this repository. If another
  checkout exists, reconcile its branches and uncommitted changes before choosing
  one canonical checkout.

## Docs

Open the page that matches the area you are changing:

| Page                                                                                 | Covers                                                                                    |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| [`docs/product-behavior.md`](docs/product-behavior.md)                               | Review targets, file list, review state, feedback kinds, agent report, editor, shortcuts  |
| [`docs/architecture.md`](docs/architecture.md)                                       | Workspace layout, process boundaries, Git and watching strategy, rendering, failure modes |
| [`docs/data-model.md`](docs/data-model.md)                                           | SQLite tables, comment and note scopes, diff hashing, renames, generated files            |
| [`docs/companion-protocol.md`](docs/companion-protocol.md)                           | Phone pairing, encrypted envelopes, companion API routes, capabilities, security model    |
| [`docs/agent-integration.md`](docs/agent-integration.md)                             | Bundled CLI, skill install, review contexts, reading and submitting agent feedback        |
| [`docs/testing-strategy.md`](docs/testing-strategy.md)                               | Test layers, fixtures, visual checks, what the gate runs                                  |
| [`docs/release.md`](docs/release.md)                                                 | Packaging, signing, notarization, Alpha channel, release upload                           |
| [`docs/professional-ui-redesign.md`](docs/professional-ui-redesign.md)               | Visual direction and UI acceptance standard                                               |
| [`docs/product-brief.md`](docs/product-brief.md), [`docs/naming.md`](docs/naming.md) | Product positioning and naming                                                            |
| [`docs/decisions/`](docs/decisions/)                                                 | ADRs: why each durable decision was made                                                  |

A plan exists only while its feature is being built. Its last task updates the
`docs/` pages the feature changed and records new decisions as ADRs; then the plan
is deleted.

## Project Rules

- Keep Difftray focused on local diff review. Do not turn it into an IDE, agent runner, PR platform, or merge tool without an explicit product decision.
- Prefer small, testable core modules over Electron-specific logic.
- Keep files reasonably focused and easy to review. When a file grows large or mixes multiple responsibilities, split it into cohesive modules, components, stylesheets, or test helpers where that improves maintainability without creating artificial indirection.
- Put business logic in packages that can be tested without launching Electron.
- Treat review invalidation as the product-critical behavior.
- Follow hard TDD for core logic: write or update failing tests before implementing behavior.
- Use TypeScript strictly.
- Avoid network calls in the app unless the user explicitly enables a future integration.
- Write down durable decisions as they are made. If a decision affects product scope, architecture, stack, data model, testing, UX behavior, or release policy, update the relevant doc and add or amend an ADR in `docs/decisions/` before considering the work complete.
- Keep Electron security defaults strict: no Node integration in the renderer, context isolation on, narrow typed preload APIs, and no shell execution from renderer-originated data.
- For UI-facing changes, launch the app locally and verify the affected workflow visually before handoff. Use automated app/browser tooling for screenshots and interaction checks where possible. If the app cannot be launched or visually verified, say exactly why in the handoff.

## Commands

Document every command in `package.json` and mirror it in this file.

Project commands:

- `pnpm install`
- `pnpm build`
- `pnpm bench:agent-reads`
- `pnpm bench:performance`
- `pnpm bench:repositories`
- `pnpm dev`
- `pnpm format`
- `pnpm format:write`
- `pnpm package`
- `pnpm package:alpha`
- `pnpm package:mac`
- `pnpm package:mac:alpha`
- `pnpm release`
- `pnpm release:mac`
- `pnpm release:alpha:mac`
- `pnpm release:setup-app-ids`
- `pnpm release:setup-signing`
- `pnpm release:upload`
- `pnpm test`
- `pnpm lint`
- `pnpm typecheck`
- `pnpm test:visual`
- `pnpm --filter @difftray/desktop test:cli:bundle` — build an unsigned temporary
  macOS bundle and verify its bundled CLI without Node on PATH. Pass `--app PATH`
  to validate an explicitly supplied existing bundle without rebuilding it.
- `pnpm --filter @difftray/desktop test:cli:e2e` — run isolated packaged CLI lifecycle and GUI smoke checks; accepts `--app PATH` to reuse an unsigned fixture bundle. Local evidence goes to `artifacts/agent-integration`.
- `pnpm --filter @difftray/desktop test:agent-package` — validate the portable
  skill tree, symlinked bundle discovery, and resolver behavior with stub app
  bundles; does not install a skill into an actual agent or launch an installed app.
- `pnpm check`
- `./ci.sh`

Use pnpm for dependency management.

The bundled CLI requires Electron's `runAsNode` fuse to remain enabled. Its launcher
executes only the fixed `dist/cli/index.cjs` entry point and does not import GUI code.
The CLI has its own CJS Vite build and `tsconfig.cli.json` typecheck. Fixture bundles
disable signing explicitly with `--config.mac.identity=null` and notarization with
`DIFFTRAY_SKIP_NOTARIZE=1`; no fixture helper publishes or runs `release.sh`.

The full `./ci.sh` gate invokes `test:cli:e2e --skip-build` after visual checks,
reusing build outputs. Read/write/invalidation/compatibility helpers exercise
actual fixture CLI and Electron services, including encrypted legacy/current
companion capabilities and all four feedback scopes: single line, inclusive
range, file, and overall. Line/range scopes support either diff side. The global
ten-minute harness deadline and cleanup affect only owned fixture processes and
profiles. Fixture SQL/clock manipulation is test infrastructure, not an agent
API. `doctor` adds CLI diagnostics to strict wire `hello` identity locally.

Run the heavier `test:cli:bundle` archive check separately before handoff. Actual
agent-host sessions, signed arm64/x64 archives, and publication are user checks or
explicitly authorized actions. See `docs/testing-strategy.md` and
`docs/agent-integration.md`.

`pnpm check` delegates to `./ci.sh`.

The `alpha` release channel produces `Difftray Alpha` with artifacts under
`release/<version>-alpha/`. The Alpha build keeps app id
`com.prof18.difftray.dev` and the `Difftray Dev` data folder so its companion
identity and phone pairings survive the rename. Unpackaged `pnpm dev` runs are
the Dev flavour.

## Before Handoff

In a fresh clone or Git worktree, run `pnpm build` once before `./ci.sh`: the
desktop tests resolve the workspace packages from their `dist/` output.

Run `./ci.sh` before committing and before handoff. It is the full local CI gate:

- formatting
- lint
- typecheck
- unit tests
- integration tests
- renderer/app workflow tests
- visual verification for UI-facing changes
- docs checks, if configured

For visual changes, also run the app, exercise the changed path, inspect screenshots, and confirm the UI is not blank, clipped, overlapped, or unreadable in the relevant viewport/window sizes.

## Performance Gate

Run `pnpm bench:performance` before and after changes that can affect large-repo or large-diff behavior. This is required for changes touching:

- workspace loading, refresh, or project switching
- file selection, mark/unmark reviewed, review comments, or keyboard navigation
- Git diff loading, diff summaries, diff hashes, or review-state resolution
- renderer diff parsing/rendering, file-list rendering, or scroll restoration
- packaging/bundle changes that can affect renderer payload size

Benchmark numbers are only comparable on a quiet machine: close editors and other heavy apps, wait until the load average stays low, then run the baseline commit and the change back to back. A regression measured while the machine is busy is inconclusive, so rerun it rather than tuning the code against it.

For agent context validation or agent read/submit paths, also run `pnpm bench:agent-reads` before and after (`DIFFTRAY_AGENT_BENCH_FILE_COUNT` sets the fixture size).

Do not keep a performance optimization only because it is theoretically better. Record the before/after benchmark outputs and keep the change only when the relevant benchmark metric improves or when a product tradeoff is explicitly accepted.

For small isolated copy, styling, docs, or test-only changes with no plausible performance impact, note that the performance gate was not applicable.

## UI Direction

Professional but opinionated. Avoid generic Electron app grayness. Keep the interface dense, calm, and optimized for repeated review work.

Build new UI from what the neighbouring screens already use: the same components, spacing scale, type sizes and selection styles as the sibling settings rows or panels. In the visual check, compare the changed view side by side with its neighbours, since one-off styles and loose spacing stand out immediately to the user.

Do not use visible in-app explanatory text for obvious controls. Use familiar controls, icons, tooltips, and keyboard shortcuts.

Use CSS custom properties for theme tokens and CSS Modules for component styling. Use Radix UI only for primitives that need solid accessibility behavior, such as dialogs, menus, tooltips, and segmented controls. Use lucide-react icons for common actions.
