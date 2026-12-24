# Proposal

Kaneo: DR-2

## Why

DocsReview is a CLI that starts a Node server and opens a browser tab for one directory. The reviewer needs a terminal, an installed Node.js and one process per directory. The epic (DR-1) turns it into a desktop application with one window and a permanent list of projects. This change is the first slice and proves its riskiest assumption: a Tauri window over a Rust backend that is still testable with Playwright.

## What Changes

- **BREAKING** The `docsreview [dir]` command, the Node server and their npm dependencies are removed. The application runs in a native window, without a terminal or an installed Node.js.
- Reviewers add projects with the native directory picker. The project list and the last opened project survive a restart.
- A project shows its tree of `.md` files. A file opens in the Raw and Render panes with today's behaviour (highlighting, frontmatter, relative links, scroll sync, font size, 1 MB limit).
- The `.gitignore` rules, "Show ignored" and the file access limits are ported from TypeScript to Rust with the same results.
- **BREAKING** Comments, handoff and rounds disappear from the UI until DR-4 and DR-5. The comment components are deleted; `src/core` and its tests stay as the reference for porting.
- **BREAKING** Live refresh disappears until DR-3. Switching the file or the project reads from disk again.
- A separate HTTP server, used only by Playwright and QA, serves the same UI and backend with token and Host checks. It is never part of the application.
- The quality gates cover Rust: formatting, clippy, tests and mutation testing.
- `CONTEXT.md` defines "Project"; the README describes the desktop application.

Data starts from zero in the application data directory of the operating system. `~/.docsreview` is neither read nor changed.

## Capabilities

### New Capabilities

- `project-list`: adding, listing, opening and remembering projects.
- `file-tree`: finding the Markdown files of a project, git ignore rules, "Show ignored" and the tree.
- `file-preview`: the Raw and Render panes, and the limits on what the backend reads.
- `desktop-app`: the native window, the native picker, external links and the privileges of the web view.
- `test-http-mode`: the HTTP server for automated tests and QA, and its access checks.

### Modified Capabilities

None. `openspec/specs` is empty.

## Impact

- **Added**: a Cargo workspace with `crates/core`, `crates/test-server` and `src-tauri`; `src/web/transport/`; `scripts/mutate.mjs`.
- **Removed**: `src/server`, `tests/server`, `tsconfig.server.json`, `Comment*.vue`, `CommentsView.vue`, `DirPicker.vue`, `scripts/record-demo.mjs`, `docs/demo.gif`.
- **Rewritten**: `src/web/api.ts`, `src/web/state.ts`, `App.vue`, the file tree and pane components, the end-to-end tests.
- **Dependencies added** (approved): Tauri 2 with `@tauri-apps/cli` and `@tauri-apps/api`, the dialog and opener plugins, `serde`, `serde_json`, `ignore`; `axum` and `tokio` in the test server only.
- **Dependencies removed**: `hono`, `@hono/node-server`, `chokidar`, `open`, `ignore` (npm), `tsx`.
- **Protected files changed** (approved, no gate weakened): `playwright.config.ts`, `stryker.config.json`, `tsconfig.server.json` (deleted).
- **Users of the CLI**: the last CLI version stays available under a git tag created by the owner.
