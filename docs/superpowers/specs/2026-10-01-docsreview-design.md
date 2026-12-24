# DocsReview: design (spec)

Date: 2026-10-01
Status: awaiting approval

The glossary is in [`CONTEXT.md`](../../../CONTEXT.md). The decision about rounds is described in [ADR 0001](../../adr/0001-round-defined-by-handoff.md).

## 1. Goal

DocsReview is a local tool for reviewing Markdown files written for or by AI agents (skills, documentation, ADRs, specifications). The reviewer views the raw markdown next to the rendered version, adds comments to lines, and copies the generated output, which they paste to the agent for fixing. After the fixes, the reviewer comes back, sees what the agent changed, and resolves comments.

**User:** one person working locally. The tool should be easy to share with others as an npm package, but it has no accounts and no comment sharing.

**Success criterion:** one command in the project directory opens the browser; the reviewer browses `.md` files, comments in both panes, copies the output in the format `### {path}:{line} > {text}`, and after the agent's fixes sees the changes from that round across all files and resolves comments.

## 2. Decisions

| Topic | Decision |
|---|---|
| Architecture | Local Node server + Vue 3 frontend in the browser, one npm package |
| Launch | `npx docsreview [directory]`, current directory by default |
| Review | One review per working directory (`root`); paths are always relative to it |
| Round | Explicit; defined by the handoff, i.e. clicking "Copy". Only the last handoff is remembered |
| Round scope | All review files, including those without comments |
| Comment statuses | Open / resolved; only the reviewer resolves |
| Change view | Changed-line markers in the RAW and RENDER panes, no separate diff mode |
| Comments in RENDER | On prose, for the whole block; in a code block, for a single line |
| File scope | `.md` files not ignored by git; "Show ignored" toggle |
| State location | `~/.docsreview/`, separate for each working directory |
| Output window | A separate "Comments" view (tab in the header) |
| Reviewed files | Read-only; the tool never modifies them |
| Interface language | English; texts in one module, no i18n library |

Usage rule following from the definition of a review: DocsReview is launched in the same directory the agent works in, so that the paths in the output are valid for it.

## 3. Architecture

### 3.1 Launch

```
npx docsreview [directory] [--port <n>] [--no-open]
```

- With no argument, the working directory is the current directory.
- The server listens only on `127.0.0.1`. The default port is 4477; if it is taken, the server picks the next free one.
- After starting, the server prints the full address (with the token) and opens it in the default browser, unless `--no-open` is given.
- If the directory does not exist or cannot be read, the process exits with an error message and code 1.
- Node 20 or newer is required.

### 3.2 System parts

One npm package in TypeScript:

```
src/
  core/        logic with no disk or network access
    types.ts
    anchors.ts     mapping lines between a snapshot and the current content
    output.ts      output generation
    handoff.ts     handoff: re-anchoring comments and a new reference point
  server/
    cli.ts         argument parsing, startup, opening the browser
    app.ts         HTTP routes (hono) and SSE
    security.ts    token and Host header check, path validation
    scanner.ts     searching for .md files
    ignore.ts      ignore rules from .gitignore files
    watcher.ts     watching for changes (chokidar)
    store.ts       reading and atomic writing of state.json, recent.json
    snapshots.ts   writing, reading and cleaning up snapshots
  web/
    main.ts, App.vue
    api.ts         REST and SSE client
    strings.ts     interface texts
    lib/
      render.ts        markdown-it with source line attributes
      frontmatter.ts   frontmatter detection and splitting
      scrollSync.ts    pane scroll synchronization
    components/
      FileTree.vue, RawPane.vue, RenderPane.vue,
      CommentThread.vue, CommentForm.vue,
      CommentsView.vue, DirPicker.vue
tests/
```

- The **server** is the source of truth: it scans the directory, reads files, watches for changes, saves state, and computes the current positions of comments.
- **The server keeps no review state in memory.** Every operation reads `state.json` from disk, and changes are written atomically. Because of this, two instances started on the same working directory do not overwrite each other's comments.
- The **frontend** is built by Vite into static files bundled with the package and served by the same server. Application state is held by Vue composables; no Pinia and no vue-router. The selected tab and file are stored in the URL hash so they survive a refresh.
- **`core`** imports nothing from `server` or `web` and is tested with plain data.

### 3.3 Libraries

