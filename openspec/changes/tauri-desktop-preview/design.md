# Design

## Context

See `proposal.md` for the motivation. The facts that shape the approach:

- The backend is about 1,200 lines of TypeScript in `src/server`. This change needs a third of it: `ignore.ts`, `scanner.ts`, `files.ts`, `security.ts`, the static file route and the atomic writes of `store.ts`. The rest serves comments, rounds and live events.
- The UI reaches the backend only through the `api` object in `src/web/api.ts`, which is a natural seam. `state.ts` mixes loading with comment drafts and live events.
- Playwright cannot drive a Tauri window on macOS, so the tested build and the shipped build differ in transport. The design keeps that difference small and tests it separately (D8).
- The rendered Markdown is assigned to `innerHTML`. In a web view with access to the backend, a hole there would be worse than in a browser tab.
- Versions checked on 2026-12-24: `tauri` and `@tauri-apps/cli` 2.13.1, `@tauri-apps/api` 2.13.0, `tauri-build` 2.8.1, dialog plugin 2.9.0, Rust 1.100.1, `cargo-mutants` 27.1.0. The 3.x alpha of Tauri is not used.

## Goals / Non-Goals

**Goals:**

- One backend library used by both shells, so that Playwright exercises the code that ships.
- Results of the ignore and path rules identical to today's TypeScript.
- A web view that can do nothing beyond the operations of this change.

**Non-Goals:**

- Comments, handoff and rounds (DR-4, DR-5), live refresh in any form (DR-3), counters on projects (DR-6).
- Renaming, removing and reordering projects.
- Installers, signing, updates, the final icon and the version number (DR-8). CI is also part of DR-8.
- Importing anything from `~/.docsreview`.
- Remembering the last opened file of each project. Only the last opened project is remembered; a restart opens its first file.
- Checking the application on Windows and Linux. The code avoids macOS-only calls, but this change is checked by hand on macOS only.

## Decisions

### Owner decisions (2026-12-24)

- **O1. Comment UI is deleted, `src/core` stays.** `Comment*.vue`, `CommentsView.vue` and `DirPicker.vue` go. `src/core` and `tests/core` stay unchanged as the reference for DR-4 and DR-5.
- **O2. No refresh mechanism.** No watching, no refresh on window focus. Switching the file or the project reads from disk again. DR-3 adds live refresh.
- **O3. One mutation script for both languages.** It runs cargo-mutants on changed Rust and Stryker on changed TypeScript. The 80% threshold applies to each language separately. Path security and HTTP security stay critical paths with no accepted survivors.
- **O4. The owner creates the git tag** of the last CLI version. No agent creates tags.
- **O5. Approved dependencies:** Tauri 2 (crates, `@tauri-apps/cli`, `@tauri-apps/api`), the dialog and opener plugins, `serde`, `serde_json`, `ignore`, and `axum` with `tokio` for the test server. Removed: `hono`, `@hono/node-server`, `chokidar`, `open`, `ignore` (npm), `tsx`.
- **O6. Protected files may change without weakening a gate:** `playwright.config.ts`, `stryker.config.json`, `vitest.config.ts`, `tsconfig*.json`.
- **O7. The application identifier is `pl.tweetgeek.docsreview`.** It determines the data directory, so it must not change later.

### D1. Three crates, one library with all the logic

```
Cargo.toml              workspace, Cargo.lock committed
crates/core             docsreview-core: projects, scanning, ignore rules, reading files
crates/test-server      docsreview-test-server: axum, publish = false
src-tauri               docsreview: window, commands, picker, opener
```

`docsreview-core` depends only on `serde`, `serde_json` and `ignore`. It receives the data directory as a parameter and knows nothing about Tauri or HTTP. Both shells translate calls and errors and contain no rules. Nothing depends on the test server, so it cannot get into the application.

Alternative: a cargo feature that adds HTTP to the application. Rejected, because one wrong flag would ship the server.

### D2. The UI names projects by id, never by path

The core has one entry point, `App::new(data_dir)`, with the operations in the table. The frontend sends a project id; the core looks up the directory. Only the picker (or the test mode) supplies a directory.

