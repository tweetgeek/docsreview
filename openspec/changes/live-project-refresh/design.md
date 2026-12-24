# Design

## Context

See `proposal.md` for the motivation and `specs/` for the behaviour. The facts that shape the approach:

- Nothing in the project can push to the UI today: every transport call is a request with one answer.
- `docsreview_core::App` keeps no active project in memory. The UI knows which project is open.
- The window has one page, but the test server can have several browser tabs, each with its own project.
- `src/web/state.ts` drops late answers with the counters `projectTurn`, `listTurn` and `fileTurn`. `switchTo` clears the view and `openFile` writes the address, so a refresh can use neither for a file that is already open.
- The CLI had live refresh with chokidar (`git show b91a441^:src/server/watcher.ts`): a fixed window of 100 ms, `.git`, `node_modules` and the data directory skipped, only `.md` and `.gitignore` reported.

Checked on 2026-12-24 with small programs outside the repository, on macOS with `notify` 9.0.1:

- One recursive watch starts in about 2 ms and reports a change after about 10 ms.
- A subdirectory with mode 000 does not disturb it. Making the directory readable is reported.
- Renaming or moving a directory reports only the directory, not the files in it.
- Reading files and listing directories reports nothing.
- When the watched directory is deleted, renamed or replaced, the watch keeps working for whatever appears under the same path.
- Non-recursive watches on the directories above the project can be added to the same watcher and report nothing from sibling directories.
- An axum response built from a stream sends its headers at once and is dropped as soon as the client disconnects.

## Goals / Non-Goals

**Goals:**

- One watcher in the core, used by both shells, so that Playwright exercises the code that ships.
- A signal without content: the UI reads the state again through the existing operations, which hold all access rules.

**Non-Goals:**

- Watching projects that are not open, and counters on them.
- Showing what changed: marks, differences, rounds.
- Following a renamed file to its new name.
- Keeping the same text in view when lines are inserted above it. The scroll offset is kept, not the content.
- Verified behaviour on Linux and Windows.
- Reconnecting the stream of the test mode after the server restarts. The application has no connection to lose; in the test mode a page reload is enough.

## Decisions

### Owner decisions (2026-12-24)

- **O1. New dependency `notify`.** The watcher lives in `crates/core` and serves both `src-tauri` and `crates/test-server`.
- **O2. A command and a channel.** The application delivers changes through one of our own commands and `tauri::ipc::Channel`. `src-tauri/capabilities/main.json` gains only `allow-` permissions of our own commands and no `core:event` permission; the list in `tests/release/app.test.ts` changes with it. The test server streams over HTTP, read with `fetch`, so the token stays in the `Authorization` header and the Host check applies.
- **O3. Deleted or renamed open file.** The panes show "The file does not exist.", the file leaves the tree and no other file is opened.
- **O4. macOS is tested and checked by QA.** Linux and Windows are best-effort.

### D1. The core offers one operation: watch a project

`App::watch(id, on_change) -> Result<Watch, Error>`, in a new module `crates/core/src/watch.rs`. When it returns, the watch is running. Dropping `Watch` ends it, and `on_change` is not called for a group that was still open. Errors follow the existing kinds: an unknown project is `not-found`, a missing directory is `invalid` with its path (both from `on_disk`), a failure of the watcher is `internal`.

The signal carries no paths. The UI reads the list and the open file again, which costs one scan and keeps every rule in one place. Sending paths would save little, because any path can change the list, and it would put file names into a new channel.

### D2. One recursive watch, filtered in the core

`notify` watches the project directory recursively, with the event kinds `EventKindMask::CORE` and without following symbolic links. `CORE` leaves out access events; on Linux our own reading would otherwise cause the next refresh. An event counts when its path, relative to the project, has no `.git` or `node_modules` component, is not in the data directory, and at least one of these holds:

- the name is a Markdown name (`is_markdown`) or `.gitignore`;
- the path is a directory now;
- the path is gone, and the event does not say that it was a file. This covers a deleted or renamed directory.

An event with the "rescan" flag always counts, because the system lost details. Errors that arrive later are logged and do not stop the watch.

On macOS the system reports the whole tree and offers no exclusion through `notify`, so `.git` and `node_modules` are dropped by the filter, before a group is opened. What the reviewer can observe is the same as not watching them.

Changes of ignored files count too: such a file can be open or listed with "Show ignored". The scanner decides what is visible.

Alternative: one watch per directory, skipping excluded and unreadable ones. Rejected: `notify` limits the number of separate watches on macOS and rebuilds its stream for each, and it needs code that follows new directories. The recursive watch already passes over unreadable directories.

### D3. `.gitignore` files above the project

The ignore rules read `.gitignore` from the parent of the project up to the repository root. These directories are added to the same watcher, each non-recursively; outside the project only the name `.gitignore` counts. `ignore_rules.rs` gets one function that lists the directories, used by both `above` and the watcher. A directory above that cannot be watched is logged and passed over. This decision depends on open question 1.

### D4. Grouping: 100 ms of silence, at most one second

A thread waits for the first relevant event, then until 100 ms pass without another one or until one second has passed since the first, and calls `on_change` once. The fixed window of the CLI would split a burst longer than 100 ms into several refreshes. A purely resetting window would never end while an agent keeps writing.

The grouping is a function of a channel of events and two durations, without the file system. It is public but hidden from the documentation, so that tests in `crates/core/tests` can use it without depending on the speed of the disk.

### D5. One watch per window or stream

| | Application | Test server |
| --- | --- | --- |
| Start | command `watch_project` `{id, onChange}`, answers `null` | `GET /api/projects/{id}/changes`, headers sent when the watch runs |
| Signal | `Channel<()>`, message `null` | one line feed in the body |
| End | the next `watch_project` replaces the watch | the client disconnects and the body drops the `Watch` |

