# Proposal

Kaneo: DR-3 · Refresh the open project after changes on disk

## Why

The reviewer reads files while an agent is changing them. Since the move to the desktop application (DR-2) the window shows the state from the moment a file or a project was opened, so the reviewer can comment on text that no longer exists. Comments and rounds (DR-5) need a window that follows the disk.

## What Changes

- The window follows the open project. A changed `.md` file is shown again in the Raw and Render panes. Added, deleted and renamed files change the tree, and so does an edited `.gitignore` in the project.
- Quick changes are grouped into one refresh. Continuous writing still refreshes the window about once per second.
- When the open file is deleted or renamed, the panes say "The file does not exist." No other file is opened in its place. A refresh never opens a file by itself, also not the first one of an empty project.
- A refresh keeps the reading position, the collapsed directories and the browser history.
- Only the open project is watched. `.git`, `node_modules` and the data of the application never cause a refresh. A subdirectory that cannot be read does not stop the rest.
- When changes cannot be watched, a banner says so and the application works as it does today.

Not included: watching projects that are not open (the counters task) and marking what changed within a round.

## Capabilities

### New Capabilities

- `live-refresh`: keeping the open file and the file tree of the active project in step with the disk.

### Modified Capabilities

- `file-tree`: the "Nothing to show" message gives way to the message about a deleted open file.
- `test-http-mode`: the test server streams changes of a project under the same token and Host checks.

## Impact

- **Rust**: a watcher in `crates/core`; one new command in `src-tauri`; one new route in `crates/test-server`.
- **UI**: `src/web/state.ts`, `src/web/transport/`, `FilesView.vue`, `strings.ts`.
- **Dependencies added**: `notify` in `crates/core` (approved); `futures-core` in `crates/test-server` only (approved).
- **Protected files changed**: `src-tauri/capabilities/main.json` gains `allow-watch-project` (approved).
- **Documentation**: `README.md`, `CONTEXT.md`.
- **Platforms**: tested on macOS. Linux and Windows are best-effort.