| Library | Purpose |
|---|---|
| `hono`, `@hono/node-server` | HTTP server |
| `chokidar` | file watching |
| `ignore` | matching paths against `.gitignore` patterns |
| `open` | opening the browser |
| `diff` | line comparison (`diffArrays`) |
| `vue`, `vite` | frontend |
| `markdown-it` | rendering with a source line map |
| `vitest`, `@playwright/test` | tests |

### 3.4 File scope

- Files with the `.md` extension (case-insensitive) located in the working directory, searched recursively, belong to the review.
- The `.git` and `node_modules` directories are always skipped.
- Symbolic links are not followed.
- Paths in the API and in the state are relative to the working directory, with `/` as the separator.

**Ignored files**
- A file is ignored if it matches patterns from `.gitignore` files located in the working directory, in its subdirectories, or in parent directories up to the repository root (the directory containing `.git`). The global git configuration and `.git/info/exclude` are not taken into account. Git is not invoked.
- If the working directory is not inside a repository, only `.gitignore` files in it and in its subdirectories count.
- The review has a `showIgnored` setting (off by default), controlled by the "Show ignored" toggle.
- A **visible file** is a file that is not ignored, an ignored file while `showIgnored` is on, or any file that has at least one comment. Only visible files appear in the file tree.
- While `showIgnored` is off, the scanner does not enter ignored directories; it adds files with comments based on the paths stored in the state.

### 3.5 Security

- At startup the server generates a random token. The address opened in the browser contains `?token=…`.
- Every `/api/*` request requires the header `Authorization: Bearer <token>`. The exception is the SSE stream, which accepts the token in a query parameter because `EventSource` cannot set headers. A missing or wrong token yields 401.
- The server rejects (403) requests whose `Host` header is other than `127.0.0.1:<port>` or `localhost:<port>`.
- The frontend's static files are served without a token.
- Content can be read only for `.md` files whose real path (after `realpath`) lies inside the working directory. Other requests yield 403.
- The directory browser returns only subdirectory names, never file contents.
- markdown-it runs with `html: false`: HTML and XML tags from reviewed files are shown as text, not executed.

## 4. API

All responses are JSON. Line numbers are 1-based.

| Method and path | Action |
|---|---|
| `GET /api/session` | Returns `{ root, recent, showIgnored, lastHandoffAt }` |
| `POST /api/root` `{ path }` | Changes the working directory; restarts the scanner and the watcher. 400 if the directory does not exist or is unreadable (the previous directory stays) |
| `GET /api/dirs?path=` | Returns the subdirectories of the given path and the parent path; without `path` it starts from the home directory |
| `PATCH /api/review` `{ showIgnored }` | Changes the review setting |
| `GET /api/files` | Returns the visible files; for each `{ path, openComments, ignored, roundStatus }` |
| `GET /api/file?path=` | Returns the file view (below) |
| `POST /api/comments` `{ file, line, text, contentHash }` | Adds a comment. 409 if `contentHash` does not match the file's current content |
| `PATCH /api/comments/:id` `{ text?, status?, checked? }` | Edits the text, changes the status, or confirms the comment as still valid (`checked: true`) |
| `DELETE /api/comments/:id` | Deletes a comment |
| `DELETE /api/comments?status=resolved` | Deletes all resolved comments |
| `GET /api/comments` | Returns all comments of the review with current positions and the ready output text |
| `POST /api/handoff` | Performs the handoff (section 6.5). 409 if there are no open comments on existing files |
| `GET /api/events?token=` | SSE; events `files-changed` (list of paths) and `review-changed` |

`roundStatus` has the value `unchanged`, `changed` or `new` (section 6.4).

**File view (`GET /api/file`):**

```json
{
  "path": "docs/adr/0001-storage.md",
  "content": "…",
  "contentHash": "<sha256>",
  "tooLarge": false,
  "roundStatus": "changed",
  "changedLines": [13],
  "comments": [
    {
      "id": "…", "text": "give the npx command", "status": "open",
      "createdAt": "…", "resolvedAt": null,
      "currentLine": 13, "lineChanged": true,
      "previousLineText": "Run `npm start`",
      "handedOff": true, "needsCheck": true
    }
  ]
}
```

`GET /api/comments` returns comments in the same shape, extended with `file` and `fileMissing`.

For files over 1 MB, `tooLarge` is `true`, and the frontend shows only the RAW pane with a note explaining why there is no rendering.

**Events**
- The watcher collects add, change and delete events for `.md` files and changes to `.gitignore` files, groups them in a 100 ms window, and sends a single `files-changed` event.
- The server also watches the current review's `state.json` and sends `review-changed` after each change to it, including one made by another instance.
- After each of these events the frontend re-fetches the file list, and if the change concerns the open file or the "Comments" view, also their data.