| Operation | Tauri command | HTTP (test server) |
| --- | --- | --- |
| list projects | `list_projects` | `GET /api/projects` |
| add a project | `add_project`, no arguments | `POST /api/projects` `{path}` |
| open a project | `open_project` `{id}` | `POST /api/projects/{id}/open` |
| set "Show ignored" | `set_show_ignored` `{id, value}` | `PATCH /api/projects/{id}` `{showIgnored}` |
| list files | `list_files` `{id}` | `GET /api/projects/{id}/files` |
| read a file | `read_file` `{id, path}` | `GET /api/projects/{id}/file?path=` |

The first four return the whole project state: `{projects: [{id, name, root, showIgnored}], lastOpenedId, warning}`. `add_project` returns `null` when the picker is cancelled. Files are `{path, ignored}`; an open file is `{path, content, tooLarge}`. These types live in `src/web/types.ts`, because `src/core/types.ts` stays unchanged (O1). There is no content hash: nothing needs it before DR-4, and it would require another crate. The Render pane compares the content instead.

Errors have a kind (`invalid`, `forbidden`, `not-found`, `internal`) and a message. The test server maps kinds to 400, 403, 404 and 500. Internal errors are logged and reach the UI as a general message.

Commands that touch the disk are asynchronous, so that scanning a large project does not freeze the window.

### D3. Storage in one file

`projects.json` in the data directory: `{version: 1, nextId, lastOpenedId, projects: [{id, name, root, showIgnored}]}`. Ids are increasing numbers, which avoids a random generator. The application passes `app.path().app_data_dir()`; the test server reads `DOCSREVIEW_DATA_DIR`.

As in `store.ts`: every operation reads the file again, changes run one at a time under a lock, and a save writes a temporary file in the same directory and renames it. Invalid JSON or an unknown version is renamed to `projects.json.broken-<timestamp>` with a warning. Only a missing file means an empty list; other read errors are reported.

The directory is stored as its canonical path, which also decides whether a directory is already a project.

### D4. Ignore rules are ported literally

One `GitignoreBuilder` per `.gitignore` and our own directory walk. `WalkBuilder` is not used: it applies global excludes and `info/exclude` and skips hidden files. The traps, each covered by a scenario:

- `case_insensitive(true)` must be set before adding patterns.
- Lines are added one by one and invalid ones skipped. The file is read as lossy UTF-8.
- npm `ignore` checks the parents of a path from the top and stops at the first ignored one. `matched()` does not check parents and `matched_path_or_any_parents()` starts from the bottom, so a re-included directory below an ignored one gives a different result. The port tests each prefix of the path from the top, for each layer. This matters for a project inside an ignored directory.
- Later layers override earlier ones, and a directory that is ignored stays ignored for everything below it.
- `.git` can be a file (worktrees). `.md` is compared as a suffix without regard to case, so a file named `.md` counts.
- The order is a plain comparison of whole paths.

A directory that cannot be read is skipped inside the walk, but the project directory itself is checked first. Without that check a missing directory would look like an empty project.

### D5. Reading files

`paths.rs` normalises the relative path, refuses paths that are empty, absolute, leaving the project or not `.md`, resolves the real path and compares it with the real project directory by path components, not by text prefix. The extension is checked again on the real path. The limit counts raw bytes: more than 1,048,576 is too large. The content is still returned for the Raw pane.

### D6. The transport is chosen at build time

`src/web/transport/tauri.ts` and `src/web/transport/http.ts` implement one `Transport` interface. `api.ts` selects one with `import.meta.env.MODE`, which Vite replaces with a constant, so the other one is dropped from the bundle. `vite build` creates `dist/web` for the application; `vite build --mode http` creates `dist/web-http` for the test server. A test builds the application bundle and searches it for HTTP and token code.

In the test mode "Add project" uses `window.prompt`, which Playwright can answer. It needs no component and no endpoint that lists directories, so `/api/dirs` is not ported. Alternative: keep `DirPicker.vue` for tests. Rejected, because it would be UI maintained only for tests.

### D7. Privileges of the web view

