# DocsReview

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A local desktop application for reviewing Markdown files written for and by AI agents (skills, documentation, ADRs, specifications). It keeps a list of your projects and shows the raw Markdown next to the rendered version.

Commenting on lines, and handing the comments back to the agent, will return in a later version. Until then you can use the [command-line version](#command-line-version).

## Requirements

There are no installers yet, so you build the application from source. It is checked on macOS only.

- Node.js 22.12 or newer.
- A stable Rust toolchain, installed with [rustup](https://rustup.rs/).
- The [system dependencies of Tauri](https://v2.tauri.app/start/prerequisites/); on macOS these are the Xcode Command Line Tools.

## Build and start

```sh
npm ci
npm run app:build
```

The application is created as `target/release/bundle/macos/DocsReview.app`. Start it from Finder; it needs neither a terminal nor Node.js. The first build takes several minutes.

## Projects

A project is one working directory. Click "Add project" and choose the directory in the system dialog. Adding a directory that is already on the list opens the existing project. The last opened project is opened again after a restart.

## Which files are shown

The application shows `.md` files that git does not ignore. The "Show ignored" toggle above the tree reveals the rest and is remembered for each project. The `.git` and `node_modules` directories are always skipped, and so are symbolic links. A file larger than 1 MB is shown as raw text only.

The window follows the disk for the active project. When `.md` files or directories are added, changed, deleted, renamed or moved, or a `.gitignore` in the project changes, a refresh reads the list of files and the open file again, keeping the scroll position. Changes in `.git`, `node_modules` and the application data directory are skipped, and so are changes of a `.gitignore` above the project: open the project again to apply them. This is checked on macOS; on Linux and Windows it may work less reliably. When changes cannot be watched, the window says so.

## Where data is stored

The list of projects is in `projects.json` in the application data directory, on macOS `~/Library/Application Support/pl.tweetgeek.docsreview/`. The font size and the collapsed directories are kept by the web view. Your projects are never modified.

Data of the command-line version in `~/.docsreview/` is neither read nor changed.

## Command-line version

The last version with the `docsreview` command and with comments is available under the git tag `v0.1.0`. In a separate clone:

```sh
git checkout v0.1.0
npm install
npm run build
npm link
```

Its README, at the same tag, describes how to use it.

## Development

```sh
npm run app:dev        # the application with live reload of the UI
npm run typecheck
npm run lint:rust      # cargo fmt --check and clippy
npm test               # Vitest
npm run test:rust      # cargo test
npm run test:e2e       # builds the test UI and the test server, then runs Playwright
```

Before the first end-to-end run: `npx playwright install chromium`.

`src/web` is the UI, `src-tauri` the application, and `crates/core` the logic of projects and files. `src/core` holds the comment logic that a later version builds on.

### Test mode

Playwright cannot drive the application window, so `crates/test-server` serves the same UI and logic over HTTP on `127.0.0.1`. It is for tests only and is not part of the application.

```sh
npm run build:http
cargo build -p docsreview-test-server
DOCSREVIEW_TOKEN=dev DOCSREVIEW_DATA_DIR=.tg/local/dev-data target/debug/docsreview-test-server --web-dir dist/web-http --port 4478
```

Then open `http://127.0.0.1:4478/?token=dev`.

### Mutation testing

Rust is mutated with [cargo-mutants](https://mutants.rs/) (`cargo install cargo-mutants`), TypeScript with StrykerJS. One script runs both, and each language has to reach the minimum score:

```sh
node scripts/mutate.mjs --min 80 crates/core/src/paths.rs src/web/lib/tree.ts
```

For Rust only the lines changed since `origin/main` are mutated; add `--whole-file` to mutate everything.

The glossary is in `CONTEXT.md`.

## License

[MIT](LICENSE)