## 5. Interface

The header contains: the tool name, the tabs **Files** and **Comments (N)**, the working directory path, and the "Change directory" button. N is the number of open comments on existing files across the whole review.

### 5.1 Changing the directory

"Change directory" opens a window with a list of recently used directories ("Recent") and a directory browser ("Browse") handled by the server (entering a subdirectory, going up, "Choose this directory"). After a choice, the tool loads the review of that directory.

### 5.2 The "Files" view

Three columns: file tree, RAW pane, RENDER pane.

**File tree**
- Contains only visible files (section 3.4), laid out by directory.
- Above the tree is the "Show ignored" toggle.
- Ignored files are greyed out. Ignored directories are collapsed by default. Directory collapsing is remembered in the browser's `localStorage`.
- Next to a file: the count of open comments and a "changed" or "new" marker according to `roundStatus`.
- When the working directory contains no visible files, an empty state with a "Change directory" button is shown instead of the columns.

**RAW pane**
- Each line of the file is a row with a number.
- Hovering over a line shows a "+". Clicking it opens a text field under the line. `Cmd/Ctrl+Enter` saves, `Esc` cancels. An empty comment is not saved.
- Lines from `changedLines` have a highlight and a bar in the margin.

**RENDER pane**
- Markdown rendered by markdown-it. Each block has `data-line-start` and `data-line-end` attributes with the range of source lines.
- Blocks that can be commented on: heading, paragraph, list item, table row, quote, HTML block shown as text, horizontal rule, and a single line of a code block. With nesting, the "+" applies to the innermost block.
- **Prose:** the comment applies to the whole block and is anchored to its first source line.
- **Code block:** each code line is a separate block with its own source line number. The lines with the opening and closing ```` ``` ```` are not commentable in RENDER.
- A block is marked as changed if its range contains any line from `changedLines`.
- **Frontmatter:** if the file starts with a `---` … `---` block, RENDER shows it as a key-value table. A table row corresponds to a line that starts a top-level key; continuation lines belong to the previous key. The split is line-based, with no YAML parser. If the block has no closing `---`, the file is rendered entirely as ordinary markdown.

**Comments in the panes**
- The same comment is visible under its line in RAW and under the block whose range contains that line in RENDER.
- A comment shows its status, text and actions: "Edit", "Delete", "Resolve" (for open ones) or "Reopen" (for resolved ones).
- Markers: "handed off" (when `handedOff`), "line changed" with a "was: {previousLineText}" row (when `lineChanged`), "Needs check" with the "Still valid" action (when `needsCheck`).
- Resolved comments are hidden by default; the "Show resolved" toggle above the panes reveals them.

**Scrolling**
- The panes are synchronized by source lines: the first visible line in the pane being scrolled determines the position of the other. The synchronization ignores scroll events that it triggered itself.

### 5.3 The "Comments" view

Two columns.

**Left: comment list**
- All comments of the review, with a filter: "Open" (default) / "Resolved" / "All".
- At the top is the "Needs check" group with comments that have `needsCheck`. Below it, the remaining comments grouped by file.
- A row shows `{path}:{current line}`, the text, the status and markers: "handed off", "line changed", "file missing".
- Clicking a row switches to the "Files" view, opens the file and scrolls to the line. For a comment on a nonexistent file, clicking does nothing.
- Actions on a row: "Resolve" / "Reopen", "Delete", and for comments to check also "Still valid". Above the list: "Delete resolved".

**Right: output and handoff**
- A read-only field with the output and the "Copy" button.
- When there are no open comments on existing files, the field shows "No open comments" and "Copy" is disabled.
- Clicking "Copy":
  1. If there are comments to check, the question "{n} comments from the previous round have a changed line. Copy anyway?" appears with the buttons "Show them" (closes the question and scrolls to the "Needs check" group) and "Copy".
  2. The frontend copies the displayed output to the clipboard.
  3. If copying succeeded, the frontend calls `POST /api/handoff` and shows the message "Copied. A new round has started."
  4. If copying failed, the handoff is not performed and the interface shows an error.
- The handoff is only the click on "Copy". Manually selecting and copying text from the field does not start a round.

### 5.4 Output format

- All open comments on existing files go into the output.
- Order: file path (character-by-character comparison), then current line number, then creation date.
- Each comment has the form:

  ```
  ### {path}:{line} > {text}
  ```

- The path is relative to the working directory. The line number is the comment's current position (section 6.3).
- The text is inserted without square brackets. If it has several lines, the first goes after `> ` and the following ones are appended below unchanged.
- Comments are separated by one blank line. The output has no trailing blank line.
- The output contains no round or repeat markers. If the agent's fix misses the mark, the reviewer edits the comment text.

Example:

```
### .claude/skills/deploy/SKILL.md:13 > give the npx command