In the application one slot in the Tauri state holds the current watch; `configure` manages it, so tests need no change to their setup. The command empties the slot first and then fills it. After a page reload the first call of the new page replaces the watch of the old one, so no second command to stop watching is needed.

The body of the response is a small type that implements `Stream` over an unbounded `tokio` channel and owns the `Watch`. Naming that trait needs `futures-core` (open question 2) and `tokio` needs its `sync` feature.

### D6. Transport: `watchProject(id, onChange)`

`Transport` gains `watchProject(id: number, onChange: () => void): Promise<void>`. It resolves when watching has started, and every call replaces the previous watch: after it, the earlier `onChange` is never called again.

- Tauri: calls are sent one after another, each waiting for the previous one to settle. Two commands running at the same time could otherwise finish in the wrong order and leave the watch of the previous project in the slot.
- HTTP: `AbortController` ends the previous stream. Each received chunk calls `onChange` once.

### D7. Refreshing in `state.ts`

- **Order.** After switching the project the UI starts watching, waits for it, and then reads the list. A change in between is either in the list or signalled. The callback is bound to its `projectTurn` and does nothing once that is over.
- **One at a time.** A signal during a refresh is remembered, and one more refresh follows. Without this, each refresh would discard the list of the one before, and in a large project under continuous writing no list would ever be shown. This is a small function in `src/web/lib/`, with one instance per watch, so a slow refresh of the previous project does not hold up the new one.
- **The list.** A refresh uses `loadFiles`, which now also clears `treeError` when the list arrives. When the directory is gone, the error replaces the tree as it does today.
- **The open file.** It is read again without clearing the view first, so nothing flickers. The view is replaced only when the content or the size limit differs, which keeps the selection. The address does not change. If nothing is open, the first file opens the way it does after opening a project, replacing the history entry (open question 3).
- **Scroll position.** Raw rows are updated in place and the Render pane replaces its content inside the same scrolling element, so the browser keeps both offsets. No code is added for it; an end-to-end test protects it. Aligning the panes after each refresh was rejected, because it could move the text under the eyes of the reviewer although nothing near it changed.

### D8. Messages

- `FilesView.vue` checks `fileError` before the empty list. Today a project whose only file was deleted would say "No .md files in this directory.", which contradicts O3. `file-tree`, scenario "Nothing to show", is changed to match.
- When watching fails to start but the list can be read, the existing error banner says "Changes on disk will not appear by themselves. Open the project again to read them." A silent failure would let the reviewer trust an outdated window. When the directory is missing, only the error about the directory is shown.

### D9. Vocabulary

`CONTEXT.md` gets "Refresh" (`refresh`): reading the list of files and the open file again after they changed on disk. It avoids "reload", which means the page, and has nothing to do with "Round".

### D10. Protected files

| File | Change | Status |
| --- | --- | --- |
| `src-tauri/capabilities/main.json` | one line, `"allow-watch-project"` | approved, O2 |

No other file from `protected_paths` changes. `playwright.config.ts` stays as it is, because the new end-to-end tests go into the existing spec files. `src-tauri/permissions/autogenerated/watch_project.toml` is generated by the build and committed like the others; it is not protected.

## Risks / Trade-offs

- [`notify` 9.0.1 is five days old] → `Cargo.lock` pins it, all use is in one module, and the tests run against the real file system.
- [A refresh scans the whole project, also after changes in ignored directories such as build output] → Only Markdown names, `.gitignore` and directories count, at most one refresh starts per second under continuous writing, and refreshes do not overlap.
- [Tests with the real file system depend on timing] → Grouping is tested without the disk. The other tests wait for a signal with a generous limit and first drain signals of their own setup. "No signal" is always followed by a change that must give one.
- [On Linux and Windows the watch ends when the project directory itself is deleted] → Opening the project again starts a new one. Best-effort by O4.
- [On Linux a large `node_modules` uses up the system limit of watches] → Watching fails to start and the banner of D8 appears. Best-effort by O4.
- [`git init` in a project, or above it, changes the repository root without a signal] → The next refresh or opening the project again applies the new rules.
- [Text inserted above the visible part moves the text in view] → Accepted, see Non-Goals.
- [Playwright does not see the channel of the real window] → `src-tauri/tests` receives channel messages through the interceptor of Tauri, and a manual check covers the window.

## Migration Plan

No stored data changes. Rollback is a revert of the merge.

## Open Questions

The artifacts are written for the recommended answers. Each entry says what changes otherwise. All three need an answer before the approval.

1. **Should a change of a `.gitignore` above the project refresh the tree?** It matters when the project is a subdirectory of a repository, for example `docs`, because the rules of the repository root apply to it.
   - A) Yes (recommended): the tree always matches the rules. The cost is one light watch per directory between the project and the repository root.
   - B) No: only `.gitignore` files in the project count, and after a change above it the tree is outdated until the next refresh. Remove D3, scenario "A .gitignore above the project", and tasks 1.5 and 2.3.
2. **May the test server depend directly on `futures-core`?** It is already in `Cargo.lock` through axum, so nothing new is downloaded, and it does not reach the application.
   - A) Yes (recommended).
   - B) No: the stream becomes a request that waits for the next change and is repeated. The server then has to keep watches between requests, and O2 (streaming) changes. Revise D5, D6, the `test-http-mode` delta and tasks 1.7, 1.10 and 2.5.
3. **Should the first file that appears in an empty project open by itself?** O3 rules out switching away from a deleted file, but here nothing is open.
   - A) Yes (recommended): the same as opening a project, and nothing the reviewer reads is replaced.
   - B) No: the tree shows the file and the window asks to select one. Change the scenario "The first file of an empty project", D7 and tasks 1.12, 1.15 and 3.2.