- `add_project` opens the picker in Rust, so the web view gets no dialog permission. It is an asynchronous command, because the blocking picker deadlocks on the main thread.
- The commands are declared in the application manifest of `tauri-build`, and one capability for the `main` window allows exactly these commands and `opener:allow-open-url` with the scope `http://*`, `https://*`, `mailto:*`. The default opener permissions are not used, because they also allow showing files in the file manager.
- External links keep `target="_blank"`; the script of the opener plugin turns the click into a request to open the address.
- Policy in `tauri.conf.json`: `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src ipc: http://ipc.localhost; base-uri 'none'; form-action 'none'`. Development mode has its own `devCsp`, because Vite injects styles.
- `markdown-it` keeps `html: false` and the disabled image rule.
- `markdown-it` writes `style="text-align:…"` on cells of aligned tables, and the policy blocks inline styles. The renderer replaces it with a class. Styles set from scripts, such as `--font-scale`, are not affected.

The test server reads the policy from `tauri.conf.json` at compile time and replaces only `connect-src` with `'self'`. Playwright therefore runs under the policy that ships.

### D8. Covering what Playwright cannot see

The HTTP tests say nothing about command names, argument names and permissions in the window. A shared fixture, `tests/fixtures/ipc-contract.json`, lists each command with sample arguments and the shape of its answer. A Vitest test checks that the Tauri transport sends exactly these calls. A Rust test sends them through the mock runtime of Tauri with the real configuration. Only the picker, the opening of links and the start of the window are left for manual checks.

### D9. Project panel in the existing sidebar

The project list sits above the file tree in the existing 280-pixel sidebar and scrolls on its own when it is long. The panes keep today's widths. The header shows the path of the active project; the tabs and "Change directory" disappear. The address fragment becomes `#project=<id>&file=<path>`; an unknown project falls back to the last opened one. Answers that arrive for a project or a file that is no longer open are dropped. Clicking the active project runs the same code as switching, so it also reads from disk.

### D10. Removed code

Besides O1: `lib/blocks.ts` and its tests (used only to place comments), unused strings and styles, `tests/helpers/tmp.ts`. `diff` stays for `src/core` and moves to `devDependencies`, since nothing that ships uses it. The `data-block` attributes stay, because scroll sync uses them. `package.json` becomes private and loses `bin` and `files`. All removed code remains reachable under the CLI tag.

### D11. Quality gates

New npm scripts: `lint:rust` (`cargo fmt --all --check` and `cargo clippy --workspace --all-targets --locked -- -D warnings`) and `test:rust` (`cargo test --workspace --locked`). `build.rs` of the application creates `dist/web` when it is missing, because Tauri refuses to compile without it.

`scripts/mutate.mjs --min <n> <files>` splits the files by language. Rust: `cargo mutants` on the diff from the merge base with `origin/main`, limited to the given files, in the packages they belong to; the score is (caught + timeout) / (caught + timeout + missed) from `outcomes.json`. No mutants in the diff counts as a pass; a missing result file or a failed baseline counts as a failure. TypeScript: Stryker with its own `break` threshold; the script refuses to run when `--min` is higher than that threshold. `--whole-file` drops the diff filter, for a single file. Survivors are printed with file and line, so that the gate can check the critical paths. `stryker.config.json` only gains `target` in `ignorePatterns`, because Stryker would otherwise copy the build directory of Cargo.

Values for `.tg/config.yaml`, entered with `/tg:setup update`:

| Key | Value |
| --- | --- |
| `project.stack` | TypeScript, Vue 3 + Vite, Rust, Tauri 2, Vitest, Playwright, npm, cargo |
| `commands.format` | `cargo fmt --all` |
| `commands.lint` | `npm run lint:rust` |
| `commands.test` | `npm test && npm run test:rust` |
| `commands.full` | `npm run typecheck && npm run lint:rust && npm test && npm run test:rust && npm run test:e2e` |
| `commands.extra_fast` | `rust: cargo test --workspace --locked` |
| `mutation.tool` | `other` |
| `mutation.command` | `node scripts/mutate.mjs --min {min} {files}` |
| `mutation.single` | `node scripts/mutate.mjs --min 80 --whole-file {file}` |
| `mutation.source_globs` | `src/*.ts`, `crates/*/src/*.rs`, `src-tauri/src/*.rs` |
| `mutation.exclude` | the present entries, and those from open question 4 |
| `mutation.critical_paths` | `src/core/**`, `crates/core/src/paths.rs`, `crates/test-server/src/security.rs` |
| `qa.start` | `npm run build:http && cargo build -p docsreview-test-server && node tests/e2e/prepare.mjs preview && DOCSREVIEW_TOKEN=qa DOCSREVIEW_DATA_DIR=.tg/local/qa-data target/debug/docsreview-test-server --web-dir dist/web-http --port 4477` |
| `qa.url` | `http://127.0.0.1:4477/?token=qa` |
| `qa.required_when` | `src/web/**`, `crates/**`, `src-tauri/**` |
| `review.checklist` | the security entry becomes: "the application opens no port; the test server checks token and Host on every API route; the web view passes project ids, never directories; no file access outside the project" |
| `review.test_kinds` | the server entry becomes: "Rust core -> test in `crates/core/tests`; HTTP -> `crates/test-server/tests`; Tauri commands -> `src-tauri/tests`" |
| `review.high_effort_paths` | `src/core/**`, `crates/core/src/**`, `crates/test-server/src/security.rs`, `src-tauri/capabilities/**` |
| `protected_paths` | the present entries, `scripts/mutate.mjs`, `src-tauri/capabilities/**` |

### D12. Red tests in Rust need signatures

A Rust test file does not compile without the functions it calls, so all tests would fail for the same meaningless reason. Task 1.1 therefore creates a skeleton that only compiles: manifests, types and functions with `todo!()` bodies. It contains no behaviour.

### D13. The demo recording is deleted

`scripts/record-demo.mjs` drives the CLI and comments, and `docs/demo.gif` shows a UI that no longer exists. See open question 5.

## Risks / Trade-offs

- [The Rust crate and npm `ignore` may differ on rare patterns] → All cases of `scanner.test.ts` are ported and the known differences have their own scenarios.
- [A mistake in permissions or command names passes Playwright] → The contract test of D8 and the manual checks.
- [The mock runtime of Tauri may not enforce capabilities like a real window] → A test checks the capability file itself, and a manual check covers the real window.
- [Two running copies of the application, possible on Windows and Linux, can overwrite each other's changes] → Every change reads the file first, so the window is short. A single-instance plugin would be a new dependency and fits DR-8.
- [`canonicalize` returns `\\?\` paths on Windows] → Accepted until Windows is supported in DR-8.
- [The first Rust build takes minutes, and so do cargo-mutants runs in `src-tauri`] → The logic lives in `docsreview-core`, which builds quickly; the mutation run covers changed lines only.
- [Until DR-5 the main branch cannot be used for reviewing with comments] → The README points to the tag of the CLI version.

## Migration Plan

1. The owner tags the last commit of `main` that contains the CLI. It can be done before or after the merge, because the commit does not change.
2. The change is merged as a whole. Users of the CLI stay on the tag; no data is migrated.
3. Rollback is a revert of the merge. `~/.docsreview` is untouched, so the old version works at once.

## Open Questions

The artifacts assume the recommended option of each question. A different answer changes the places named in it.

1. **New top-level directories.** The workspace adds `src-tauri/` and `crates/`. A) both, with `Cargo.toml` in the repository root; B) everything inside `src-tauri/`. Recommended: A, because the core and the test server are not parts of the Tauri application. B changes only paths in D1, D11 and the tasks.
2. **A project whose directory is gone.** A) it stays on the list and opening it shows an error with the path; B) it disappears from the list. Recommended: A, because a disconnected disk must not lose a project. Affects two scenarios of `project-list`.
3. **Order of the project list.** A) order of adding; B) alphabetical; C) last used first. Recommended: A, because entries of a permanent panel should not move. Affects the requirement "Project list panel".
4. **Exclusions from mutation testing.** Proposed: `src/web/strings.ts` (labels only), `build.rs`, the `main.rs` files and the function that opens the picker. They would otherwise lower the score without a way to test them meaningfully. A) accept; B) no exclusions, and the 80% threshold has to absorb them. Recommended: A. `state.ts` and the transports stay in scope.
5. **Demo recording.** A) delete the script and the GIF now and record a new demo when comments are back; B) rewrite the script now to record the preview. Recommended: A.