### docs/adr/0001-storage.md:8 > justify the choice
```

## 6. Data model and rounds

### 6.1 State files

```
~/.docsreview/
  recent.json                         recently used directories (max 10)
  reviews/
    <directory-name>-<hash>/          hash = first 12 characters of the sha256 of the absolute path
      state.json
      snapshots/
        <sha256 of content>.md
```

- Writing `state.json` and `recent.json` is atomic: write to a temporary file and rename.
- Snapshots are deduplicated by content hash. After every handoff and every comment deletion, the server deletes snapshots that are referenced by neither any comment nor the last handoff.

### 6.2 `state.json`

```json
{
  "version": 1,
  "root": "/Users/x/Projects/my-agent",
  "showIgnored": false,
  "handoff": {
    "at": "2026-10-01T12:30:00.000Z",
    "showIgnored": false,
    "files": {
      "docs/adr/0001-storage.md": "<sha256 of content at handoff time>",
      "README.md": "<sha256>"
    }
  },
  "comments": [
    {
      "id": "<uuid>",
      "file": "docs/adr/0001-storage.md",
      "text": "justify the choice",
      "status": "open",
      "createdAt": "2026-10-01T12:00:00.000Z",
      "resolvedAt": null,
      "handedOffAt": "2026-10-01T12:30:00.000Z",
      "checkedAt": null,
      "anchor": {
        "snapshot": "<sha256 of file content>",
        "line": 8,
        "lineText": "We choose SQLite."
      }
    }
  ]
}
```

- `handoff` is `null` until the first handoff.
- `status` is `open` or `resolved`.
- The **anchor (`anchor`)** is the comment's reference point: a snapshot of the file, a line number in that snapshot, and the text of that line. It is created when the comment is added and replaced only at handoff (section 6.5). Editing the text and changing the status do not touch it.

**Computed properties** (not stored):

| Property | Definition |
|---|---|
| `handedOff` | the comment is open and `handedOffAt` equals `handoff.at` |
| `lineChanged` | the result of mapping the anchor onto the file's current content (section 6.3) |
| `previousLineText` | `anchor.lineText` |
| `needsCheck` | `handedOff` and `lineChanged`, and `checkedAt` is `null` |
| `fileMissing` | the comment's file does not exist on disk |

`checkedAt` is set when the comment text is edited and on the "Still valid" action, and reset at handoff.

### 6.3 A comment's current position

The `core/anchors.ts` module takes the snapshot's lines, the current content's lines and the line number in the snapshot, and returns `{ currentLine, lineChanged }`. Files are split into lines on `\n`; a trailing `\r` is removed, and a final newline does not create an extra empty line.

The comparison is done by `diffArrays` on arrays of lines. Rules:

1. **The line lies in an unchanged chunk:** `currentLine` is its new position, `lineChanged = false`.
2. **The line lies in a removed chunk that is immediately followed by an added chunk (a replacement):** `currentLine` is the line of the added chunk with the same offset as the line in the removed chunk, capped at the last line of the added chunk. `lineChanged = true`.
3. **The line lies in a removed chunk with no following addition:** `currentLine` is the line that now follows the place of the removal; if the end of the file was removed, the last line of the file. `lineChanged = true`.
4. **The file is empty:** `currentLine = 1`, `lineChanged = true`.

If the snapshot and the current content have the same hash, the server skips the comparison.

### 6.4 Changes in a round

The round's reference point is the last handoff. For each visible file:

| `roundStatus` | Condition |
|---|---|
| `unchanged` | There was no handoff; or the file is in `handoff.files` with the same hash; or the file is not in `handoff.files`, is ignored, and `handoff.showIgnored` was off |
| `changed` | The file is in `handoff.files` with a different hash |
| `new` | There was a handoff, the file is not in `handoff.files`, and the file is not ignored or `handoff.showIgnored` was on |

- `changedLines` are the numbers of current lines lying in added chunks relative to the file's snapshot from the handoff. For the statuses `unchanged` and `new` the list is empty.
- Pure deletions have no marker of their own in the panes; they are visible through "line changed" and "was: …" on the comment.
- A file deleted during the round disappears from the tree; its comments are handled according to section 6.7.

### 6.5 Handoff

`POST /api/handoff` performs the following in a single atomic state write:

1. Read the current content of all visible files and save their snapshots.
2. For each open comment on an existing file: compute the current position (section 6.3) and replace the anchor with a new one: a snapshot of the current content, the current line number, the current text of that line. Set `handedOffAt` to the handoff time and `checkedAt` to `null`.
3. Write `handoff`: the time, the current `showIgnored`, and a `path → hash` map of all visible files.
4. Clean up unused snapshots.

Resolved comments and comments on nonexistent files are not changed.

The logic of steps 2 and 3 is in `core/handoff.ts` as a function with no disk access: it receives the state and the current file contents and returns the new state.

### 6.6 Round flow

1. The reviewer adds comments. Each gets an anchor with a snapshot of the file's current content.
2. The reviewer clicks "Copy" in the "Comments" view and pastes the output to the agent. This is the handoff: a new round starts.
3. The agent changes files. The watcher sends `files-changed`, and the frontend refreshes the data.
4. The tree marks files changed and new in this round, including those without comments. In changed files, lines are highlighted in both panes.
5. Comments move to their current positions. Those whose line changed in this round show "line changed", "was: …" (the text from the time of handoff) and need a check.
6. The reviewer assesses each comment to check: resolves it, edits its text (describing what still does not fit), or marks it as still valid.
7. The reviewer can add new comments. The next click on "Copy" starts the next round with an output containing all open comments.

A reopened comment keeps its anchor and `handedOffAt`. It is "handed off" only if it was part of the last handoff.

### 6.7 Edge cases

- **File deleted or moved:** the comments stay in the state. In the "Comments" view they have the "file missing" marker, do not go into the output and do not count toward the tab counter. They can be resolved or deleted. If the file returns at the same path, the comments are active again.
- **File changed between displaying and saving a comment:** the server responds 409. The frontend refreshes the file view, leaves the field open with the typed text, and shows a message that the file changed and the line must be confirmed.
- **Missing snapshot** (deleted manually from disk): the comment stays at the anchor's line number, capped at the file length, with `lineChanged = true`. A file whose handoff snapshot is missing has `roundStatus` computed from the hash, but empty `changedLines`.
- **"Copy" again before reviewing the fixes:** starts a new round, so the highlights of unreviewed changes disappear. This is a deliberate cost (ADR 0001); the question about comments to check partly guards against it.

## 7. Error handling

| Situation | Behavior |
|---|---|
| Starting directory does not exist or no permission | Message in the terminal, exit code 1 |
| Changing the directory in the UI to a nonexistent or unreadable one | Message in the picker window; the previous directory stays |
| No visible files | Empty state with a "Change directory" button |
| `state.json` is not valid JSON or has an unknown version | The server renames it to `state.json.broken-<date>`, starts with an empty state, and returns a warning shown in the UI |
| Lost connection to the server | "No connection" banner, automatic SSE retry; adding and editing comments and "Copy" are blocked until the connection returns |
| File larger than 1 MB | RAW pane only, with a note that there is no rendering |
| Port taken | Next free port |
| State write error (e.g. no space) | 500 response; the frontend shows a message and does not change the view |
| Copying to the clipboard failed | Error message; the handoff is not performed |
| Unreadable `.gitignore` file | The file is skipped, the remaining rules work |

## 8. Tests

**Unit (Vitest)**
- `core/anchors.ts`: unchanged line, line moved down and up, changed line, line removed in the middle and at the end of the file, replacing many lines with fewer lines, empty file, identical content, `\r\n` line endings.
- `core/output.ts`: sorting, multi-line comment, skipping resolved comments and comments on nonexistent files, no comments.
- `core/handoff.ts`: re-anchoring to the current line and text, setting `handedOffAt` and resetting `checkedAt`, skipping resolved comments and comments on nonexistent files, the handoff file map.
- Computed properties: `handedOff` after a subsequent handoff and after reopening, `needsCheck` before and after editing and after "Still valid", `roundStatus` for a changed, new and ignored file and when there is no handoff.
- `web/lib/render.ts`: line ranges for a heading, paragraph, nested list, table and quote; separate lines in a fenced and an indented code block; HTML tags shown as text.
- `web/lib/frontmatter.ts`: valid frontmatter, multi-line values, missing closing `---`, file without frontmatter.
- `server/scanner.ts` and `server/ignore.ts`: skipping `.git` and `node_modules`, including `.claude`, not following symlinks, patterns from `.gitignore` in the working directory, in a subdirectory and in the repository's parent directory, an ignored file with a comment is visible.

**Server integration (Vitest, temporary directory, `~/.docsreview` redirected to a temporary directory)**
- Full round: comment, handoff, file change on disk, checking `currentLine`, `lineChanged`, `previousLineText`, `needsCheck`, `changedLines` and `roundStatus`.
- A file without comments changed after the handoff has `roundStatus: changed`; a file created after the handoff has `new`.
- Second handoff: `previousLineText` shows the content from the previous handoff, not from when the comment was added.
- 409 on a mismatched `contentHash` and on a handoff with no open comments.
- 401 without a token, 403 on a foreign `Host` header, 403 on a path outside the working directory and on a non-`.md` file.
- A corrupted `state.json` is set aside and the server starts with an empty state.
- Cleanup of unused snapshots after a comment deletion and after a handoff.
- Two application instances on the same working directory: a comment added by one is visible in the other and is not lost after a write from the other.

**End-to-end (Playwright)**
- One full-round scenario: a comment in RAW, a comment in RENDER, "Copy" in the "Comments" view and a clipboard check, a file change on disk, checking the "changed" markers in the tree and "Needs check" on the comment, the question on a repeated "Copy", "Resolve", checking that the comment disappeared from the output.

## 9. Out of scope for the MVP

- Editing `.md` files in the tool.
- Comments on a range of lines, commenting on selected text, threads and replies.
- A separate diff mode and round history (only the last handoff is remembered).
- Marking repeats in the output.
- Formats other than `.md` (including `.mdx` and `.mdc`).
- Detecting the repository root as the review's identity, and absolute paths in the output.
- Global git ignore rules and a custom configuration file with patterns.
- Publishing to npm. The package structure (`bin`, built frontend in the package) is ready for it; for now the tool runs locally via `npm link` or `npx <path>`.
- Direct integration with the agent (the agent reading the state instead of pasting the output).
- Syntax highlighting in code blocks by language.
- Interface translations.

## 10. Clarifications from implementation

Decisions made while writing the plan and during implementation. They supplement the earlier sections; where they differ, this section prevails.

- **Node version (to 3.1):** the package requires Node 20.19 or newer, because chokidar 5 and Vite 8 require it. Working on the project requires Node 22.12 or newer (Vitest 5).
- **Working directory identity (to 6.1):** the working directory is resolved to its real path, so the same directory opened through a symbolic link has the same review.
- **Images (to 5.2):** they are not rendered; `![alt](url)` stays in the RENDER pane as text.
- **Links (to 5.2):** a relative link to an `.md` file inside the working directory opens that file in the tool. Anchor links (`#…`) and other relative links do nothing. Only absolute `http`, `https` and `mailto` links open in a new tab, without passing on the referrer.
- **Collapsing ignored directories (to 5.2):** an ignored directory is collapsed by default only when it has no open comments and the tree also contains non-ignored files.
- **Comment draft and a file change (to 6.7):** the draft remembers the file version it was opened against. Saving after the file changed shows a message and creates nothing; only a second save, after checking the line, adds the comment. The typed text of a new comment and of an edited comment survives a refresh of the panes.
- **Directories without read permission (to 7):** they are skipped by the scanner and by the watcher; they do not stop the tool.
- **State directory inside the working directory (to 3.4):** it is skipped by the scanner and the watcher.
- **Empty file (to 5.2):** it has one empty row in the RAW pane with no "+" button.
- **Syntax highlighting (to 5.2):** the RAW pane colors markdown syntax: headings, list and quote markers, horizontal rules, fences and the content of code blocks, inline code, bold, italics, links, angle-bracket markers and frontmatter. The line text does not change, and code in blocks has a single color.
- **Pane width (to 5.2 and 5.3):** the RAW and RENDER panes and the columns of the "Comments" view are at most 900 px each and are centered in the available space; the file tree stays at the left edge.
- **Font size (to 5):** the header has the buttons "A−", the value in percent (clicking returns to 100%) and "A+", with steps of 80, 90, 100, 110, 125, 150, 175 and 200%. The content is scaled: text in the RAW and RENDER panes, comments, the comment list and the output; the header, file tree and toolbars stay unchanged. The pane width limit grows with the font. The setting is remembered in the browser.
