# DocsReview Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build DocsReview: a local tool started with a single command, in which a reviewer views `.md` files as raw text and rendered output side by side, comments on lines, copies the output for an agent, and after fixes sees the changes from the current round.

**Architecture:** A single npm package in TypeScript. A Node server (Hono) listens on `127.0.0.1`, scans the working directory (`root`), reads files, watches for changes and keeps review state in `~/.docsreview/`; it does not cache state in memory. Domain logic (line mapping, derived properties, output, handoff) lives in `src/core` as pure functions. The Vue 3 frontend is built by Vite into static files served by the same server and refreshes on SSE events.

**Tech Stack:** Node ≥ 20.19, TypeScript 6, Hono + @hono/node-server, chokidar, ignore, diff, open, Vue 3, Vite 8, markdown-it 15, Vitest 5, Playwright.

**Spec:** `docs/superpowers/specs/2026-10-01-docsreview-design.md`. Glossary: `CONTEXT.md`. Decision on rounds: `docs/adr/0001-round-defined-by-handoff.md`.

## Global Constraints

- The package requires Node `>=20.19.0` (the spec says "Node 20 or newer"; chokidar 5 and Vite 8 require at least 20.19). Working on the project requires Node 22.12 or newer, because Vitest 5 requires it.
- TypeScript is pinned to `^6.0.3`. `vue-tsc` 3.3 does not work with TypeScript 7, so do not bump the version.
- Dependencies are exactly those in `package.json` in Task 1. No Pinia, no vue-router, no i18n library, no `@types/markdown-it` (markdown-it 15 ships its own types).
- ESM modules. Relative imports in `src/` and `tests/` have the `.js` extension (e.g. `'./lines.js'`), even when the source file is `.ts`.
- `src/core` imports nothing from `src/server` or `src/web` and touches neither disk nor network.
- The server listens only on `127.0.0.1`. The default port is 4477; when it is taken, the server picks the next free one.
- Every `/api/*` request requires the header `Authorization: Bearer <token>`. The exception is `/api/events`, which accepts the token in the `token` parameter. A missing or wrong token gives 401.
- An `/api/*` request with a host other than `127.0.0.1:<port>` or `localhost:<port>` gives 403.
- Reviewed files are read-only. No code writes anything in the working directory.
- State lives in `~/.docsreview/` (in tests and development mode the directory is overridden by the `DOCSREVIEW_HOME` variable). Writing `state.json` and `recent.json` is atomic: temporary file and rename.
- The server does not keep review state in memory: every operation reads `state.json` from disk.
- Only files with the `.md` extension (case-insensitive) belong to the review. The `.git` and `node_modules` directories are always skipped. Symbolic links are not followed.
- Paths in the API and in the state are relative to the working directory, with the `/` separator. Line numbers are counted from 1.
- File lines: split on `\n`, trailing `\r` removed, a trailing newline does not create an extra blank line.
- markdown-it runs with `html: false`.
- The output format is exactly this: `### {path}:{line} > {text}`, comments separated by a single blank line, no blank line at the end, no round markers of any kind.
- Files over 1 MB (1,048,576 bytes) are shown only in the RAW pane.
- The interface is in English. All interface texts are in `src/web/strings.ts`. API error messages are in English in the server code.
- Names in the interface follow `CONTEXT.md`: the tab is called "Comments" (not "Review"), the comment markers are "handed off", "line changed", "Needs check".
- Identifiers in code and test names are in English.

## Review Focus

Five situations that the spec is silent about or that are easy to miss, and that are most likely to hit the user. Each has a test in the task that owns the code.

1. **The reviewer is writing a comment while the agent changes files at the same time.** The typed text must not disappear, and saving on a changed file must ask to check the line instead of anchoring the comment in the wrong place. Tests: Task 6 (`answers 409 when the file changed after it was displayed`), Task 10 (`a draft is not lost when files change while typing`, `saving a comment on a file that just changed asks to check the line`).
2. **A file name with spaces, non-ASCII characters or `#`** (e.g. `docs/Rollout plan café #2.md`). The file must be findable, openable, commentable and survive a page refresh. Tests: Task 5, Task 6, Task 7, Task 9 (`round-trips a file name…`), Task 10 (`a file name with spaces…`).
3. **A file disappears between display and action** (the agent deleted or moved it). Expected: a readable message, comments stay, nothing breaks. Tests: Task 6 (`answers 404 when the file was deleted after it was displayed`, `keeps comments of a deleted file…`, `reactivates the comments when the file comes back`), Task 10 (the end of the test `a file name with spaces…`).
4. **Repeated and blank lines.** A comment on one of several identical lines must stay with its own copy when other lines appear above it. Tests: Task 1 (`stays on its own copy of a duplicated line…`, `keeps a comment on a blank line…`).
5. **The working directory is itself ignored by the parent repository** (e.g. running in `.superpowers/`). The tree is then empty by default, so the empty state must point to the "Show ignored" toggle, and after enabling it the files must be visible immediately. Tests: Task 5 (`shows nothing by default when the root itself is ignored…`), Task 10 (`tests/e2e/ignored.spec.ts`).

## Clarifications to the spec

The spec describes behavior; the decisions below were made while writing the plan and do not change the agreed behavior, except for the first three points, which are visible to the user.

- **Images are not rendered.** `![alt](url)` stays in RENDER as text. The server does not serve non-`.md` files anyway, and remote images would send requests outside.
- **Links open in a new tab** with `rel="noopener noreferrer"`, and the page has `<meta name="referrer" content="no-referrer">`, because the address contains the token.
- **Collapsing ignored directories:** an ignored directory is collapsed by default only when it has no open comments and when the tree also contains non-ignored files. Without this, a file with a comment or the whole ignored working directory would be hidden.
- **The file structure is finer-grained than in the spec.** Added: `core/derive.ts`, `server/errors.ts`, `server/files.ts`, `server/review.ts`, `server/events.ts`, `server/start.ts`, `server/args.ts`, `web/state.ts`, `web/lib/blocks.ts`, `web/lib/tree.ts`, `web/lib/route.ts` and the components `FilesView`, `FileTreeNode`, `CommentCard` (instead of `CommentThread`), `CommentBadges`, `CommentActions`, `CommentRow`.
- **Environment variables** `DOCSREVIEW_HOME` (state directory) and `DOCSREVIEW_TOKEN` (fixed token) serve tests and development mode.
- **The state directory is skipped by the scanner and the watcher** when it lies inside the working directory (e.g. when started in the home directory), because snapshots have the `.md` extension.
- **The URL** keeps the tab and the selected file in the hash (`#tab=files&file=…`).
- **`POST /api/comments`** answers `201 { id }`. The other writes answer `{ ok: true }`.
- **An empty file** has one blank row in RAW with no "+" button; a comment can be added only to an existing line.
- **A transient file read error** (other than 404) does not clear the view, it only shows a message.
- **Static files** are served by custom handling in `app.ts`, not `serveStatic`, so that the directory can be an absolute path.

## File structure

```
package.json, tsconfig.json, tsconfig.server.json
vitest.config.ts, vite.config.ts, playwright.config.ts
README.md
src/
  core/
    types.ts       types for state, views and API responses
    lines.ts       splitting content into lines
    anchors.ts     mapping lines between two versions of a file, changed lines
    derive.ts      derived comment properties and file status in the round
    output.ts      output text
    handoff.ts     handoff: re-anchoring and the new reference point
  server/
    errors.ts      HttpError and recognizing filesystem errors
    store.ts       state.json, recent.json, write queue
    snapshots.ts   file snapshots and their cleanup
    ignore.ts      rules from .gitignore files
    scanner.ts     finding .md files
    files.ts       safe file reading, directory listing
    review.ts      review operations: views, comments, handoff
    events.ts      broadcasting events to SSE streams
    security.ts    token and host check
    app.ts         HTTP routes, SSE, static files
    watcher.ts     watching the working directory and the state file
    start.ts       starting the server, choosing the port, changing the directory
    args.ts        command-line arguments
    cli.ts         `docsreview` entry point
  web/
    index.html, main.ts, style.css, App.vue
    strings.ts     interface texts
    api.ts         REST and SSE client
    state.ts       application state and actions
    lib/
      frontmatter.ts, render.ts, blocks.ts, tree.ts, route.ts, scrollSync.ts
    components/
      FilesView.vue, FileTree.vue, FileTreeNode.vue, RawPane.vue, RenderPane.vue,
      CommentCard.vue, CommentForm.vue, CommentBadges.vue, CommentActions.vue,
      CommentsView.vue, CommentRow.vue, DirPicker.vue
tests/
  helpers/   factories.ts, tmp.ts
  core/      anchors, derive, output, handoff
  server/    store, scanner, review, app, start
  web/       render, lib
  e2e/       prepare.mjs, comments.spec.ts, ignored.spec.ts, round.spec.ts
```

## How to read the tasks

- Every code block is the full content of a file. Paste it unchanged.
- Run commands in the repository root.
- The order of tasks is mandatory: each one uses files created earlier.
- All the code in this plan was built and run outside the repository: 163 Vitest tests and 7 Playwright tests pass on Node 24 with the library versions from Task 1.

---

### Task 1: Project skeleton and line mapping

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `tsconfig.server.json`
- Create: `vitest.config.ts`
- Modify: `.gitignore`
- Create: `src/core/lines.ts`
- Create: `src/core/anchors.ts`
- Test: `tests/core/anchors.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `splitLines(content: string): string[]` from `src/core/lines.ts`
  - `interface LinePosition { currentLine: number; lineChanged: boolean }` from `src/core/anchors.ts`
  - `mapLine(oldLines: string[], newLines: string[], oldLine: number): LinePosition`
  - `changedLines(oldLines: string[], newLines: string[]): number[]`
  - npm scripts: `test`, `typecheck`, `build`, `test:e2e`, `dev:server`, `dev:web`

- [ ] **Step 1: Create `package.json`**

````json
{
  "name": "docsreview",
  "version": "0.1.0",
  "description": "Local tool for reviewing Markdown files written for and by AI agents",
  "type": "module",
  "bin": {
    "docsreview": "dist/server/cli.js"
  },
  "files": [
    "dist"
  ],
  "engines": {
    "node": ">=20.19.0"
  },
  "scripts": {
    "dev:server": "DOCSREVIEW_TOKEN=dev tsx watch src/server/cli.ts --no-open",
    "dev:web": "vite",
    "build": "vite build && tsc -p tsconfig.server.json",
    "typecheck": "vue-tsc --noEmit -p tsconfig.json && tsc --noEmit -p tsconfig.server.json",
    "test": "vitest run",
    "test:e2e": "npm run build && playwright test"
  },
  "dependencies": {
    "@hono/node-server": "^2.1.3",
    "chokidar": "^5.0.0",
    "diff": "^9.0.0",
    "hono": "^4.13.12",
    "ignore": "^7.0.11",
    "open": "^11.0.4"
  },
  "devDependencies": {
    "@playwright/test": "^1.63.0",
    "@types/node": "^24.0.0",
    "@vitejs/plugin-vue": "^6.0.9",
    "markdown-it": "^15.0.2",
    "tsx": "^4.23.15",
    "typescript": "^6.0.3",
    "vite": "^8.3.2",
    "vitest": "^5.0.3",
    "vue": "^3.5.43",
    "vue-tsc": "^3.3.11"
  }
}
````

- [ ] **Step 2: Create `tsconfig.json`** (editor, tests and frontend; no emit)

````json
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "skipLibCheck": true,
    "noEmit": true,
    "types": ["node", "vite/client"]
  },
  "include": ["src", "tests", "*.ts"]
}
````

- [ ] **Step 3: Create `tsconfig.server.json`** (compiles `src/core` and `src/server` to `dist/`)

````json
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["ES2022"],
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "skipLibCheck": true,
    "rootDir": "src",
    "outDir": "dist",
    "types": ["node"]
  },
  "include": ["src/core", "src/server"]
}
````

- [ ] **Step 4: Create `vitest.config.ts`**

````ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['tests/**/*.test.ts'], exclude: ['tests/e2e/**'], environment: 'node' },
});
````

- [ ] **Step 5: Replace the content of `.gitignore`**

````text
.superpowers/
node_modules/
dist/
tests/e2e/.work/
test-results/
playwright-report/
````

- [ ] **Step 6: Install dependencies**

Run: `npm install`
Expected: installation finishes without errors and `package-lock.json` is created.

- [ ] **Step 7: Write a failing test**

Create `tests/core/anchors.test.ts`:

````ts
import { describe, expect, it } from 'vitest';
import { changedLines, mapLine } from '../../src/core/anchors.js';
import { splitLines } from '../../src/core/lines.js';

describe('splitLines', () => {
  it('returns no lines for an empty file', () => {
    expect(splitLines('')).toEqual([]);
  });

  it('does not create an extra line for the trailing newline', () => {
    expect(splitLines('a\nb\n')).toEqual(['a', 'b']);
    expect(splitLines('a\nb')).toEqual(['a', 'b']);
  });

  it('keeps blank lines, including a blank last line', () => {
    expect(splitLines('a\n\nb\n\n')).toEqual(['a', '', 'b', '']);
  });

  it('strips carriage returns from CRLF files', () => {
    expect(splitLines('a\r\nb\r\n')).toEqual(['a', 'b']);
  });
});

describe('mapLine', () => {
  it('keeps the line when nothing changed', () => {
    expect(mapLine(['a', 'b', 'c'], ['a', 'b', 'c'], 2)).toEqual({ currentLine: 2, lineChanged: false });
  });

  it('follows a line shifted down by an insertion above it', () => {
    expect(mapLine(['a', 'b', 'c'], ['x', 'a', 'b', 'c'], 2)).toEqual({ currentLine: 3, lineChanged: false });
  });

  it('follows a line shifted up by a deletion above it', () => {
    expect(mapLine(['x', 'a', 'b'], ['a', 'b'], 3)).toEqual({ currentLine: 2, lineChanged: false });
  });

  it('marks a replaced line as changed and stays on the replacement', () => {
    expect(mapLine(['a', 'b', 'c'], ['a', 'B', 'c'], 2)).toEqual({ currentLine: 2, lineChanged: true });
  });

  it('moves a comment from a deleted middle line to the line that follows', () => {
    expect(mapLine(['a', 'b', 'c'], ['a', 'c'], 2)).toEqual({ currentLine: 2, lineChanged: true });
  });

  it('moves a comment from a deleted last line to the new last line', () => {
    expect(mapLine(['a', 'b', 'c'], ['a', 'b'], 3)).toEqual({ currentLine: 2, lineChanged: true });
  });

  it('clamps to the last replacement line when many lines become fewer', () => {
    expect(mapLine(['a', 'b', 'c', 'd', 'e'], ['a', 'X', 'e'], 4)).toEqual({ currentLine: 2, lineChanged: true });
  });

  it('keeps the offset inside a replacement of equal size', () => {
    expect(mapLine(['a', 'b', 'c', 'd'], ['a', 'B', 'C', 'd'], 3)).toEqual({ currentLine: 3, lineChanged: true });
  });

  it('puts the comment on line 1 of an emptied file', () => {
    expect(mapLine(['a', 'b'], [], 2)).toEqual({ currentLine: 1, lineChanged: true });
  });

  it('stays on its own copy of a duplicated line when unrelated lines are inserted above', () => {
    const before = ['a', 'x', 'b', 'x', 'c'];
    const after = ['new', 'a', 'x', 'b', 'x', 'c'];
    expect(mapLine(before, after, 4)).toEqual({ currentLine: 5, lineChanged: false });
    expect(mapLine(before, after, 2)).toEqual({ currentLine: 3, lineChanged: false });
  });

  it('keeps a comment on a blank line between paragraphs when text is appended', () => {
    expect(mapLine(['a', '', 'b'], ['a', '', 'b', '', 'c'], 2)).toEqual({ currentLine: 2, lineChanged: false });
  });

  it('gives the same answer for CRLF and LF versions of a file', () => {
    const before = splitLines('a\r\nb\r\nc\r\n');
    const after = splitLines('a\nb\nc\n');
    expect(mapLine(before, after, 3)).toEqual({ currentLine: 3, lineChanged: false });
  });
});

describe('changedLines', () => {
  it('is empty for identical content', () => {
    expect(changedLines(['a', 'b'], ['a', 'b'])).toEqual([]);
  });

  it('lists replaced and inserted lines by their current numbers', () => {
    expect(changedLines(['a', 'b', 'c'], ['a', 'B', 'c', 'd', 'e'])).toEqual([2, 4, 5]);
  });

  it('does not mark anything for a pure deletion', () => {
    expect(changedLines(['a', 'b', 'c'], ['a', 'c'])).toEqual([]);
  });

  it('marks every line of a file that was empty before', () => {
    expect(changedLines([], ['a', 'b'])).toEqual([1, 2]);
  });
});
````

- [ ] **Step 8: Run the test and check that it fails**

Run: `npx vitest run tests/core/anchors.test.ts`
Expected: FAIL, because `../../src/core/anchors.js` cannot be imported (the file does not exist yet).

- [ ] **Step 9: Create `src/core/lines.ts`**

````ts
export function splitLines(content: string): string[] {
  if (content === '') return [];
  const lines = content.split('\n').map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line));
  if (content.endsWith('\n')) lines.pop();
  return lines;
}
````

- [ ] **Step 10: Create `src/core/anchors.ts`**

`diffArrays` returns a list of chunks `{ value, added, removed }`. Consecutive removed and added chunks form one change group; the rules for lines in such a group are in section 6.3 of the spec.

````ts
import { diffArrays } from 'diff';

export interface LinePosition {
  currentLine: number;
  lineChanged: boolean;
}

export function mapLine(oldLines: string[], newLines: string[], oldLine: number): LinePosition {
  if (newLines.length === 0) return { currentLine: 1, lineChanged: true };
  const parts = diffArrays(oldLines, newLines);
  let oldPos = 0;
  let newPos = 0;
  let index = 0;
  while (index < parts.length) {
    const part = parts[index]!;
    if (!part.added && !part.removed) {
      const count = part.value.length;
      if (oldLine <= oldPos + count) {
        return { currentLine: newPos + (oldLine - oldPos), lineChanged: false };
      }
      oldPos += count;
      newPos += count;
      index++;
      continue;
    }
    let removed = 0;
    let added = 0;
    while (index < parts.length && (parts[index]!.added || parts[index]!.removed)) {
      if (parts[index]!.removed) removed += parts[index]!.value.length;
      else added += parts[index]!.value.length;
      index++;
    }
    if (oldLine <= oldPos + removed) {
      const offset = oldLine - oldPos - 1;
      if (added > 0) {
        return { currentLine: newPos + Math.min(offset, added - 1) + 1, lineChanged: true };
      }
      return { currentLine: Math.min(newPos + 1, newLines.length), lineChanged: true };
    }
    oldPos += removed;
    newPos += added;
  }
  return { currentLine: Math.min(Math.max(oldLine, 1), newLines.length), lineChanged: true };
}

export function changedLines(oldLines: string[], newLines: string[]): number[] {
  const result: number[] = [];
  let newPos = 0;
  for (const part of diffArrays(oldLines, newLines)) {
    if (part.removed) continue;
    if (part.added) {
      for (let offset = 1; offset <= part.value.length; offset++) result.push(newPos + offset);
    }
    newPos += part.value.length;
  }
  return result;
}
````

- [ ] **Step 11: Run the test and check that it passes**

Run: `npx vitest run tests/core/anchors.test.ts`
Expected: PASS, 20 tests.

- [ ] **Step 12: Check types**

Run: `npm run typecheck`
Expected: no errors.

- [ ] **Step 13: Commit**

```bash
git add package.json package-lock.json tsconfig.json tsconfig.server.json vitest.config.ts .gitignore src/core/lines.ts src/core/anchors.ts tests/core/anchors.test.ts
git commit -m "feat: scaffold project and add line mapping"
```

---

### Task 2: Types, derived properties and output

**Files:**
- Create: `src/core/types.ts`
- Create: `src/core/derive.ts`
- Create: `src/core/output.ts`
- Create: `tests/helpers/factories.ts`
- Test: `tests/core/derive.test.ts`
- Test: `tests/core/output.test.ts`

**Interfaces:**
- Consumes: `mapLine`, `LinePosition` from `src/core/anchors.ts`.
- Produces:
  - types from `src/core/types.ts`: `CommentStatus`, `RoundStatus`, `Anchor`, `Comment`, `Handoff`, `ReviewState`, `CurrentFile`, `CommentView`, `FileEntry`, `FileView`, `CommentsResponse`, `SessionInfo`, `DirListing`, `ServerEvent`
  - `resolvePosition(comment: Comment, current: CurrentFile | null, snapshotLines: string[] | null): LinePosition`
  - `deriveCommentView(comment: Comment, handoff: Handoff | null, current: CurrentFile | null, snapshotLines: string[] | null): CommentView`
  - `deriveRoundStatus(path: string, currentHash: string, ignored: boolean, handoff: Handoff | null): RoundStatus`
  - `compareViews(a: CommentView, b: CommentView): number` (path, line, creation time)
  - `buildOutput(comments: CommentView[]): string`
  - test helpers: `makeComment(overrides?: Partial<Comment>): Comment`, `makeView(overrides?: Partial<CommentView>): CommentView`

- [ ] **Step 1: Create `src/core/types.ts`**

`Comment`, `Handoff` and `ReviewState` are the shape of `state.json` (spec section 6.2). `CommentView`, `FileEntry`, `FileView`, `CommentsResponse`, `SessionInfo` and `DirListing` are API responses (spec section 4).

````ts
export type CommentStatus = 'open' | 'resolved';
export type RoundStatus = 'unchanged' | 'changed' | 'new';

export interface Anchor {
  snapshot: string;
  line: number;
  lineText: string;
}

export interface Comment {
  id: string;
  file: string;
  text: string;
  status: CommentStatus;
  createdAt: string;
  resolvedAt: string | null;
  handedOffAt: string | null;
  checkedAt: string | null;
  anchor: Anchor;
}

export interface Handoff {
  at: string;
  showIgnored: boolean;
  files: Record<string, string>;
}

export interface ReviewState {
  version: 1;
  root: string;
  showIgnored: boolean;
  handoff: Handoff | null;
  comments: Comment[];
}

export interface CurrentFile {
  lines: string[];
  hash: string;
}

export interface CommentView {
  id: string;
  file: string;
  text: string;
  status: CommentStatus;
  createdAt: string;
  resolvedAt: string | null;
  currentLine: number;
  lineChanged: boolean;
  previousLineText: string;
  handedOff: boolean;
  needsCheck: boolean;
  fileMissing: boolean;
}

export interface FileEntry {
  path: string;
  openComments: number;
  ignored: boolean;
  roundStatus: RoundStatus;
}

export interface FileView {
  path: string;
  content: string;
  contentHash: string;
  tooLarge: boolean;
  roundStatus: RoundStatus;
  changedLines: number[];
  comments: CommentView[];
}

export interface CommentsResponse {
  comments: CommentView[];
  output: string;
}

export interface SessionInfo {
  root: string;
  recent: string[];
  showIgnored: boolean;
  lastHandoffAt: string | null;
  warning: string | null;
}

export interface DirListing {
  path: string;
  parent: string | null;
  dirs: string[];
}

export type ServerEvent = { type: 'files-changed'; paths: string[] } | { type: 'review-changed' };
````

- [ ] **Step 2: Create `tests/helpers/factories.ts`**

````ts
import type { Comment, CommentView } from '../../src/core/types.js';

export function makeComment(overrides: Partial<Comment> = {}): Comment {
  return {
    id: 'c1',
    file: 'docs/a.md',
    text: 'justify the choice',
    status: 'open',
    createdAt: '2026-10-01T10:00:00.000Z',
    resolvedAt: null,
    handedOffAt: null,
    checkedAt: null,
    anchor: { snapshot: 'hash-old', line: 2, lineText: 'b' },
    ...overrides,
  };
}

export function makeView(overrides: Partial<CommentView> = {}): CommentView {
  return {
    id: 'c1',
    file: 'docs/a.md',
    text: 'justify the choice',
    status: 'open',
    createdAt: '2026-10-01T10:00:00.000Z',
    resolvedAt: null,
    currentLine: 2,
    lineChanged: false,
    previousLineText: 'b',
    handedOff: false,
    needsCheck: false,
    fileMissing: false,
    ...overrides,
  };
}
````

- [ ] **Step 3: Write failing tests**

Create `tests/core/derive.test.ts`:

````ts
import { describe, expect, it } from 'vitest';
import { deriveCommentView, deriveRoundStatus } from '../../src/core/derive.js';
import type { Handoff } from '../../src/core/types.js';
import { makeComment } from '../helpers/factories.js';

const handoff: Handoff = { at: '2026-10-01T12:00:00.000Z', showIgnored: false, files: { 'docs/a.md': 'hash-old' } };

describe('deriveCommentView', () => {
  it('keeps the anchor line when the file is unchanged', () => {
    const view = deriveCommentView(makeComment(), null, { lines: ['a', 'b'], hash: 'hash-old' }, null);
    expect(view).toMatchObject({ currentLine: 2, lineChanged: false, previousLineText: 'b', fileMissing: false });
  });

  it('maps the anchor through the snapshot when the file changed', () => {
    const view = deriveCommentView(makeComment(), null, { lines: ['x', 'a', 'B'], hash: 'hash-new' }, ['a', 'b']);
    expect(view).toMatchObject({ currentLine: 3, lineChanged: true });
  });

  it('marks the file as missing and keeps the anchor line', () => {
    const view = deriveCommentView(makeComment(), null, null, null);
    expect(view).toMatchObject({ currentLine: 2, lineChanged: false, fileMissing: true });
  });

  it('clamps to the file length and marks the line changed when the snapshot is gone', () => {
    const comment = makeComment({ anchor: { snapshot: 'hash-old', line: 9, lineText: 'z' } });
    const view = deriveCommentView(comment, null, { lines: ['a', 'b', 'c'], hash: 'hash-new' }, null);
    expect(view).toMatchObject({ currentLine: 3, lineChanged: true });
  });

  it('is handed off only when it was part of the last handoff', () => {
    const current = { lines: ['a', 'b'], hash: 'hash-old' };
    expect(deriveCommentView(makeComment({ handedOffAt: handoff.at }), handoff, current, null).handedOff).toBe(true);
    expect(deriveCommentView(makeComment({ handedOffAt: '2026-09-30T08:00:00.000Z' }), handoff, current, null).handedOff).toBe(false);
    expect(deriveCommentView(makeComment({ handedOffAt: null }), handoff, current, null).handedOff).toBe(false);
  });

  it('is not handed off once resolved, and is again after reopening in the same round', () => {
    const current = { lines: ['a', 'b'], hash: 'hash-old' };
    const resolved = makeComment({ handedOffAt: handoff.at, status: 'resolved', resolvedAt: '2026-10-01T13:00:00.000Z' });
    expect(deriveCommentView(resolved, handoff, current, null).handedOff).toBe(false);
    const reopened = { ...resolved, status: 'open' as const, resolvedAt: null };
    expect(deriveCommentView(reopened, handoff, current, null).handedOff).toBe(true);
  });

  it('needs a check when handed off, changed and not yet checked', () => {
    const current = { lines: ['a', 'B'], hash: 'hash-new' };
    const comment = makeComment({ handedOffAt: handoff.at });
    expect(deriveCommentView(comment, handoff, current, ['a', 'b']).needsCheck).toBe(true);
    const checked = { ...comment, checkedAt: '2026-10-01T13:00:00.000Z' };
    expect(deriveCommentView(checked, handoff, current, ['a', 'b']).needsCheck).toBe(false);
  });

  it('does not need a check when the line is unchanged or the comment was never handed off', () => {
    const changed = { lines: ['a', 'B'], hash: 'hash-new' };
    expect(deriveCommentView(makeComment(), handoff, changed, ['a', 'b']).needsCheck).toBe(false);
    const shifted = { lines: ['x', 'a', 'b'], hash: 'hash-new' };
    const handedOff = makeComment({ handedOffAt: handoff.at });
    expect(deriveCommentView(handedOff, handoff, shifted, ['a', 'b']).needsCheck).toBe(false);
  });
});

describe('deriveRoundStatus', () => {
  it('is unchanged before the first handoff', () => {
    expect(deriveRoundStatus('docs/a.md', 'anything', false, null)).toBe('unchanged');
  });

  it('compares the hash for files that were part of the handoff', () => {
    expect(deriveRoundStatus('docs/a.md', 'hash-old', false, handoff)).toBe('unchanged');
    expect(deriveRoundStatus('docs/a.md', 'hash-new', false, handoff)).toBe('changed');
  });

  it('marks a file that was not part of the handoff as new', () => {
    expect(deriveRoundStatus('docs/b.md', 'h', false, handoff)).toBe('new');
  });

  it('does not call an ignored file new when ignored files were hidden at handoff', () => {
    expect(deriveRoundStatus('vendor/x.md', 'h', true, handoff)).toBe('unchanged');
    expect(deriveRoundStatus('vendor/x.md', 'h', true, { ...handoff, showIgnored: true })).toBe('new');
  });

  it('is not confused by file names that match object prototype members', () => {
    expect(deriveRoundStatus('constructor', 'h', false, handoff)).toBe('new');
  });
});
````

Create `tests/core/output.test.ts`:

````ts
import { describe, expect, it } from 'vitest';
import { buildOutput } from '../../src/core/output.js';
import { makeView } from '../helpers/factories.js';

describe('buildOutput', () => {
  it('is empty when there are no comments', () => {
    expect(buildOutput([])).toBe('');
  });

  it('formats one comment as "### path:line > text"', () => {
    expect(buildOutput([makeView({ file: 'docs/a.md', currentLine: 8, text: 'justify the choice' })])).toBe(
      '### docs/a.md:8 > justify the choice',
    );
  });

  it('separates comments with one blank line and adds no trailing newline', () => {
    const output = buildOutput([
      makeView({ id: '1', file: 'a.md', currentLine: 1, text: 'first' }),
      makeView({ id: '2', file: 'a.md', currentLine: 5, text: 'second' }),
    ]);
    expect(output).toBe('### a.md:1 > first\n\n### a.md:5 > second');
  });

  it('sorts by path, then line, then creation time', () => {
    const output = buildOutput([
      makeView({ id: '1', file: 'b.md', currentLine: 1, text: 'b1' }),
      makeView({ id: '2', file: 'a.md', currentLine: 9, text: 'a9' }),
      makeView({ id: '3', file: 'a.md', currentLine: 2, text: 'a2-later', createdAt: '2026-10-01T11:00:00.000Z' }),
      makeView({ id: '4', file: 'a.md', currentLine: 2, text: 'a2-earlier', createdAt: '2026-10-01T09:00:00.000Z' }),
      makeView({ id: '5', file: 'Z.md', currentLine: 1, text: 'Z1' }),
    ]);
    expect(output.split('\n\n')).toEqual([
      '### Z.md:1 > Z1',
      '### a.md:2 > a2-earlier',
      '### a.md:2 > a2-later',
      '### a.md:9 > a9',
      '### b.md:1 > b1',
    ]);
  });

  it('keeps the following lines of a multi-line comment unchanged', () => {
    expect(buildOutput([makeView({ file: 'a.md', currentLine: 3, text: 'first line\nsecond line' })])).toBe(
      '### a.md:3 > first line\nsecond line',
    );
  });

  it('leaves out resolved comments and comments on missing files', () => {
    const output = buildOutput([
      makeView({ id: '1', file: 'a.md', text: 'open' }),
      makeView({ id: '2', file: 'a.md', text: 'resolved text', status: 'resolved' }),
      makeView({ id: '3', file: 'gone.md', text: 'no file', fileMissing: true }),
    ]);
    expect(output).toBe('### a.md:2 > open');
  });

  it('does not reorder the array it was given', () => {
    const views = [makeView({ id: '1', file: 'b.md' }), makeView({ id: '2', file: 'a.md' })];
    buildOutput(views);
    expect(views.map((view) => view.id)).toEqual(['1', '2']);
  });
});
````

- [ ] **Step 4: Run the tests and check that they fail**

Run: `npx vitest run tests/core/derive.test.ts tests/core/output.test.ts`
Expected: FAIL, because `derive.js` and `output.js` cannot be imported.

- [ ] **Step 5: Create `src/core/derive.ts`**

The property definitions are in the "Derived properties" table in spec section 6.2, and `roundStatus` in section 6.4. `Object.hasOwn` protects against file names that coincide with object prototype members.

````ts
import { mapLine, type LinePosition } from './anchors.js';
import type { Comment, CommentView, CurrentFile, Handoff, RoundStatus } from './types.js';

export function resolvePosition(
  comment: Comment,
  current: CurrentFile | null,
  snapshotLines: string[] | null,
): LinePosition {
  if (current === null) return { currentLine: comment.anchor.line, lineChanged: false };
  if (current.hash === comment.anchor.snapshot) return { currentLine: comment.anchor.line, lineChanged: false };
  if (snapshotLines === null) {
    const lastLine = Math.max(current.lines.length, 1);
    return { currentLine: Math.min(Math.max(comment.anchor.line, 1), lastLine), lineChanged: true };
  }
  return mapLine(snapshotLines, current.lines, comment.anchor.line);
}

export function deriveCommentView(
  comment: Comment,
  handoff: Handoff | null,
  current: CurrentFile | null,
  snapshotLines: string[] | null,
): CommentView {
  const { currentLine, lineChanged } = resolvePosition(comment, current, snapshotLines);
  const handedOff = comment.status === 'open' && handoff !== null && comment.handedOffAt === handoff.at;
  return {
    id: comment.id,
    file: comment.file,
    text: comment.text,
    status: comment.status,
    createdAt: comment.createdAt,
    resolvedAt: comment.resolvedAt,
    currentLine,
    lineChanged,
    previousLineText: comment.anchor.lineText,
    handedOff,
    needsCheck: handedOff && lineChanged && comment.checkedAt === null,
    fileMissing: current === null,
  };
}

export function deriveRoundStatus(
  path: string,
  currentHash: string,
  ignored: boolean,
  handoff: Handoff | null,
): RoundStatus {
  if (handoff === null) return 'unchanged';
  if (!Object.hasOwn(handoff.files, path)) {
    return !ignored || handoff.showIgnored ? 'new' : 'unchanged';
  }
  return handoff.files[path] === currentHash ? 'unchanged' : 'changed';
}

export function compareViews(a: CommentView, b: CommentView): number {
  if (a.file !== b.file) return a.file < b.file ? -1 : 1;
  if (a.currentLine !== b.currentLine) return a.currentLine - b.currentLine;
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return 0;
}
````

- [ ] **Step 6: Create `src/core/output.ts`**

````ts
import { compareViews } from './derive.js';
import type { CommentView } from './types.js';

export function buildOutput(comments: CommentView[]): string {
  return comments
    .filter((comment) => comment.status === 'open' && !comment.fileMissing)
    .sort(compareViews)
    .map((comment) => `### ${comment.file}:${comment.currentLine} > ${comment.text}`)
    .join('\n\n');
}
````

- [ ] **Step 7: Run the tests and check that they pass**

Run: `npx vitest run tests/core`
Expected: PASS, 40 tests in 3 files.

- [ ] **Step 8: Check types**

Run: `npm run typecheck`
Expected: no errors.

- [ ] **Step 9: Commit**

```bash
git add src/core/types.ts src/core/derive.ts src/core/output.ts tests/helpers/factories.ts tests/core/derive.test.ts tests/core/output.test.ts
git commit -m "feat: add domain types, derived comment state and output"
```

---

### Task 3: Handoff

**Files:**
- Create: `src/core/handoff.ts`
- Test: `tests/core/handoff.test.ts`

**Interfaces:**
- Consumes: `resolvePosition` from `src/core/derive.ts`; `CurrentFile`, `ReviewState` from `src/core/types.ts`; `makeComment` from `tests/helpers/factories.ts`.
- Produces: `performHandoff(state: ReviewState, files: Map<string, CurrentFile>, snapshots: Map<string, string[] | null>, at: string): ReviewState`
  - `files`: the current content of all visible files, keyed by relative path.
  - `snapshots`: lines of the snapshots referenced by the anchors of open comments, keyed by snapshot hash; `null` means the snapshot is missing on disk.
  - `at`: handoff time in ISO format.
  - The function does not modify the `state` argument.

- [ ] **Step 1: Write a failing test**

Create `tests/core/handoff.test.ts`:

````ts
import { describe, expect, it } from 'vitest';
import { performHandoff } from '../../src/core/handoff.js';
import type { CurrentFile, ReviewState } from '../../src/core/types.js';
import { makeComment } from '../helpers/factories.js';

const AT = '2026-10-01T12:30:00.000Z';

function makeState(overrides: Partial<ReviewState> = {}): ReviewState {
  return { version: 1, root: '/work', showIgnored: false, handoff: null, comments: [], ...overrides };
}

describe('performHandoff', () => {
  it('records the time, the showIgnored setting and the hash of every visible file', () => {
    const files = new Map<string, CurrentFile>([
      ['docs/a.md', { lines: ['a', 'b'], hash: 'hash-a' }],
      ['README.md', { lines: ['r'], hash: 'hash-r' }],
    ]);
    const next = performHandoff(makeState({ showIgnored: true }), files, new Map(), AT);
    expect(next.handoff).toEqual({
      at: AT,
      showIgnored: true,
      files: { 'docs/a.md': 'hash-a', 'README.md': 'hash-r' },
    });
  });

  it('re-anchors an open comment to its current line, text and file hash', () => {
    const state = makeState({ comments: [makeComment({ checkedAt: '2026-10-01T11:00:00.000Z' })] });
    const files = new Map<string, CurrentFile>([['docs/a.md', { lines: ['x', 'a', 'b'], hash: 'hash-new' }]]);
    const snapshots = new Map<string, string[] | null>([['hash-old', ['a', 'b']]]);
    const [comment] = performHandoff(state, files, snapshots, AT).comments;
    expect(comment).toMatchObject({
      handedOffAt: AT,
      checkedAt: null,
      anchor: { snapshot: 'hash-new', line: 3, lineText: 'b' },
    });
  });

  it('re-anchors to the replacement text when the commented line changed', () => {
    const state = makeState({ comments: [makeComment()] });
    const files = new Map<string, CurrentFile>([['docs/a.md', { lines: ['a', 'B'], hash: 'hash-new' }]]);
    const snapshots = new Map<string, string[] | null>([['hash-old', ['a', 'b']]]);
    const [comment] = performHandoff(state, files, snapshots, AT).comments;
    expect(comment!.anchor).toEqual({ snapshot: 'hash-new', line: 2, lineText: 'B' });
  });

  it('uses an empty line text when the file became empty', () => {
    const state = makeState({ comments: [makeComment()] });
    const files = new Map<string, CurrentFile>([['docs/a.md', { lines: [], hash: 'hash-empty' }]]);
    const snapshots = new Map<string, string[] | null>([['hash-old', ['a', 'b']]]);
    const [comment] = performHandoff(state, files, snapshots, AT).comments;
    expect(comment!.anchor).toEqual({ snapshot: 'hash-empty', line: 1, lineText: '' });
  });

  it('leaves resolved comments untouched', () => {
    const resolved = makeComment({ status: 'resolved', resolvedAt: '2026-10-01T11:00:00.000Z' });
    const files = new Map<string, CurrentFile>([['docs/a.md', { lines: ['x', 'a', 'b'], hash: 'hash-new' }]]);
    const next = performHandoff(makeState({ comments: [resolved] }), files, new Map(), AT);
    expect(next.comments[0]).toEqual(resolved);
  });

  it('leaves comments on missing files untouched', () => {
    const orphan = makeComment({ file: 'gone.md' });
    const files = new Map<string, CurrentFile>([['docs/a.md', { lines: ['a'], hash: 'hash-a' }]]);
    const next = performHandoff(makeState({ comments: [orphan] }), files, new Map(), AT);
    expect(next.comments[0]).toEqual(orphan);
  });

  it('does not modify the state it was given', () => {
    const state = makeState({ comments: [makeComment()] });
    const before = structuredClone(state);
    const files = new Map<string, CurrentFile>([['docs/a.md', { lines: ['x', 'a', 'b'], hash: 'hash-new' }]]);
    performHandoff(state, files, new Map([['hash-old', ['a', 'b']]]), AT);
    expect(state).toEqual(before);
  });
});
````

- [ ] **Step 2: Run the test and check that it fails**

Run: `npx vitest run tests/core/handoff.test.ts`
Expected: FAIL, because `../../src/core/handoff.js` cannot be imported.

- [ ] **Step 3: Create `src/core/handoff.ts`**

These are steps 2 and 3 of spec section 6.5: every open comment on an existing file gets a new anchor with the current line and its text, and `handoff` records the hash of every visible file.

````ts
import { resolvePosition } from './derive.js';
import type { CurrentFile, ReviewState } from './types.js';

export function performHandoff(
  state: ReviewState,
  files: Map<string, CurrentFile>,
  snapshots: Map<string, string[] | null>,
  at: string,
): ReviewState {
  const comments = state.comments.map((comment) => {
    const current = files.get(comment.file);
    if (comment.status !== 'open' || current === undefined) return comment;
    const snapshotLines = snapshots.get(comment.anchor.snapshot) ?? null;
    const { currentLine } = resolvePosition(comment, current, snapshotLines);
    return {
      ...comment,
      handedOffAt: at,
      checkedAt: null,
      anchor: {
        snapshot: current.hash,
        line: currentLine,
        lineText: current.lines[currentLine - 1] ?? '',
      },
    };
  });
  const hashes: Record<string, string> = {};
  for (const [path, file] of files) hashes[path] = file.hash;
  return {
    ...state,
    comments,
    handoff: { at, showIgnored: state.showIgnored, files: hashes },
  };
}
````

- [ ] **Step 4: Run the test and check that it passes**

Run: `npx vitest run tests/core/handoff.test.ts`
Expected: PASS, 7 tests.

- [ ] **Step 5: Commit**

```bash
git add src/core/handoff.ts tests/core/handoff.test.ts
git commit -m "feat: add handoff that re-anchors open comments"
```

---

### Task 4: State store and snapshots

**Files:**
- Create: `src/server/errors.ts`
- Create: `src/server/store.ts`
- Create: `src/server/snapshots.ts`
- Create: `tests/helpers/tmp.ts`
- Test: `tests/server/store.test.ts`

**Interfaces:**
- Consumes: `ReviewState` from `src/core/types.ts`; `makeComment` from `tests/helpers/factories.ts`.
- Produces:
  - `class HttpError extends Error { status: number }`, konstruktor `new HttpError(status, message)`
  - `errorCode(error: unknown): string | undefined`, `isNotFound(error: unknown): boolean` (codes `ENOENT`, `ENOTDIR`, `EISDIR`)
  - `homeDir(): string` (`DOCSREVIEW_HOME` or `~/.docsreview`)
  - `reviewDir(root: string): string`, `stateFile(root: string): string`
  - `emptyState(root: string): ReviewState`
  - `loadState(root: string): Promise<ReviewState>`
  - `getWarning(root: string): string | null`
  - `saveState(state: ReviewState): Promise<void>`
  - `updateState(root: string, mutate: (state: ReviewState) => ReviewState | Promise<ReviewState>): Promise<ReviewState>` (read, change and write, queued per working directory)
  - `loadRecent(): Promise<string[]>`, `touchRecent(root: string): Promise<void>`
  - `hashContent(content: string): string` (sha256, hex)
  - `saveSnapshot(root: string, content: string): Promise<string>` (returns the hash)
  - `readSnapshot(root: string, hash: string): Promise<string | null>`
  - `collectGarbage(root: string, state: ReviewState): Promise<void>`
  - test helper: `makeWorkspace(): Promise<Workspace>` with fields `root`, `home` and methods `write(relPath, content)`, `remove(relPath)`, `cleanup()`; sets `DOCSREVIEW_HOME`

- [ ] **Step 1: Create `src/server/errors.ts`**

````ts
export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export function errorCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code: unknown }).code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

export function isNotFound(error: unknown): boolean {
  const code = errorCode(error);
  return code === 'ENOENT' || code === 'ENOTDIR' || code === 'EISDIR';
}
````

- [ ] **Step 2: Create `tests/helpers/tmp.ts`**

Each server test gets its own working directory and its own state directory. `realpath` removes the `/var` → `/private/var` symlink on macOS so that paths in tests are comparable.

````ts
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export interface Workspace {
  root: string;
  home: string;
  write(relPath: string, content: string): Promise<void>;
  remove(relPath: string): Promise<void>;
  cleanup(): Promise<void>;
}

export async function makeWorkspace(): Promise<Workspace> {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'docsreview-')));
  const root = path.join(base, 'work');
  const home = path.join(base, 'home');
  await fs.mkdir(root);
  await fs.mkdir(home);
  process.env.DOCSREVIEW_HOME = home;
  return {
    root,
    home,
    async write(relPath, content) {
      const file = path.join(root, relPath);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, content, 'utf8');
    },
    async remove(relPath) {
      await fs.rm(path.join(root, relPath), { recursive: true, force: true });
    },
    async cleanup() {
      delete process.env.DOCSREVIEW_HOME;
      await fs.rm(base, { recursive: true, force: true });
    },
  };
}
````

- [ ] **Step 3: Write a failing test**

Create `tests/server/store.test.ts`:

````ts
import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { collectGarbage, hashContent, readSnapshot, saveSnapshot } from '../../src/server/snapshots.js';
import {
  emptyState,
  getWarning,
  loadRecent,
  loadState,
  reviewDir,
  saveState,
  stateFile,
  touchRecent,
  updateState,
} from '../../src/server/store.js';
import { makeComment } from '../helpers/factories.js';
import { makeWorkspace, type Workspace } from '../helpers/tmp.js';

let ws: Workspace;

beforeEach(async () => {
  ws = await makeWorkspace();
});

afterEach(async () => {
  await ws.cleanup();
});

describe('review directory', () => {
  it('lives under the DocsReview home and is named after the root', () => {
    const dir = reviewDir('/Users/x/Projects/my agent');
    expect(path.dirname(dir)).toBe(path.join(ws.home, 'reviews'));
    expect(path.basename(dir)).toMatch(/^my_agent-[0-9a-f]{12}$/);
  });

  it('differs for two roots with the same directory name', () => {
    expect(reviewDir('/a/docs')).not.toBe(reviewDir('/b/docs'));
  });
});

describe('state', () => {
  it('starts empty when nothing was saved', async () => {
    expect(await loadState(ws.root)).toEqual(emptyState(ws.root));
  });

  it('round-trips through disk', async () => {
    const state = { ...emptyState(ws.root), showIgnored: true, comments: [makeComment()] };
    await saveState(state);
    expect(await loadState(ws.root)).toEqual(state);
  });

  it('leaves no temporary files behind', async () => {
    await saveState(emptyState(ws.root));
    expect(await fs.readdir(reviewDir(ws.root))).toEqual(['state.json']);
  });

  it('sets a corrupt state file aside and starts empty with a warning', async () => {
    await fs.mkdir(reviewDir(ws.root), { recursive: true });
    await fs.writeFile(stateFile(ws.root), '{ not json');
    expect(await loadState(ws.root)).toEqual(emptyState(ws.root));
    const names = await fs.readdir(reviewDir(ws.root));
    expect(names).toHaveLength(1);
    expect(names[0]).toMatch(/^state\.json\.broken-/);
    expect(await fs.readFile(path.join(reviewDir(ws.root), names[0]!), 'utf8')).toBe('{ not json');
    expect(getWarning(ws.root)).toContain('state.json.broken-');
  });

  it('treats an unknown version as corrupt', async () => {
    await fs.mkdir(reviewDir(ws.root), { recursive: true });
    await fs.writeFile(stateFile(ws.root), JSON.stringify({ ...emptyState(ws.root), version: 2 }));
    expect(await loadState(ws.root)).toEqual(emptyState(ws.root));
    expect((await fs.readdir(reviewDir(ws.root)))[0]).toMatch(/^state\.json\.broken-/);
  });

  it('applies concurrent updates one after another without losing any', async () => {
    await Promise.all(
      ['a', 'b', 'c', 'd', 'e'].map((id) =>
        updateState(ws.root, (state) => ({ ...state, comments: [...state.comments, makeComment({ id })] })),
      ),
    );
    const ids = (await loadState(ws.root)).comments.map((comment) => comment.id);
    expect(ids.sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('keeps working after an update that throws', async () => {
    await expect(
      updateState(ws.root, () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    await updateState(ws.root, (state) => ({ ...state, showIgnored: true }));
    expect((await loadState(ws.root)).showIgnored).toBe(true);
  });

  it('picks up a change written to disk by another instance', async () => {
    await updateState(ws.root, (state) => ({ ...state, comments: [makeComment({ id: 'mine' })] }));
    const onDisk = JSON.parse(await fs.readFile(stateFile(ws.root), 'utf8'));
    onDisk.comments.push(makeComment({ id: 'theirs' }));
    await fs.writeFile(stateFile(ws.root), JSON.stringify(onDisk));
    await updateState(ws.root, (state) => ({ ...state, comments: [...state.comments, makeComment({ id: 'mine-2' })] }));
    const ids = (await loadState(ws.root)).comments.map((comment) => comment.id);
    expect(ids).toEqual(['mine', 'theirs', 'mine-2']);
  });
});

describe('recent directories', () => {
  it('is empty at first', async () => {
    expect(await loadRecent()).toEqual([]);
  });

  it('puts the latest directory first without duplicates', async () => {
    await touchRecent('/a');
    await touchRecent('/b');
    await touchRecent('/a');
    expect(await loadRecent()).toEqual(['/a', '/b']);
  });

  it('keeps at most ten directories', async () => {
    for (let index = 0; index < 12; index++) await touchRecent(`/dir-${index}`);
    const recent = await loadRecent();
    expect(recent).toHaveLength(10);
    expect(recent[0]).toBe('/dir-11');
  });
});

describe('snapshots', () => {
  it('stores content under its hash and reads it back', async () => {
    const hash = await saveSnapshot(ws.root, 'line\n');
    expect(hash).toBe(hashContent('line\n'));
    expect(await readSnapshot(ws.root, hash)).toBe('line\n');
  });

  it('returns null for a missing or malformed hash', async () => {
    expect(await readSnapshot(ws.root, hashContent('nope'))).toBeNull();
    expect(await readSnapshot(ws.root, '../state')).toBeNull();
  });

  it('deletes snapshots that neither a comment nor the handoff refers to', async () => {
    const byComment = await saveSnapshot(ws.root, 'comment\n');
    const byHandoff = await saveSnapshot(ws.root, 'handoff\n');
    const unused = await saveSnapshot(ws.root, 'unused\n');
    await collectGarbage(ws.root, {
      ...emptyState(ws.root),
      comments: [makeComment({ anchor: { snapshot: byComment, line: 1, lineText: 'comment' } })],
      handoff: { at: '2026-10-01T12:00:00.000Z', showIgnored: false, files: { 'a.md': byHandoff } },
    });
    expect(await readSnapshot(ws.root, byComment)).toBe('comment\n');
    expect(await readSnapshot(ws.root, byHandoff)).toBe('handoff\n');
    expect(await readSnapshot(ws.root, unused)).toBeNull();
  });
});
````

- [ ] **Step 4: Run the test and check that it fails**

Run: `npx vitest run tests/server/store.test.ts`
Expected: FAIL, because `snapshots.js` and `store.js` cannot be imported.

- [ ] **Step 5: Create `src/server/store.ts`**

`updateState` queues the operations of one process and reads the state from disk each time, so a change written by another instance is not lost. A corrupt state file is set aside as `state.json.broken-<date>`, and the warning stays in process memory to be shown in the interface.

````ts
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ReviewState } from '../core/types.js';
import { isNotFound } from './errors.js';

const MAX_RECENT = 10;
const warnings = new Map<string, string>();
const queues = new Map<string, Promise<unknown>>();

export function homeDir(): string {
  return process.env.DOCSREVIEW_HOME ?? path.join(os.homedir(), '.docsreview');
}

export function reviewDir(root: string): string {
  const name = path.basename(root).replace(/[^A-Za-z0-9._-]/g, '_') || 'root';
  const hash = createHash('sha256').update(root).digest('hex').slice(0, 12);
  return path.join(homeDir(), 'reviews', `${name}-${hash}`);
}

export function stateFile(root: string): string {
  return path.join(reviewDir(root), 'state.json');
}

function recentFile(): string {
  return path.join(homeDir(), 'recent.json');
}

export function emptyState(root: string): ReviewState {
  return { version: 1, root, showIgnored: false, handoff: null, comments: [] };
}

async function writeAtomic(file: string, data: string): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  await fs.writeFile(temporary, data, 'utf8');
  await fs.rename(temporary, file);
}

function isValidState(value: unknown): value is ReviewState {
  if (typeof value !== 'object' || value === null) return false;
  const state = value as Record<string, unknown>;
  return (
    state.version === 1 &&
    typeof state.showIgnored === 'boolean' &&
    Array.isArray(state.comments) &&
    (state.handoff === null || typeof state.handoff === 'object')
  );
}

export async function loadState(root: string): Promise<ReviewState> {
  const file = stateFile(root);
  let raw: string;
  try {
    raw = await fs.readFile(file, 'utf8');
  } catch (error) {
    if (isNotFound(error)) return emptyState(root);
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = undefined;
  }
  if (isValidState(parsed)) return parsed;

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const broken = `${file}.broken-${stamp}`;
  try {
    await fs.rename(file, broken);
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }
  warnings.set(
    root,
    `The state file was corrupt and was set aside as ${path.basename(broken)}. The review starts from an empty state.`,
  );
  return emptyState(root);
}

export function getWarning(root: string): string | null {
  return warnings.get(root) ?? null;
}

export async function saveState(state: ReviewState): Promise<void> {
  await writeAtomic(stateFile(state.root), `${JSON.stringify(state, null, 2)}\n`);
}

export function updateState(
  root: string,
  mutate: (state: ReviewState) => ReviewState | Promise<ReviewState>,
): Promise<ReviewState> {
  const previous = queues.get(root) ?? Promise.resolve();
  const next = previous
    .catch(() => undefined)
    .then(async () => {
      const state = await mutate(await loadState(root));
      await saveState(state);
      return state;
    });
  queues.set(root, next);
  return next;
}

export async function loadRecent(): Promise<string[]> {
  try {
    const parsed: unknown = JSON.parse(await fs.readFile(recentFile(), 'utf8'));
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

export async function touchRecent(root: string): Promise<void> {
  const others = (await loadRecent()).filter((item) => item !== root);
  const recent = [root, ...others].slice(0, MAX_RECENT);
  await writeAtomic(recentFile(), `${JSON.stringify(recent, null, 2)}\n`);
}
````

- [ ] **Step 6: Create `src/server/snapshots.ts`**

````ts
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { ReviewState } from '../core/types.js';
import { isNotFound } from './errors.js';
import { reviewDir } from './store.js';

export function hashContent(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

function snapshotDir(root: string): string {
  return path.join(reviewDir(root), 'snapshots');
}

export async function saveSnapshot(root: string, content: string): Promise<string> {
  const hash = hashContent(content);
  const file = path.join(snapshotDir(root), `${hash}.md`);
  try {
    await fs.access(file);
  } catch {
    await fs.mkdir(snapshotDir(root), { recursive: true });
    await fs.writeFile(file, content, 'utf8');
  }
  return hash;
}

export async function readSnapshot(root: string, hash: string): Promise<string | null> {
  if (!/^[0-9a-f]{64}$/.test(hash)) return null;
  try {
    return await fs.readFile(path.join(snapshotDir(root), `${hash}.md`), 'utf8');
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

export async function collectGarbage(root: string, state: ReviewState): Promise<void> {
  const used = new Set<string>();
  for (const comment of state.comments) used.add(comment.anchor.snapshot);
  if (state.handoff !== null) {
    for (const hash of Object.values(state.handoff.files)) used.add(hash);
  }
  let names: string[];
  try {
    names = await fs.readdir(snapshotDir(root));
  } catch {
    return;
  }
  const unused = names.filter((name) => name.endsWith('.md') && !used.has(name.slice(0, -3)));
  await Promise.all(unused.map((name) => fs.rm(path.join(snapshotDir(root), name), { force: true })));
}
````

- [ ] **Step 7: Run the test and check that it passes**

Run: `npx vitest run tests/server/store.test.ts`
Expected: PASS, 16 tests.

- [ ] **Step 8: Check types**

Run: `npm run typecheck`
Expected: no errors.

- [ ] **Step 9: Commit**

```bash
git add src/server/errors.ts src/server/store.ts src/server/snapshots.ts tests/helpers/tmp.ts tests/server/store.test.ts
git commit -m "feat: add atomic review state store and snapshots"
```

---

### Task 5: File scanner and ignore rules

**Files:**
- Create: `src/server/ignore.ts`
- Create: `src/server/scanner.ts`
- Test: `tests/server/scanner.test.ts`

**Interfaces:**
- Consumes: `homeDir` from `src/server/store.ts`; `makeWorkspace` from `tests/helpers/tmp.ts`.
- Produces:
  - `interface IgnoreLayer { dir: string; rules: Ignore }`
  - `isAlwaysSkipped(name: string): boolean` (`.git`, `node_modules`)
  - `extendLayers(layers: IgnoreLayer[], dir: string): Promise<IgnoreLayer[]>`
  - `ancestorLayers(root: string): Promise<IgnoreLayer[]>`
  - `isIgnoredBy(layers: IgnoreLayer[], absPath: string, isDir: boolean): boolean`
  - `isPathIgnored(root: string, relPath: string): Promise<boolean>`
  - `interface ScannedFile { path: string; ignored: boolean }`
  - `interface ScanOptions { showIgnored: boolean; alwaysInclude: string[] }`
  - `isMarkdown(name: string): boolean`
  - `scanFiles(root: string, options: ScanOptions): Promise<ScannedFile[]>` (sorted by path)

- [ ] **Step 1: Write a failing test**

Create `tests/server/scanner.test.ts`:

````ts
import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isPathIgnored } from '../../src/server/ignore.js';
import { scanFiles } from '../../src/server/scanner.js';
import { makeWorkspace, type Workspace } from '../helpers/tmp.js';

let ws: Workspace;

beforeEach(async () => {
  ws = await makeWorkspace();
});

afterEach(async () => {
  await ws.cleanup();
});

const visible = { showIgnored: false, alwaysInclude: [] };
const everything = { showIgnored: true, alwaysInclude: [] };

async function paths(options = visible): Promise<string[]> {
  return (await scanFiles(ws.root, options)).map((file) => file.path);
}

describe('scanFiles', () => {
  it('finds markdown files recursively, sorted by path, and nothing else', async () => {
    await ws.write('README.md', '# r\n');
    await ws.write('docs/adr/0001.md', '# a\n');
    await ws.write('docs/UPPER.MD', '# u\n');
    await ws.write('docs/notes.txt', 'n\n');
    await ws.write('src/index.ts', 'x\n');
    expect(await paths()).toEqual(['README.md', 'docs/UPPER.MD', 'docs/adr/0001.md']);
  });

  it('scans hidden directories such as .claude', async () => {
    await ws.write('.claude/skills/deploy/SKILL.md', '# s\n');
    expect(await paths()).toEqual(['.claude/skills/deploy/SKILL.md']);
  });

  it('always skips .git and node_modules, even when ignored files are shown', async () => {
    await ws.write('.git/description.md', 'x\n');
    await ws.write('node_modules/pkg/README.md', 'x\n');
    await ws.write('a.md', 'x\n');
    expect(await paths(everything)).toEqual(['a.md']);
  });

  it('does not follow symbolic links', async () => {
    await ws.write('real/a.md', 'x\n');
    await fs.symlink(path.join(ws.root, 'real'), path.join(ws.root, 'linked-dir'));
    await fs.symlink(path.join(ws.root, 'real/a.md'), path.join(ws.root, 'linked.md'));
    expect(await paths()).toEqual(['real/a.md']);
  });

  it('handles file names with spaces, non-ASCII letters and a hash sign', async () => {
    await ws.write('docs/Deployment plan #2.md', 'x\n');
    expect(await paths()).toEqual(['docs/Deployment plan #2.md']);
  });

  it.skipIf(process.getuid?.() === 0)('skips a directory it cannot read instead of failing', async () => {
    await ws.write('ok.md', 'x\n');
    await ws.write('locked/secret.md', 'x\n');
    await fs.chmod(path.join(ws.root, 'locked'), 0o000);
    try {
      expect(await paths()).toEqual(['ok.md']);
    } finally {
      await fs.chmod(path.join(ws.root, 'locked'), 0o755);
    }
  });

  it('does not list snapshots when the DocsReview home is inside the root', async () => {
    await ws.write('a.md', 'x\n');
    const nestedHome = path.join(ws.root, '.docsreview');
    process.env.DOCSREVIEW_HOME = nestedHome;
    await fs.mkdir(path.join(nestedHome, 'reviews/x/snapshots'), { recursive: true });
    await fs.writeFile(path.join(nestedHome, 'reviews/x/snapshots/abc.md'), 'x\n');
    expect(await paths()).toEqual(['a.md']);
  });
});

describe('ignored files', () => {
  it('hides files matched by .gitignore in the root', async () => {
    await ws.write('.gitignore', 'vendor/\n*.local.md\n');
    await ws.write('vendor/pkg/README.md', 'x\n');
    await ws.write('CLAUDE.local.md', 'x\n');
    await ws.write('docs/a.md', 'x\n');
    expect(await paths()).toEqual(['docs/a.md']);
  });

  it('shows them flagged as ignored when showIgnored is on', async () => {
    await ws.write('.gitignore', 'vendor/\n*.local.md\n');
    await ws.write('vendor/pkg/README.md', 'x\n');
    await ws.write('CLAUDE.local.md', 'x\n');
    await ws.write('docs/a.md', 'x\n');
    expect(await scanFiles(ws.root, everything)).toEqual([
      { path: 'CLAUDE.local.md', ignored: true },
      { path: 'docs/a.md', ignored: false },
      { path: 'vendor/pkg/README.md', ignored: true },
    ]);
  });

  it('applies a .gitignore in a subdirectory to that subdirectory only', async () => {
    await ws.write('docs/.gitignore', 'drafts/\n');
    await ws.write('docs/drafts/a.md', 'x\n');
    await ws.write('drafts/b.md', 'x\n');
    expect(await paths()).toEqual(['drafts/b.md']);
  });

  it('applies .gitignore files from parent directories up to the repository root', async () => {
    await fs.mkdir(path.join(ws.root, '.git'));
    await ws.write('.gitignore', 'generated/\n');
    await ws.write('docs/generated/a.md', 'x\n');
    await ws.write('docs/b.md', 'x\n');
    const sub = path.join(ws.root, 'docs');
    expect((await scanFiles(sub, visible)).map((file) => file.path)).toEqual(['b.md']);
  });

  it('ignores parent .gitignore files when the root is not inside a repository', async () => {
    await ws.write('.gitignore', 'generated/\n');
    await ws.write('docs/generated/a.md', 'x\n');
    const sub = path.join(ws.root, 'docs');
    expect((await scanFiles(sub, visible)).map((file) => file.path)).toEqual(['generated/a.md']);
  });

  it('shows nothing by default when the root itself is ignored, and everything flagged with showIgnored', async () => {
    await fs.mkdir(path.join(ws.root, '.git'));
    await ws.write('.gitignore', '.superpowers/\n');
    await ws.write('.superpowers/plan.md', 'x\n');
    const sub = path.join(ws.root, '.superpowers');
    expect(await scanFiles(sub, visible)).toEqual([]);
    expect(await scanFiles(sub, everything)).toEqual([{ path: 'plan.md', ignored: true }]);
  });

  it('always includes an ignored file that has comments', async () => {
    await ws.write('.gitignore', '.superpowers/\n');
    await ws.write('.superpowers/plan.md', 'x\n');
    await ws.write('.superpowers/other.md', 'x\n');
    await ws.write('a.md', 'x\n');
    const files = await scanFiles(ws.root, { showIgnored: false, alwaysInclude: ['.superpowers/plan.md', 'gone.md'] });
    expect(files).toEqual([
      { path: '.superpowers/plan.md', ignored: true },
      { path: 'a.md', ignored: false },
    ]);
  });

  it('keeps working when a .gitignore cannot be read', async () => {
    await fs.mkdir(path.join(ws.root, '.gitignore'));
    await ws.write('a.md', 'x\n');
    expect(await paths()).toEqual(['a.md']);
  });
});

describe('isPathIgnored', () => {
  it('agrees with the scanner for single files', async () => {
    await ws.write('.gitignore', 'vendor/\n*.local.md\n');
    await ws.write('docs/.gitignore', 'drafts/\n');
    expect(await isPathIgnored(ws.root, 'vendor/pkg/README.md')).toBe(true);
    expect(await isPathIgnored(ws.root, 'CLAUDE.local.md')).toBe(true);
    expect(await isPathIgnored(ws.root, 'docs/drafts/a.md')).toBe(true);
    expect(await isPathIgnored(ws.root, 'docs/a.md')).toBe(false);
  });

  it('treats every file as ignored when the root itself is ignored', async () => {
    await fs.mkdir(path.join(ws.root, '.git'));
    await ws.write('.gitignore', '.superpowers/\n');
    await ws.write('.superpowers/plan.md', 'x\n');
    expect(await isPathIgnored(path.join(ws.root, '.superpowers'), 'plan.md')).toBe(true);
  });
});
````

- [ ] **Step 2: Run the test and check that it fails**

Run: `npx vitest run tests/server/scanner.test.ts`
Expected: FAIL, because `ignore.js` and `scanner.js` cannot be imported.

- [ ] **Step 3: Create `src/server/ignore.ts`**

Each `.gitignore` file is one layer of rules assigned to its directory. Layers are checked from the shallowest to the deepest, and the last match wins. The `ignore` library throws for paths that start with `..` and for an empty path, so `isIgnoredBy` skips layers that are not ancestors of the path being checked. A directory must be tested with a path ending in `/`.

````ts
import fs from 'node:fs/promises';
import path from 'node:path';
import ignore, { type Ignore } from 'ignore';

export interface IgnoreLayer {
  dir: string;
  rules: Ignore;
}

const ALWAYS_SKIPPED = new Set(['.git', 'node_modules']);

export function isAlwaysSkipped(name: string): boolean {
  return ALWAYS_SKIPPED.has(name);
}

async function exists(target: string): Promise<boolean> {
  try {
    await fs.lstat(target);
    return true;
  } catch {
    return false;
  }
}

async function readLayer(dir: string): Promise<IgnoreLayer | null> {
  try {
    const content = await fs.readFile(path.join(dir, '.gitignore'), 'utf8');
    return { dir, rules: ignore().add(content) };
  } catch {
    return null;
  }
}

export async function extendLayers(layers: IgnoreLayer[], dir: string): Promise<IgnoreLayer[]> {
  const layer = await readLayer(dir);
  return layer === null ? layers : [...layers, layer];
}

export async function ancestorLayers(root: string): Promise<IgnoreLayer[]> {
  let repoRoot: string | null = null;
  let dir = root;
  for (;;) {
    if (await exists(path.join(dir, '.git'))) {
      repoRoot = dir;
      break;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  if (repoRoot === null || repoRoot === root) return [];

  const dirs: string[] = [];
  let current = path.dirname(root);
  for (;;) {
    dirs.unshift(current);
    if (current === repoRoot) break;
    current = path.dirname(current);
  }
  let layers: IgnoreLayer[] = [];
  for (const ancestor of dirs) layers = await extendLayers(layers, ancestor);
  return layers;
}

export function isIgnoredBy(layers: IgnoreLayer[], absPath: string, isDir: boolean): boolean {
  let ignored = false;
  for (const layer of layers) {
    const relative = path.relative(layer.dir, absPath).split(path.sep).join('/');
    if (relative === '' || relative.startsWith('..')) continue;
    const result = layer.rules.test(isDir ? `${relative}/` : relative);
    if (result.ignored) ignored = true;
    else if (result.unignored) ignored = false;
  }
  return ignored;
}

export async function isPathIgnored(root: string, relPath: string): Promise<boolean> {
  let layers = await ancestorLayers(root);
  if (isIgnoredBy(layers, root, true)) return true;
  layers = await extendLayers(layers, root);
  const parts = relPath.split('/');
  let current = root;
  for (let index = 0; index < parts.length; index++) {
    current = path.join(current, parts[index]!);
    const isDir = index < parts.length - 1;
    if (isIgnoredBy(layers, current, isDir)) return true;
    if (isDir) layers = await extendLayers(layers, current);
  }
  return false;
}
````

- [ ] **Step 4: Create `src/server/scanner.ts`**

When `showIgnored` is off, the scanner does not enter ignored directories. Files from `alwaysInclude` (those that have comments) are added separately and marked as ignored, because the regular scan did not find them.

````ts
import type { Dirent } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ancestorLayers, extendLayers, isAlwaysSkipped, isIgnoredBy, type IgnoreLayer } from './ignore.js';
import { homeDir } from './store.js';

export interface ScannedFile {
  path: string;
  ignored: boolean;
}

export interface ScanOptions {
  showIgnored: boolean;
  alwaysInclude: string[];
}

export function isMarkdown(name: string): boolean {
  return name.toLowerCase().endsWith('.md');
}

async function isRegularFile(target: string): Promise<boolean> {
  try {
    return (await fs.lstat(target)).isFile();
  } catch {
    return false;
  }
}

async function walk(
  root: string,
  dir: string,
  layers: IgnoreLayer[],
  parentIgnored: boolean,
  showIgnored: boolean,
  found: Map<string, ScannedFile>,
): Promise<void> {
  let entries: Dirent[];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const absolute = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (isAlwaysSkipped(entry.name) || absolute === homeDir()) continue;
      const ignored = parentIgnored || isIgnoredBy(layers, absolute, true);
      if (ignored && !showIgnored) continue;
      await walk(root, absolute, await extendLayers(layers, absolute), ignored, showIgnored, found);
    } else if (entry.isFile() && isMarkdown(entry.name)) {
      const ignored = parentIgnored || isIgnoredBy(layers, absolute, false);
      if (ignored && !showIgnored) continue;
      const relative = path.relative(root, absolute).split(path.sep).join('/');
      found.set(relative, { path: relative, ignored });
    }
  }
}

export async function scanFiles(root: string, options: ScanOptions): Promise<ScannedFile[]> {
  const found = new Map<string, ScannedFile>();
  const ancestors = await ancestorLayers(root);
  const rootIgnored = isIgnoredBy(ancestors, root, true);
  if (!rootIgnored || options.showIgnored) {
    await walk(root, root, await extendLayers(ancestors, root), rootIgnored, options.showIgnored, found);
  }
  for (const relative of options.alwaysInclude) {
    if (found.has(relative)) continue;
    if (await isRegularFile(path.join(root, relative))) found.set(relative, { path: relative, ignored: true });
  }
  return [...found.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
````

- [ ] **Step 5: Run the test and check that it passes**

Run: `npx vitest run tests/server/scanner.test.ts`
Expected: PASS, 17 tests (the `chmod` test is skipped when running as root).

- [ ] **Step 6: Check types**

Run: `npm run typecheck`
Expected: no errors.

- [ ] **Step 7: Commit**

```bash
git add src/server/ignore.ts src/server/scanner.ts tests/server/scanner.test.ts
git commit -m "feat: scan markdown files with gitignore rules"
```

---

### Task 6: Review operations

**Files:**
- Create: `src/server/files.ts`
- Create: `src/server/review.ts`
- Test: `tests/server/review.test.ts`

**Interfaces:**
- Consumes:
  - from `src/core`: `changedLines`, `compareViews`, `deriveCommentView`, `deriveRoundStatus`, `performHandoff`, `splitLines`, `buildOutput` and the types
  - from `src/server`: `HttpError`, `isNotFound`, `isMarkdown`, `scanFiles`, `isPathIgnored`, `hashContent`, `saveSnapshot`, `readSnapshot`, `collectGarbage`, `loadState`, `updateState`, `loadRecent`, `getWarning`, `reviewDir`
- Produces from `src/server/files.ts`:
  - `MAX_RENDER_BYTES = 1024 * 1024`
  - `interface DiskFile { content: string; hash: string; lines: string[]; bytes: number }`
  - `normalizeRelPath(value: unknown): string` (400 for a missing path, 403 for a path outside the working directory or not `.md`)
  - `readDiskFile(root: string, relPath: string): Promise<DiskFile | null>` (`null` when the file does not exist; 403 when the real path leaves the working directory)
  - `assertReadableDir(dir: string): Promise<string>` (returns an absolute path; `HttpError` 400 when the directory cannot be read)
  - `listDirs(target: string | undefined): Promise<DirListing>`
- Produces from `src/server/review.ts`:
  - `getSession(root: string): Promise<SessionInfo>`
  - `setShowIgnored(root: string, value: unknown): Promise<void>`
  - `listFiles(root: string): Promise<FileEntry[]>`
  - `getFileView(root: string, rawPath: unknown): Promise<FileView>`
  - `listComments(root: string): Promise<CommentsResponse>`
  - `addComment(root: string, input: NewComment): Promise<string>` (returns the id)
  - `patchComment(root: string, id: string, patch: CommentPatch): Promise<void>`
  - `deleteComment(root: string, id: string): Promise<void>`
  - `deleteResolved(root: string): Promise<void>`
  - `handoff(root: string): Promise<void>`
  - `interface NewComment { file?: unknown; line?: unknown; text?: unknown; contentHash?: unknown }`
  - `interface CommentPatch { text?: unknown; status?: unknown; checked?: unknown }`
  - Errors are `HttpError` with status 400, 403, 404 or 409 and an English message.

- [ ] **Step 1: Write a failing test**

Create `tests/server/review.test.ts`:

````ts
import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  addComment,
  deleteComment,
  deleteResolved,
  getFileView,
  getSession,
  handoff,
  listComments,
  listFiles,
  patchComment,
  setShowIgnored,
} from '../../src/server/review.js';
import { reviewDir } from '../../src/server/store.js';
import { makeWorkspace, type Workspace } from '../helpers/tmp.js';

let ws: Workspace;

beforeEach(async () => {
  ws = await makeWorkspace();
});

afterEach(async () => {
  await ws.cleanup();
});

async function comment(file: string, line: number, text: string): Promise<string> {
  const view = await getFileView(ws.root, file);
  return addComment(ws.root, { file, line, text, contentHash: view.contentHash });
}

async function snapshotCount(): Promise<number> {
  try {
    return (await fs.readdir(path.join(reviewDir(ws.root), 'snapshots'))).length;
  } catch {
    return 0;
  }
}

describe('file view', () => {
  it('returns content, hash and no round information before the first handoff', async () => {
    await ws.write('docs/a.md', 'one\ntwo\n');
    const view = await getFileView(ws.root, 'docs/a.md');
    expect(view).toMatchObject({
      path: 'docs/a.md',
      content: 'one\ntwo\n',
      tooLarge: false,
      roundStatus: 'unchanged',
      changedLines: [],
      comments: [],
    });
    expect(view.contentHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('flags files larger than 1 MB', async () => {
    await ws.write('big.md', 'x'.repeat(1024 * 1024 + 1));
    expect((await getFileView(ws.root, 'big.md')).tooLarge).toBe(true);
  });

  it('answers 404 for a file that does not exist', async () => {
    await expect(getFileView(ws.root, 'missing.md')).rejects.toMatchObject({ status: 404 });
  });

  it('answers 403 for paths outside the root and for files that are not markdown', async () => {
    await ws.write('secret.txt', 'x\n');
    await fs.writeFile(path.join(ws.root, '..', 'outside.md'), 'x\n');
    await expect(getFileView(ws.root, '../outside.md')).rejects.toMatchObject({ status: 403 });
    await expect(getFileView(ws.root, '/etc/hosts.md')).rejects.toMatchObject({ status: 403 });
    await expect(getFileView(ws.root, 'docs/../../outside.md')).rejects.toMatchObject({ status: 403 });
    await expect(getFileView(ws.root, 'secret.txt')).rejects.toMatchObject({ status: 403 });
  });

  it('answers 403 for a markdown symlink that points outside the root', async () => {
    await fs.writeFile(path.join(ws.root, '..', 'outside.md'), 'x\n');
    await fs.symlink(path.join(ws.root, '..', 'outside.md'), path.join(ws.root, 'link.md'));
    await expect(getFileView(ws.root, 'link.md')).rejects.toMatchObject({ status: 403 });
  });

  it('reads a file whose name has spaces, non-ASCII letters and a hash sign', async () => {
    await ws.write('docs/Deployment plan #2.md', 'content\n');
    await comment('docs/Deployment plan #2.md', 1, 'ok');
    const { output } = await listComments(ws.root);
    expect(output).toBe('### docs/Deployment plan #2.md:1 > ok');
  });
});

describe('adding comments', () => {
  it('stores the comment with an anchor to the commented line', async () => {
    await ws.write('a.md', 'one\ntwo\nthree\n');
    await comment('a.md', 2, '  fix this  ');
    const [view] = (await getFileView(ws.root, 'a.md')).comments;
    expect(view).toMatchObject({
      file: 'a.md',
      text: 'fix this',
      status: 'open',
      currentLine: 2,
      lineChanged: false,
      previousLineText: 'two',
      handedOff: false,
      needsCheck: false,
    });
  });

  it('answers 409 when the file changed after it was displayed', async () => {
    await ws.write('a.md', 'one\n');
    const view = await getFileView(ws.root, 'a.md');
    await ws.write('a.md', 'changed\n');
    await expect(
      addComment(ws.root, { file: 'a.md', line: 1, text: 'x', contentHash: view.contentHash }),
    ).rejects.toMatchObject({ status: 409 });
    expect((await listComments(ws.root)).comments).toEqual([]);
  });

  it('answers 404 when the file was deleted after it was displayed', async () => {
    await ws.write('a.md', 'one\n');
    const view = await getFileView(ws.root, 'a.md');
    await ws.remove('a.md');
    await expect(
      addComment(ws.root, { file: 'a.md', line: 1, text: 'x', contentHash: view.contentHash }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('answers 400 for an empty comment and for a line outside the file', async () => {
    await ws.write('a.md', 'one\n');
    const { contentHash } = await getFileView(ws.root, 'a.md');
    await expect(addComment(ws.root, { file: 'a.md', line: 1, text: '   \n', contentHash })).rejects.toMatchObject({
      status: 400,
    });
    for (const line of [0, 2, 1.5, '1']) {
      await expect(addComment(ws.root, { file: 'a.md', line, text: 'x', contentHash })).rejects.toMatchObject({
        status: 400,
      });
    }
  });
});

describe('changing comments', () => {
  it('resolves and reopens', async () => {
    await ws.write('a.md', 'one\n');
    const id = await comment('a.md', 1, 'x');
    await patchComment(ws.root, id, { status: 'resolved' });
    let [view] = (await listComments(ws.root)).comments;
    expect(view!.status).toBe('resolved');
    expect(view!.resolvedAt).not.toBeNull();
    await patchComment(ws.root, id, { status: 'open' });
    [view] = (await listComments(ws.root)).comments;
    expect(view).toMatchObject({ status: 'open', resolvedAt: null });
  });

  it('edits the text', async () => {
    await ws.write('a.md', 'one\n');
    const id = await comment('a.md', 1, 'x');
    await patchComment(ws.root, id, { text: ' new text ' });
    expect((await listComments(ws.root)).comments[0]!.text).toBe('new text');
  });

  it('answers 400 for an empty text or unknown status and 404 for an unknown comment', async () => {
    await ws.write('a.md', 'one\n');
    const id = await comment('a.md', 1, 'x');
    await expect(patchComment(ws.root, id, { text: ' ' })).rejects.toMatchObject({ status: 400 });
    await expect(patchComment(ws.root, id, { status: 'done' })).rejects.toMatchObject({ status: 400 });
    await expect(patchComment(ws.root, 'nope', { status: 'resolved' })).rejects.toMatchObject({ status: 404 });
    await expect(deleteComment(ws.root, 'nope')).rejects.toMatchObject({ status: 404 });
  });

  it('deletes one comment and cleans up its snapshot', async () => {
    await ws.write('a.md', 'one\n');
    const id = await comment('a.md', 1, 'x');
    expect(await snapshotCount()).toBe(1);
    await deleteComment(ws.root, id);
    expect((await listComments(ws.root)).comments).toEqual([]);
    expect(await snapshotCount()).toBe(0);
  });

  it('deletes all resolved comments and keeps the open ones', async () => {
    await ws.write('a.md', 'one\ntwo\n');
    const first = await comment('a.md', 1, 'first');
    await comment('a.md', 2, 'second');
    await patchComment(ws.root, first, { status: 'resolved' });
    await deleteResolved(ws.root);
    expect((await listComments(ws.root)).comments.map((view) => view.text)).toEqual(['second']);
  });
});

describe('output and missing files', () => {
  it('lists open comments of existing files in the output', async () => {
    await ws.write('b.md', 'one\n');
    await ws.write('a.md', 'one\ntwo\n');
    await comment('b.md', 1, 'in b');
    await comment('a.md', 2, 'in a');
    expect((await listComments(ws.root)).output).toBe('### a.md:2 > in a\n\n### b.md:1 > in b');
  });

  it('keeps comments of a deleted file, flags them and leaves them out of the output', async () => {
    await ws.write('a.md', 'one\n');
    await comment('a.md', 1, 'x');
    await ws.remove('a.md');
    const { comments, output } = await listComments(ws.root);
    expect(comments).toHaveLength(1);
    expect(comments[0]).toMatchObject({ fileMissing: true, currentLine: 1 });
    expect(output).toBe('');
    expect(await listFiles(ws.root)).toEqual([]);
  });

  it('reactivates the comments when the file comes back', async () => {
    await ws.write('a.md', 'one\n');
    await comment('a.md', 1, 'x');
    await ws.remove('a.md');
    await ws.write('a.md', 'zero\none\n');
    const { comments, output } = await listComments(ws.root);
    expect(comments[0]).toMatchObject({ fileMissing: false, currentLine: 2 });
    expect(output).toBe('### a.md:2 > x');
  });
});

describe('a full round', () => {
  it('re-anchors on handoff and shows what the agent changed afterwards', async () => {
    await ws.write('a.md', 'intro\nRun `npm start`\noutro\n');
    await ws.write('b.md', 'untouched\n');
    await ws.write('c.md', 'will change\n');
    await comment('a.md', 2, 'give the npx command');

    await handoff(ws.root);
    expect((await getSession(ws.root)).lastHandoffAt).not.toBeNull();
    let view = await getFileView(ws.root, 'a.md');
    expect(view.roundStatus).toBe('unchanged');
    expect(view.comments[0]).toMatchObject({ handedOff: true, lineChanged: false, needsCheck: false });

    await ws.write('a.md', 'new first line\nintro\nRun `npm exec docsreview`\noutro\n');
    await ws.write('c.md', 'did change\n');
    await ws.write('d.md', 'brand new\n');

    view = await getFileView(ws.root, 'a.md');
    expect(view.roundStatus).toBe('changed');
    expect(view.changedLines).toEqual([1, 3]);
    expect(view.comments[0]).toMatchObject({
      currentLine: 3,
      lineChanged: true,
      previousLineText: 'Run `npm start`',
      handedOff: true,
      needsCheck: true,
    });
    expect(await listFiles(ws.root)).toEqual([
      { path: 'a.md', openComments: 1, ignored: false, roundStatus: 'changed' },
      { path: 'b.md', openComments: 0, ignored: false, roundStatus: 'unchanged' },
      { path: 'c.md', openComments: 0, ignored: false, roundStatus: 'changed' },
      { path: 'd.md', openComments: 0, ignored: false, roundStatus: 'new' },
    ]);
    expect((await getFileView(ws.root, 'c.md')).changedLines).toEqual([1]);
    expect((await getFileView(ws.root, 'd.md')).changedLines).toEqual([]);
    expect((await listComments(ws.root)).output).toBe('### a.md:3 > give the npx command');
  });

  it('stops needing a check after an edit or a confirmation', async () => {
    await ws.write('a.md', 'one\ntwo\n');
    await ws.write('b.md', 'one\ntwo\n');
    const edited = await comment('a.md', 2, 'x');
    const confirmed = await comment('b.md', 2, 'y');
    await handoff(ws.root);
    await ws.write('a.md', 'one\nTWO\n');
    await ws.write('b.md', 'one\nTWO\n');
    expect((await listComments(ws.root)).comments.map((view) => view.needsCheck)).toEqual([true, true]);
    await patchComment(ws.root, edited, { text: 'still wrong' });
    await patchComment(ws.root, confirmed, { checked: true });
    expect((await listComments(ws.root)).comments.map((view) => view.needsCheck)).toEqual([false, false]);
  });

  it('shows the text from the previous handoff after a second handoff', async () => {
    await ws.write('a.md', 'Run `npm start`\n');
    await comment('a.md', 1, 'give the npx command');
    await handoff(ws.root);
    await ws.write('a.md', 'Run `npm exec docsreview`\n');
    await handoff(ws.root);

    let [view] = (await getFileView(ws.root, 'a.md')).comments;
    expect(view).toMatchObject({ lineChanged: false, needsCheck: false, previousLineText: 'Run `npm exec docsreview`' });
    expect((await getFileView(ws.root, 'a.md')).changedLines).toEqual([]);

    await ws.write('a.md', 'Run `npx docsreview`\n');
    [view] = (await getFileView(ws.root, 'a.md')).comments;
    expect(view).toMatchObject({
      lineChanged: true,
      needsCheck: true,
      previousLineText: 'Run `npm exec docsreview`',
    });
  });

  it('treats a comment added after the handoff as not handed off', async () => {
    await ws.write('a.md', 'one\ntwo\n');
    await comment('a.md', 1, 'old');
    await handoff(ws.root);
    await comment('a.md', 2, 'new');
    const views = (await getFileView(ws.root, 'a.md')).comments;
    expect(views.map((view) => [view.text, view.handedOff])).toEqual([
      ['old', true],
      ['new', false],
    ]);
  });

  it('answers 409 when there is nothing to hand off', async () => {
    await ws.write('a.md', 'one\n');
    await expect(handoff(ws.root)).rejects.toMatchObject({ status: 409 });
    const id = await comment('a.md', 1, 'x');
    await patchComment(ws.root, id, { status: 'resolved' });
    await expect(handoff(ws.root)).rejects.toMatchObject({ status: 409 });
    await patchComment(ws.root, id, { status: 'open' });
    await ws.remove('a.md');
    await expect(handoff(ws.root)).rejects.toMatchObject({ status: 409 });
    expect((await getSession(ws.root)).lastHandoffAt).toBeNull();
  });

  it('keeps only the snapshots that the new handoff and the comments need', async () => {
    await ws.write('a.md', 'v1\n');
    await ws.write('b.md', 'b\n');
    await comment('a.md', 1, 'x');
    await handoff(ws.root);
    expect(await snapshotCount()).toBe(2);
    await ws.write('a.md', 'v2\n');
    await handoff(ws.root);
    expect(await snapshotCount()).toBe(2);
  });

  it('falls back to the anchor line when a snapshot was deleted by hand', async () => {
    await ws.write('a.md', 'one\ntwo\nthree\n');
    await comment('a.md', 3, 'x');
    await fs.rm(path.join(reviewDir(ws.root), 'snapshots'), { recursive: true });
    await ws.write('a.md', 'one\ntwo\n');
    const [view] = (await getFileView(ws.root, 'a.md')).comments;
    expect(view).toMatchObject({ currentLine: 2, lineChanged: true });
  });
});

describe('ignored files', () => {
  it('hides ignored files until showIgnored is switched on', async () => {
    await ws.write('.gitignore', 'CLAUDE.local.md\n');
    await ws.write('CLAUDE.local.md', 'x\n');
    await ws.write('a.md', 'x\n');
    expect((await listFiles(ws.root)).map((file) => file.path)).toEqual(['a.md']);
    await setShowIgnored(ws.root, true);
    expect(await getSession(ws.root)).toMatchObject({ showIgnored: true });
    expect(await listFiles(ws.root)).toEqual([
      { path: 'CLAUDE.local.md', openComments: 0, ignored: true, roundStatus: 'unchanged' },
      { path: 'a.md', openComments: 0, ignored: false, roundStatus: 'unchanged' },
    ]);
  });

  it('keeps an ignored file with a comment visible after showIgnored is switched off', async () => {
    await ws.write('.gitignore', 'CLAUDE.local.md\n');
    await ws.write('CLAUDE.local.md', 'x\n');
    await setShowIgnored(ws.root, true);
    await comment('CLAUDE.local.md', 1, 'x');
    await setShowIgnored(ws.root, false);
    expect(await listFiles(ws.root)).toEqual([
      { path: 'CLAUDE.local.md', openComments: 1, ignored: true, roundStatus: 'unchanged' },
    ]);
  });

  it('does not call ignored files new when they were hidden at handoff', async () => {
    await ws.write('.gitignore', 'vendor/\n');
    await ws.write('vendor/README.md', 'x\n');
    await ws.write('a.md', 'x\n');
    await comment('a.md', 1, 'x');
    await handoff(ws.root);
    await setShowIgnored(ws.root, true);
    const vendor = (await listFiles(ws.root)).find((file) => file.path === 'vendor/README.md');
    expect(vendor).toMatchObject({ ignored: true, roundStatus: 'unchanged' });
    expect((await getFileView(ws.root, 'vendor/README.md')).roundStatus).toBe('unchanged');
  });

  it('answers 400 for a showIgnored value that is not a boolean', async () => {
    await expect(setShowIgnored(ws.root, 'yes')).rejects.toMatchObject({ status: 400 });
  });
});
````

- [ ] **Step 2: Run the test and check that it fails**

Run: `npx vitest run tests/server/review.test.ts`
Expected: FAIL, because `../../src/server/review.js` cannot be imported.

- [ ] **Step 3: Create `src/server/files.ts`**

`readDiskFile` compares the real paths (`realpath`) of the file and the working directory, so a symbolic link pointing outside yields 403.

````ts
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { splitLines } from '../core/lines.js';
import type { DirListing } from '../core/types.js';
import { HttpError, isNotFound } from './errors.js';
import { isMarkdown } from './scanner.js';
import { hashContent } from './snapshots.js';

export const MAX_RENDER_BYTES = 1024 * 1024;

export interface DiskFile {
  content: string;
  hash: string;
  lines: string[];
  bytes: number;
}

export function normalizeRelPath(value: unknown): string {
  if (typeof value !== 'string' || value === '') throw new HttpError(400, 'Missing file path');
  const normalized = path.posix.normalize(value);
  const escapes = normalized === '..' || normalized.startsWith('../') || normalized.startsWith('/');
  if (escapes || !isMarkdown(normalized)) throw new HttpError(403, 'Path not allowed');
  return normalized;
}

export async function readDiskFile(root: string, relPath: string): Promise<DiskFile | null> {
  let realRoot: string;
  let realFile: string;
  try {
    realRoot = await fs.realpath(root);
    realFile = await fs.realpath(path.join(root, relPath));
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
  if (!realFile.startsWith(realRoot + path.sep) || !isMarkdown(realFile)) {
    throw new HttpError(403, 'Path not allowed');
  }
  let buffer: Buffer;
  try {
    buffer = await fs.readFile(realFile);
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
  const content = buffer.toString('utf8');
  return { content, hash: hashContent(content), lines: splitLines(content), bytes: buffer.byteLength };
}

export async function assertReadableDir(dir: string): Promise<string> {
  const resolved = path.resolve(dir);
  try {
    const stats = await fs.stat(resolved);
    if (!stats.isDirectory()) throw new Error('not a directory');
    await fs.readdir(resolved);
  } catch {
    throw new HttpError(400, `Directory does not exist or cannot be read: ${resolved}`);
  }
  return resolved;
}

export async function listDirs(target: string | undefined): Promise<DirListing> {
  const dir = await assertReadableDir(target === undefined || target === '' ? os.homedir() : target);
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const dirs = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));
  const parent = path.dirname(dir);
  return { path: dir, parent: parent === dir ? null : parent, dirs };
}
````

- [ ] **Step 4: Create `src/server/review.ts`**

The order in `handoff` matters: first read all visible files, then check whether there is anything to hand off (409), then read the snapshots of the old anchors, and only at the end write the new snapshots and the new state. Snapshot cleanup runs after the state is written.

````ts
import { randomUUID } from 'node:crypto';
import { changedLines } from '../core/anchors.js';
import { compareViews, deriveCommentView, deriveRoundStatus } from '../core/derive.js';
import { performHandoff } from '../core/handoff.js';
import { splitLines } from '../core/lines.js';
import { buildOutput } from '../core/output.js';
import type {
  CommentView,
  CommentsResponse,
  CurrentFile,
  FileEntry,
  FileView,
  ReviewState,
  RoundStatus,
  SessionInfo,
} from '../core/types.js';
import { HttpError } from './errors.js';
import { MAX_RENDER_BYTES, normalizeRelPath, readDiskFile, type DiskFile } from './files.js';
import { isPathIgnored } from './ignore.js';
import { scanFiles } from './scanner.js';
import { collectGarbage, readSnapshot, saveSnapshot } from './snapshots.js';
import { getWarning, loadRecent, loadState, updateState } from './store.js';

type SnapshotCache = Map<string, string[] | null>;

export interface NewComment {
  file?: unknown;
  line?: unknown;
  text?: unknown;
  contentHash?: unknown;
}

export interface CommentPatch {
  text?: unknown;
  status?: unknown;
  checked?: unknown;
}

function commentedFiles(state: ReviewState): string[] {
  return [...new Set(state.comments.map((comment) => comment.file))];
}

async function safeRead(root: string, file: string): Promise<DiskFile | null> {
  try {
    return await readDiskFile(root, file);
  } catch (error) {
    if (error instanceof HttpError) return null;
    throw error;
  }
}

async function snapshotLines(root: string, hash: string, cache: SnapshotCache): Promise<string[] | null> {
  if (!cache.has(hash)) {
    const content = await readSnapshot(root, hash);
    cache.set(hash, content === null ? null : splitLines(content));
  }
  return cache.get(hash) ?? null;
}

async function viewsForFile(
  root: string,
  state: ReviewState,
  file: string,
  disk: DiskFile | null,
  cache: SnapshotCache,
): Promise<CommentView[]> {
  const views: CommentView[] = [];
  for (const comment of state.comments) {
    if (comment.file !== file) continue;
    const needsSnapshot = disk !== null && disk.hash !== comment.anchor.snapshot;
    const snapshot = needsSnapshot ? await snapshotLines(root, comment.anchor.snapshot, cache) : null;
    views.push(deriveCommentView(comment, state.handoff, disk, snapshot));
  }
  return views;
}

function cleanText(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text === '') throw new HttpError(400, 'Comment cannot be empty');
  return text;
}

export async function getSession(root: string): Promise<SessionInfo> {
  const state = await loadState(root);
  return {
    root,
    recent: await loadRecent(),
    showIgnored: state.showIgnored,
    lastHandoffAt: state.handoff?.at ?? null,
    warning: getWarning(root),
  };
}

export async function setShowIgnored(root: string, value: unknown): Promise<void> {
  if (typeof value !== 'boolean') throw new HttpError(400, 'Invalid showIgnored value');
  await updateState(root, (state) => ({ ...state, showIgnored: value }));
}

export async function listFiles(root: string): Promise<FileEntry[]> {
  const state = await loadState(root);
  const scanned = await scanFiles(root, { showIgnored: state.showIgnored, alwaysInclude: commentedFiles(state) });
  const entries: FileEntry[] = [];
  for (const file of scanned) {
    let roundStatus: RoundStatus = 'unchanged';
    if (state.handoff !== null) {
      const tracked = Object.hasOwn(state.handoff.files, file.path);
      const disk = tracked ? await safeRead(root, file.path) : null;
      if (!tracked || disk !== null) {
        roundStatus = deriveRoundStatus(file.path, disk?.hash ?? '', file.ignored, state.handoff);
      }
    }
    const openComments = state.comments.filter(
      (comment) => comment.file === file.path && comment.status === 'open',
    ).length;
    entries.push({ path: file.path, openComments, ignored: file.ignored, roundStatus });
  }
  return entries;
}

export async function getFileView(root: string, rawPath: unknown): Promise<FileView> {
  const file = normalizeRelPath(rawPath);
  const disk = await readDiskFile(root, file);
  if (disk === null) throw new HttpError(404, 'File does not exist');
  const state = await loadState(root);
  const cache: SnapshotCache = new Map();

  const tracked = state.handoff !== null && Object.hasOwn(state.handoff.files, file);
  const ignored = state.handoff !== null && !tracked ? await isPathIgnored(root, file) : false;
  const roundStatus = deriveRoundStatus(file, disk.hash, ignored, state.handoff);
  let changed: number[] = [];
  if (roundStatus === 'changed' && state.handoff !== null) {
    const before = await snapshotLines(root, state.handoff.files[file]!, cache);
    if (before !== null) changed = changedLines(before, disk.lines);
  }
  const comments = (await viewsForFile(root, state, file, disk, cache)).sort(compareViews);
  return {
    path: file,
    content: disk.content,
    contentHash: disk.hash,
    tooLarge: disk.bytes > MAX_RENDER_BYTES,
    roundStatus,
    changedLines: changed,
    comments,
  };
}

export async function listComments(root: string): Promise<CommentsResponse> {
  const state = await loadState(root);
  const cache: SnapshotCache = new Map();
  const comments: CommentView[] = [];
  for (const file of commentedFiles(state)) {
    const disk = await safeRead(root, file);
    comments.push(...(await viewsForFile(root, state, file, disk, cache)));
  }
  comments.sort(compareViews);
  return { comments, output: buildOutput(comments) };
}

export async function addComment(root: string, input: NewComment): Promise<string> {
  const file = normalizeRelPath(input.file);
  const text = cleanText(input.text);
  const disk = await readDiskFile(root, file);
  if (disk === null) throw new HttpError(404, 'File does not exist');
  if (disk.hash !== input.contentHash) throw new HttpError(409, 'The file changed since it was displayed');
  const line = input.line;
  if (typeof line !== 'number' || !Number.isInteger(line) || line < 1 || line > disk.lines.length) {
    throw new HttpError(400, 'Invalid line number');
  }
  await saveSnapshot(root, disk.content);
  const id = randomUUID();
  await updateState(root, (state) => ({
    ...state,
    comments: [
      ...state.comments,
      {
        id,
        file,
        text,
        status: 'open',
        createdAt: new Date().toISOString(),
        resolvedAt: null,
        handedOffAt: null,
        checkedAt: null,
        anchor: { snapshot: disk.hash, line, lineText: disk.lines[line - 1] ?? '' },
      },
    ],
  }));
  return id;
}

export async function patchComment(root: string, id: string, patch: CommentPatch): Promise<void> {
  const text = patch.text === undefined ? undefined : cleanText(patch.text);
  if (patch.status !== undefined && patch.status !== 'open' && patch.status !== 'resolved') {
    throw new HttpError(400, 'Invalid status');
  }
  await updateState(root, (state) => {
    const index = state.comments.findIndex((comment) => comment.id === id);
    if (index === -1) throw new HttpError(404, 'Comment does not exist');
    const now = new Date().toISOString();
    let comment = state.comments[index]!;
    if (text !== undefined) comment = { ...comment, text, checkedAt: now };
    if (patch.status === 'resolved') comment = { ...comment, status: 'resolved', resolvedAt: now };
    if (patch.status === 'open') comment = { ...comment, status: 'open', resolvedAt: null };
    if (patch.checked === true) comment = { ...comment, checkedAt: now };
    const comments = [...state.comments];
    comments[index] = comment;
    return { ...state, comments };
  });
}

export async function deleteComment(root: string, id: string): Promise<void> {
  const state = await updateState(root, (current) => {
    if (!current.comments.some((comment) => comment.id === id)) throw new HttpError(404, 'Comment does not exist');
    return { ...current, comments: current.comments.filter((comment) => comment.id !== id) };
  });
  await collectGarbage(root, state);
}

export async function deleteResolved(root: string): Promise<void> {
  const state = await updateState(root, (current) => ({
    ...current,
    comments: current.comments.filter((comment) => comment.status !== 'resolved'),
  }));
  await collectGarbage(root, state);
}

export async function handoff(root: string): Promise<void> {
  const state = await updateState(root, async (current) => {
    const scanned = await scanFiles(root, {
      showIgnored: current.showIgnored,
      alwaysInclude: commentedFiles(current),
    });
    const disks = new Map<string, DiskFile>();
    for (const entry of scanned) {
      const disk = await safeRead(root, entry.path);
      if (disk !== null) disks.set(entry.path, disk);
    }
    const open = current.comments.filter((comment) => comment.status === 'open' && disks.has(comment.file));
    if (open.length === 0) throw new HttpError(409, 'No open comments to hand off');

    const cache: SnapshotCache = new Map();
    for (const comment of open) await snapshotLines(root, comment.anchor.snapshot, cache);
    const files = new Map<string, CurrentFile>();
    for (const [file, disk] of disks) {
      await saveSnapshot(root, disk.content);
      files.set(file, { lines: disk.lines, hash: disk.hash });
    }
    return performHandoff(current, files, cache, new Date().toISOString());
  });
  await collectGarbage(root, state);
}
````

- [ ] **Step 5: Run the test and check that it passes**

Run: `npx vitest run tests/server/review.test.ts`
Expected: PASS, 29 tests.

- [ ] **Step 6: Check types**

Run: `npm run typecheck`
Expected: no errors.

- [ ] **Step 7: Commit**

```bash
git add src/server/files.ts src/server/review.ts tests/server/review.test.ts
git commit -m "feat: add review operations for files, comments and handoff"
```

---

### Task 7: HTTP API

**Files:**
- Create: `src/server/events.ts`
- Create: `src/server/security.ts`
- Create: `src/server/app.ts`
- Test: `tests/server/app.test.ts`

**Interfaces:**
- Consumes: all functions from `src/server/review.ts`; `listDirs`, `assertReadableDir` from `src/server/files.ts`; `HttpError`; `ServerEvent` from `src/core/types.ts`.
- Produces:
  - `class EventHub { subscribe(listener: (event: ServerEvent) => void): () => void; emit(event: ServerEvent): void }`
  - `createToken(): string` (`DOCSREVIEW_TOKEN` or 48 random hex characters)
  - `tokenMatches(provided: string | undefined, expected: string): boolean`
  - `isAllowedUrl(requestUrl: string, port: number): boolean`
  - `interface AppContext { token: string; port: number; webDir: string | null; hub: EventHub; getRoot(): string; setRoot(dir: string): Promise<void> }`
  - `createApp(ctx: AppContext): Hono`
  - Routes: `GET /api/session`, `POST /api/root`, `GET /api/dirs`, `PATCH /api/review`, `GET /api/files`, `GET /api/file`, `GET /api/comments`, `POST /api/comments` (201 `{ id }`), `PATCH /api/comments/:id`, `DELETE /api/comments/:id`, `DELETE /api/comments?status=resolved`, `POST /api/handoff`, `GET /api/events`. An error has the shape `{ error: string }`.

- [ ] **Step 1: Write a failing test**

Create `tests/server/app.test.ts`. The tests call the app through `app.request()` with a full URL, because the host check reads the host from the request URL.

````ts
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CommentsResponse, FileEntry, FileView, ServerEvent, SessionInfo } from '../../src/core/types.js';
import { createApp, type AppContext } from '../../src/server/app.js';
import { EventHub } from '../../src/server/events.js';
import { assertReadableDir } from '../../src/server/files.js';
import { isAllowedUrl, tokenMatches } from '../../src/server/security.js';
import { makeWorkspace, type Workspace } from '../helpers/tmp.js';

const TOKEN = 'test-token';
const PORT = 4477;
const ORIGIN = `http://127.0.0.1:${PORT}`;

let ws: Workspace;
let app: Hono;
let ctx: AppContext;
let events: ServerEvent[];

beforeEach(async () => {
  ws = await makeWorkspace();
  let root = ws.root;
  const hub = new EventHub();
  events = [];
  hub.subscribe((event) => events.push(event));
  ctx = {
    token: TOKEN,
    port: PORT,
    webDir: null,
    hub,
    getRoot: () => root,
    setRoot: async (dir) => {
      root = await assertReadableDir(dir);
    },
  };
  app = createApp(ctx);
});

afterEach(async () => {
  await ws.cleanup();
});

function call(method: string, url: string, body?: unknown): Promise<Response> {
  return Promise.resolve(
    app.request(`${ORIGIN}${url}`, {
      method,
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
}

async function json<T>(method: string, url: string, body?: unknown): Promise<T> {
  const response = await call(method, url, body);
  expect(response.status).toBeLessThan(300);
  return (await response.json()) as T;
}

describe('security helpers', () => {
  it('accepts only the exact token', () => {
    expect(tokenMatches('abc', 'abc')).toBe(true);
    expect(tokenMatches('abd', 'abc')).toBe(false);
    expect(tokenMatches('abcd', 'abc')).toBe(false);
    expect(tokenMatches(undefined, 'abc')).toBe(false);
  });

  it('accepts only loopback hosts on the server port', () => {
    expect(isAllowedUrl('http://127.0.0.1:4477/api/files', 4477)).toBe(true);
    expect(isAllowedUrl('http://localhost:4477/api/files', 4477)).toBe(true);
    expect(isAllowedUrl('http://127.0.0.1:4478/api/files', 4477)).toBe(false);
    expect(isAllowedUrl('http://evil.example:4477/api/files', 4477)).toBe(false);
    expect(isAllowedUrl('http://127.0.0.1.evil.example:4477/api/files', 4477)).toBe(false);
    expect(isAllowedUrl('not a url', 4477)).toBe(false);
  });
});

describe('API access', () => {
  it('answers 401 without a token and with a wrong token', async () => {
    expect((await app.request(`${ORIGIN}/api/session`)).status).toBe(401);
    const wrong = await app.request(`${ORIGIN}/api/session`, { headers: { authorization: 'Bearer nope' } });
    expect(wrong.status).toBe(401);
  });

  it('answers 403 for a foreign Host even with a valid token', async () => {
    const response = await app.request(`http://evil.example:${PORT}/api/session`, {
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    expect(response.status).toBe(403);
  });

  it('does not accept the token as a query parameter outside the event stream', async () => {
    expect((await app.request(`${ORIGIN}/api/session?token=${TOKEN}`)).status).toBe(401);
  });

  it('answers 404 as JSON for an unknown API path', async () => {
    const response = await call('GET', '/api/nope');
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'Not found' });
  });
});

describe('API routes', () => {
  it('returns the session', async () => {
    const session = await json<SessionInfo>('GET', '/api/session');
    expect(session).toEqual({ root: ws.root, recent: [], showIgnored: false, lastHandoffAt: null, warning: null });
  });

  it('runs a comment through its whole life', async () => {
    await ws.write('docs/Deployment plan #2.md', 'one\ntwo\n');
    const filePath = 'docs/Deployment plan #2.md';
    const files = await json<FileEntry[]>('GET', '/api/files');
    expect(files.map((file) => file.path)).toEqual([filePath]);

    const view = await json<FileView>('GET', `/api/file?path=${encodeURIComponent(filePath)}`);
    const created = await call('POST', '/api/comments', {
      file: filePath,
      line: 2,
      text: 'fix',
      contentHash: view.contentHash,
    });
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };

    let comments = await json<CommentsResponse>('GET', '/api/comments');
    expect(comments.output).toBe(`### ${filePath}:2 > fix`);

    await json('POST', '/api/handoff');
    await json('PATCH', `/api/comments/${id}`, { status: 'resolved' });
    comments = await json<CommentsResponse>('GET', '/api/comments');
    expect(comments.output).toBe('');

    await json('DELETE', '/api/comments?status=resolved');
    comments = await json<CommentsResponse>('GET', '/api/comments');
    expect(comments.comments).toEqual([]);
    expect(events.filter((event) => event.type === 'review-changed')).toHaveLength(4);
  });

  it('passes service errors through with their status and message', async () => {
    await ws.write('a.md', 'one\n');
    const stale = await call('POST', '/api/comments', { file: 'a.md', line: 1, text: 'x', contentHash: 'old' });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toEqual({ error: 'The file changed since it was displayed' });
    expect((await call('GET', '/api/file?path=missing.md')).status).toBe(404);
    expect((await call('GET', '/api/file?path=../x.md')).status).toBe(403);
    expect((await call('GET', '/api/file')).status).toBe(400);
    expect((await call('POST', '/api/handoff')).status).toBe(409);
    expect((await call('DELETE', '/api/comments')).status).toBe(400);
    expect((await call('DELETE', '/api/comments/nope')).status).toBe(404);
  });

  it('answers 400 for a body that is not a JSON object', async () => {
    const response = await app.request(`${ORIGIN}/api/comments`, {
      method: 'POST',
      headers: { authorization: `Bearer ${TOKEN}` },
      body: 'not json',
    });
    expect(response.status).toBe(400);
  });

  it('switches the show-ignored setting', async () => {
    await ws.write('.gitignore', 'x.md\n');
    await ws.write('x.md', 'x\n');
    expect(await json<FileEntry[]>('GET', '/api/files')).toEqual([]);
    await json('PATCH', '/api/review', { showIgnored: true });
    expect((await json<FileEntry[]>('GET', '/api/files')).map((file) => file.path)).toEqual(['x.md']);
  });

  it('lists subdirectories and never files', async () => {
    await ws.write('docs/a.md', 'x\n');
    await ws.write('top.md', 'x\n');
    await fs.mkdir(path.join(ws.root, '.claude'));
    const listing = await json<{ path: string; parent: string; dirs: string[] }>(
      'GET',
      `/api/dirs?path=${encodeURIComponent(ws.root)}`,
    );
    expect(listing).toEqual({ path: ws.root, parent: path.dirname(ws.root), dirs: ['.claude', 'docs'] });
  });

  it('changes the root and keeps the old one when the new one is unreadable', async () => {
    await ws.write('docs/a.md', 'x\n');
    const docs = path.join(ws.root, 'docs');
    const session = await json<SessionInfo>('POST', '/api/root', { path: docs });
    expect(session.root).toBe(docs);
    const failed = await call('POST', '/api/root', { path: path.join(ws.root, 'missing') });
    expect(failed.status).toBe(400);
    expect((await json<SessionInfo>('GET', '/api/session')).root).toBe(docs);
  });
});

describe('static files', () => {
  it('serves the built frontend, falls back to index.html and stays inside the web directory', async () => {
    const webDir = path.join(ws.home, 'web');
    await fs.mkdir(path.join(webDir, 'assets'), { recursive: true });
    await fs.writeFile(path.join(webDir, 'index.html'), '<!doctype html><title>DocsReview</title>');
    await fs.writeFile(path.join(webDir, 'assets/app.js'), 'console.log(1)');
    await fs.writeFile(path.join(ws.home, 'secret.txt'), 'secret');
    ctx.webDir = webDir;

    const index = await app.request(`${ORIGIN}/?token=${TOKEN}`);
    expect(index.status).toBe(200);
    expect(index.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(await index.text()).toContain('DocsReview');

    const script = await app.request(`${ORIGIN}/assets/app.js`);
    expect(script.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(await script.text()).toBe('console.log(1)');

    const escape = await app.request(`${ORIGIN}/..%2Fsecret.txt`);
    expect(await escape.text()).toContain('DocsReview');
  });
});
````

- [ ] **Step 2: Run the test and check that it fails**

Run: `npx vitest run tests/server/app.test.ts`
Expected: FAIL, because `app.js`, `events.js` and `security.js` cannot be imported.

- [ ] **Step 3: Create `src/server/events.ts`**

````ts
import type { ServerEvent } from '../core/types.js';

export type Listener = (event: ServerEvent) => void;

export class EventHub {
  private readonly listeners = new Set<Listener>();

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emit(event: ServerEvent): void {
    for (const listener of [...this.listeners]) listener(event);
  }
}
````

- [ ] **Step 4: Create `src/server/security.ts`**

`@hono/node-server` builds the request URL from the `Host` header, so checking the host in the URL rejects requests sent by a foreign page during a DNS rebinding attack.

````ts
import { randomBytes, timingSafeEqual } from 'node:crypto';

const LOCAL_HOSTNAMES = new Set(['127.0.0.1', 'localhost']);

export function createToken(): string {
  return process.env.DOCSREVIEW_TOKEN ?? randomBytes(24).toString('hex');
}

export function tokenMatches(provided: string | undefined, expected: string): boolean {
  if (provided === undefined) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function isAllowedUrl(requestUrl: string, port: number): boolean {
  let url: URL;
  try {
    url = new URL(requestUrl);
  } catch {
    return false;
  }
  const requestPort = url.port === '' ? '80' : url.port;
  return LOCAL_HOSTNAMES.has(url.hostname) && requestPort === String(port);
}
````

- [ ] **Step 5: Create `src/server/app.ts`**

`ctx.port` is read on every request, because the real port is known only after the server starts listening (Task 8). The SSE stream sends `ready` after connecting and `ping` every 15 seconds so the connection does not time out.

````ts
import fs from 'node:fs/promises';
import path from 'node:path';
import { Hono, type Context } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { ServerEvent } from '../core/types.js';
import { HttpError } from './errors.js';
import type { EventHub } from './events.js';
import { listDirs } from './files.js';
import {
  addComment,
  deleteComment,
  deleteResolved,
  getFileView,
  getSession,
  handoff,
  listComments,
  listFiles,
  patchComment,
  setShowIgnored,
} from './review.js';
import { isAllowedUrl, tokenMatches } from './security.js';

export interface AppContext {
  token: string;
  port: number;
  webDir: string | null;
  hub: EventHub;
  getRoot(): string;
  setRoot(dir: string): Promise<void>;
}

const PING_INTERVAL_MS = 15_000;

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.map': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

async function readBody(c: Context): Promise<Record<string, unknown>> {
  try {
    const value: unknown = await c.req.json();
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
  } catch {
    // fall through to the error below
  }
  throw new HttpError(400, 'Invalid request data');
}

export function createApp(ctx: AppContext): Hono {
  const app = new Hono();
  const changed = (): void => ctx.hub.emit({ type: 'review-changed' });

  app.onError((error, c) => {
    if (error instanceof HttpError) {
      return c.json({ error: error.message }, error.status as ContentfulStatusCode);
    }
    console.error(error);
    return c.json({ error: 'Server error' }, 500);
  });

  app.use('/api/*', async (c, next) => {
    if (!isAllowedUrl(c.req.url, ctx.port)) return c.json({ error: 'Host not allowed' }, 403);
    const header = c.req.header('authorization');
    const bearer = header?.startsWith('Bearer ') ? header.slice('Bearer '.length) : undefined;
    const provided = c.req.path === '/api/events' ? c.req.query('token') : bearer;
    if (!tokenMatches(provided, ctx.token)) return c.json({ error: 'Unauthorized' }, 401);
    await next();
  });

  app.get('/api/session', async (c) => c.json(await getSession(ctx.getRoot())));

  app.post('/api/root', async (c) => {
    const body = await readBody(c);
    if (typeof body.path !== 'string' || body.path === '') throw new HttpError(400, 'Missing directory path');
    await ctx.setRoot(body.path);
    return c.json(await getSession(ctx.getRoot()));
  });

  app.get('/api/dirs', async (c) => c.json(await listDirs(c.req.query('path'))));

  app.patch('/api/review', async (c) => {
    const body = await readBody(c);
    await setShowIgnored(ctx.getRoot(), body.showIgnored);
    changed();
    return c.json({ ok: true });
  });

  app.get('/api/files', async (c) => c.json(await listFiles(ctx.getRoot())));

  app.get('/api/file', async (c) => c.json(await getFileView(ctx.getRoot(), c.req.query('path'))));

  app.get('/api/comments', async (c) => c.json(await listComments(ctx.getRoot())));

  app.post('/api/comments', async (c) => {
    const id = await addComment(ctx.getRoot(), await readBody(c));
    changed();
    return c.json({ id }, 201);
  });

  app.patch('/api/comments/:id', async (c) => {
    await patchComment(ctx.getRoot(), c.req.param('id'), await readBody(c));
    changed();
    return c.json({ ok: true });
  });

  app.delete('/api/comments/:id', async (c) => {
    await deleteComment(ctx.getRoot(), c.req.param('id'));
    changed();
    return c.json({ ok: true });
  });

  app.delete('/api/comments', async (c) => {
    if (c.req.query('status') !== 'resolved') throw new HttpError(400, 'Only resolved comments can be deleted');
    await deleteResolved(ctx.getRoot());
    changed();
    return c.json({ ok: true });
  });

  app.post('/api/handoff', async (c) => {
    await handoff(ctx.getRoot());
    changed();
    return c.json({ ok: true });
  });

  app.get('/api/events', (c) =>
    streamSSE(c, async (stream) => {
      const queue: ServerEvent[] = [];
      let wake: (() => void) | null = null;
      const unsubscribe = ctx.hub.subscribe((event) => {
        queue.push(event);
        wake?.();
      });
      stream.onAbort(() => {
        unsubscribe();
        wake?.();
      });
      await stream.writeSSE({ event: 'ready', data: '{}' });
      while (!stream.aborted) {
        while (queue.length > 0) {
          const event = queue.shift()!;
          await stream.writeSSE({ event: event.type, data: JSON.stringify(event) });
        }
        let timer: NodeJS.Timeout | undefined;
        await new Promise<void>((resolve) => {
          wake = resolve;
          timer = setTimeout(resolve, PING_INTERVAL_MS);
        });
        clearTimeout(timer);
        wake = null;
        if (!stream.aborted && queue.length === 0) await stream.writeSSE({ event: 'ping', data: '{}' });
      }
      unsubscribe();
    }),
  );

  app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));

  app.get('*', async (c) => {
    const webDir = ctx.webDir;
    if (webDir === null) return c.notFound();
    const index = path.join(webDir, 'index.html');
    let requested: string;
    try {
      requested = decodeURIComponent(c.req.path);
    } catch {
      requested = '/';
    }
    const candidate = path.join(webDir, requested);
    const inside = candidate.startsWith(webDir + path.sep);
    let file = inside && requested !== '/' ? candidate : index;
    let data: Buffer;
    try {
      data = await fs.readFile(file);
    } catch {
      file = index;
      try {
        data = await fs.readFile(file);
      } catch {
        return c.notFound();
      }
    }
    const type = MIME[path.extname(file)] ?? 'application/octet-stream';
    return c.body(new Uint8Array(data), 200, { 'content-type': type, 'cache-control': 'no-cache' });
  });

  return app;
}
````

- [ ] **Step 6: Run the test and check that it passes**

Run: `npx vitest run tests/server/app.test.ts`
Expected: PASS, 14 tests.

- [ ] **Step 7: Check types**

Run: `npm run typecheck`
Expected: no errors.

- [ ] **Step 8: Commit**

```bash
git add src/server/events.ts src/server/security.ts src/server/app.ts tests/server/app.test.ts
git commit -m "feat: add HTTP API with token and host checks"
```

---

### Task 8: Watcher, server startup and CLI

**Files:**
- Create: `src/server/watcher.ts`
- Create: `src/server/start.ts`
- Create: `src/server/args.ts`
- Create: `src/server/cli.ts`
- Test: `tests/server/start.test.ts`

**Interfaces:**
- Consumes: `createApp`, `AppContext`, `EventHub`, `createToken`, `assertReadableDir`, `touchRecent`, `homeDir`, `reviewDir`, `stateFile`, `isAlwaysSkipped`, `isMarkdown`, `errorCode`, `HttpError`.
- Produces:
  - `interface RootWatcher { ready: Promise<void>; close(): Promise<void> }`
  - `watchRoot(root: string, hub: EventHub): RootWatcher` (emits `files-changed` with a list of paths and `review-changed`, both grouped in a 100 ms window)
  - `interface StartOptions { root: string; port: number; webDir: string | null; token?: string }`
  - `interface RunningServer { root: string; port: number; token: string; url: string; ready: Promise<void>; close(): Promise<void> }`
  - `startServer(options: StartOptions): Promise<RunningServer>` (port `0` means any free port; any other port is the starting point for 50 consecutive attempts)
  - `DEFAULT_PORT = 4477`, `USAGE: string`
  - `interface CliArgs { root: string; port: number; open: boolean; help: boolean }`
  - `parseCliArgs(argv: string[]): CliArgs` (throws an `Error` with a user-facing message)
  - executable file `dist/server/cli.js` (after `npm run build`)

- [ ] **Step 1: Write the failing test**

Create `tests/server/start.test.ts`:

````ts
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CommentsResponse, FileView, ServerEvent } from '../../src/core/types.js';
import { DEFAULT_PORT, parseCliArgs } from '../../src/server/args.js';
import { EventHub } from '../../src/server/events.js';
import { startServer, type RunningServer } from '../../src/server/start.js';
import { loadRecent, stateFile } from '../../src/server/store.js';
import { watchRoot } from '../../src/server/watcher.js';
import { makeWorkspace, type Workspace } from '../helpers/tmp.js';

let ws: Workspace;
const running: RunningServer[] = [];

beforeEach(async () => {
  ws = await makeWorkspace();
});

afterEach(async () => {
  await Promise.all(running.splice(0).map((server) => server.close()));
  await ws.cleanup();
});

async function start(port = 0): Promise<RunningServer> {
  const server = await startServer({ root: ws.root, port, webDir: null, token: 'tok' });
  running.push(server);
  await server.ready;
  return server;
}

async function api<T>(server: RunningServer, method: string, url: string, body?: unknown): Promise<T> {
  const response = await fetch(`http://127.0.0.1:${server.port}${url}`, {
    method,
    headers: { authorization: `Bearer ${server.token}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  expect(response.status).toBeLessThan(300);
  return (await response.json()) as T;
}

function waitFor(events: ServerEvent[], match: (event: ServerEvent) => boolean): Promise<ServerEvent> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const timer = setInterval(() => {
      const found = events.find(match);
      if (found !== undefined) {
        clearInterval(timer);
        resolve(found);
      } else if (Date.now() - started > 5000) {
        clearInterval(timer);
        reject(new Error(`no matching event; got ${JSON.stringify(events)}`));
      }
    }, 20);
  });
}

describe('parseCliArgs', () => {
  it('defaults to the current directory, the default port and opening the browser', () => {
    expect(parseCliArgs([])).toEqual({ root: process.cwd(), port: DEFAULT_PORT, open: true, help: false });
  });

  it('reads the directory, the port and --no-open', () => {
    expect(parseCliArgs(['docs', '--port', '5000', '--no-open'])).toEqual({
      root: 'docs',
      port: 5000,
      open: false,
      help: false,
    });
  });

  it('rejects a port that is not a number in range, unknown options and extra directories', () => {
    expect(() => parseCliArgs(['--port', 'abc'])).toThrow('Invalid port: abc');
    expect(() => parseCliArgs(['--port', '70000'])).toThrow('Invalid port');
    expect(() => parseCliArgs(['--frobnicate'])).toThrow();
    expect(() => parseCliArgs(['a', 'b'])).toThrow('Provide at most one directory');
  });
});

describe('startServer', () => {
  it('fails with a readable message for a directory that does not exist', async () => {
    await expect(
      startServer({ root: path.join(ws.root, 'missing'), port: 0, webDir: null }),
    ).rejects.toMatchObject({ status: 400, message: expect.stringContaining('Directory does not exist') });
  });

  it('serves the API on 127.0.0.1 with the token in the URL and remembers the directory', async () => {
    const server = await start();
    expect(server.url).toBe(`http://127.0.0.1:${server.port}/?token=tok`);
    expect(await api<{ root: string }>(server, 'GET', '/api/session')).toMatchObject({ root: ws.root });
    expect(await loadRecent()).toEqual([ws.root]);
  });

  it('takes the next free port when the requested one is busy', async () => {
    const first = await start();
    const second = await start(first.port);
    expect(second.port).toBeGreaterThan(first.port);
    expect(second.port).toBeLessThan(first.port + 50);
  });

  it('rejects a request with a foreign Host header', async () => {
    const server = await start();
    const status = await new Promise<number>((resolve, reject) => {
      http
        .get(
          {
            host: '127.0.0.1',
            port: server.port,
            path: '/api/session',
            headers: { Host: `evil.example:${server.port}`, authorization: 'Bearer tok' },
          },
          (response) => {
            response.resume();
            resolve(response.statusCode ?? 0);
          },
        )
        .on('error', reject);
    });
    expect(status).toBe(403);
  });

  it('shares comments between two instances on the same directory', async () => {
    await ws.write('a.md', 'one\ntwo\n');
    const first = await start();
    const second = await start();
    const view = await api<FileView>(first, 'GET', '/api/file?path=a.md');
    await api(first, 'POST', '/api/comments', { file: 'a.md', line: 1, text: 'from the first', contentHash: view.contentHash });
    await api(second, 'POST', '/api/comments', { file: 'a.md', line: 2, text: 'from the second', contentHash: view.contentHash });
    for (const server of [first, second]) {
      const { comments } = await api<CommentsResponse>(server, 'GET', '/api/comments');
      expect(comments.map((comment) => comment.text)).toEqual(['from the first', 'from the second']);
    }
  });

  it('streams a files-changed event when a markdown file changes on disk', async () => {
    await ws.write('a.md', 'one\n');
    const server = await start();
    const controller = new AbortController();
    const response = await fetch(`http://127.0.0.1:${server.port}/api/events?token=tok`, {
      signal: controller.signal,
    });
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let received = decoder.decode((await reader.read()).value);
    expect(received).toContain('event: ready');

    await ws.write('a.md', 'two\n');
    while (!received.includes('event: files-changed')) {
      received += decoder.decode((await reader.read()).value);
    }
    expect(received).toContain('"paths":["a.md"]');
    controller.abort();
  });
});

describe('watchRoot', () => {
  it('groups changes into one event and reports only markdown and .gitignore files', async () => {
    await ws.write('docs/a.md', 'one\n');
    await ws.write('node_modules/pkg/README.md', 'x\n');
    const hub = new EventHub();
    const events: ServerEvent[] = [];
    hub.subscribe((event) => events.push(event));
    const watcher = watchRoot(ws.root, hub);
    await watcher.ready;
    try {
      await ws.write('docs/a.md', 'two\n');
      await ws.write('docs/new.md', 'new\n');
      await ws.write('.gitignore', 'x\n');
      await ws.write('notes.txt', 'x\n');
      await ws.write('node_modules/pkg/README.md', 'y\n');
      await waitFor(events, (event) => event.type === 'files-changed');
      await new Promise((resolve) => setTimeout(resolve, 300));
      const changed = events.filter((event) => event.type === 'files-changed');
      expect(changed).toEqual([{ type: 'files-changed', paths: ['.gitignore', 'docs/a.md', 'docs/new.md'] }]);
    } finally {
      await watcher.close();
    }
  });

  it('reports a deleted file', async () => {
    await ws.write('a.md', 'one\n');
    const hub = new EventHub();
    const events: ServerEvent[] = [];
    hub.subscribe((event) => events.push(event));
    const watcher = watchRoot(ws.root, hub);
    await watcher.ready;
    try {
      await ws.remove('a.md');
      const event = await waitFor(events, (candidate) => candidate.type === 'files-changed');
      expect(event).toEqual({ type: 'files-changed', paths: ['a.md'] });
    } finally {
      await watcher.close();
    }
  });

  it('reports a review change when another instance rewrites the state file', async () => {
    const hub = new EventHub();
    const events: ServerEvent[] = [];
    hub.subscribe((event) => events.push(event));
    const watcher = watchRoot(ws.root, hub);
    await watcher.ready;
    try {
      const temporary = `${stateFile(ws.root)}.other.tmp`;
      await fs.writeFile(temporary, '{}');
      await fs.rename(temporary, stateFile(ws.root));
      await waitFor(events, (event) => event.type === 'review-changed');
    } finally {
      await watcher.close();
    }
  });
});
````

- [ ] **Step 2: Run the test and check that it fails**

Run: `npx vitest run tests/server/start.test.ts`
Expected: FAIL, because `args.js`, `start.js` and `watcher.js` cannot be imported.

- [ ] **Step 3: Create `src/server/watcher.ts`**

The `ignored` function in chokidar is called twice: once without `stats` and once with them, so the extension filter only applies when `stats` says it is a file. The state directory is created before the watcher starts, because chokidar does not watch a directory that does not exist.

````ts
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import chokidar from 'chokidar';
import type { EventHub } from './events.js';
import { isAlwaysSkipped } from './ignore.js';
import { isMarkdown } from './scanner.js';
import { homeDir, reviewDir } from './store.js';

const DEBOUNCE_MS = 100;

export interface RootWatcher {
  ready: Promise<void>;
  close(): Promise<void>;
}

export function watchRoot(root: string, hub: EventHub): RootWatcher {
  const home = homeDir();
  const pending = new Set<string>();
  let filesTimer: NodeJS.Timeout | null = null;
  let stateTimer: NodeJS.Timeout | null = null;

  const files = chokidar.watch(root, {
    ignoreInitial: true,
    followSymlinks: false,
    ignored: (target, stats) => {
      if (target === home || target.startsWith(home + path.sep)) return true;
      if (path.relative(root, target).split(path.sep).some(isAlwaysSkipped)) return true;
      if (stats?.isFile()) return !isMarkdown(target) && path.basename(target) !== '.gitignore';
      return false;
    },
  });
  files.on('all', (event, target) => {
    if (event === 'addDir' || event === 'unlinkDir') return;
    pending.add(path.relative(root, target).split(path.sep).join('/'));
    filesTimer ??= setTimeout(() => {
      filesTimer = null;
      const paths = [...pending].sort();
      pending.clear();
      hub.emit({ type: 'files-changed', paths });
    }, DEBOUNCE_MS);
  });

  const stateDir = reviewDir(root);
  mkdirSync(stateDir, { recursive: true });
  const state = chokidar.watch(stateDir, { ignoreInitial: true, depth: 0 });
  state.on('all', (_event, target) => {
    if (path.basename(target) !== 'state.json') return;
    stateTimer ??= setTimeout(() => {
      stateTimer = null;
      hub.emit({ type: 'review-changed' });
    }, DEBOUNCE_MS);
  });

  const ready = Promise.all([
    new Promise<void>((resolve) => files.once('ready', () => resolve())),
    new Promise<void>((resolve) => state.once('ready', () => resolve())),
  ]).then(() => undefined);

  return {
    ready,
    async close() {
      if (filesTimer !== null) clearTimeout(filesTimer);
      if (stateTimer !== null) clearTimeout(stateTimer);
      await Promise.all([files.close(), state.close()]);
    },
  };
}
````

- [ ] **Step 4: Create `src/server/start.ts`**

````ts
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { serve } from '@hono/node-server';
import type { Hono } from 'hono';
import { createApp, type AppContext } from './app.js';
import { errorCode } from './errors.js';
import { EventHub } from './events.js';
import { assertReadableDir } from './files.js';
import { createToken } from './security.js';
import { touchRecent } from './store.js';
import { watchRoot } from './watcher.js';

const PORT_ATTEMPTS = 50;

export interface StartOptions {
  root: string;
  port: number;
  webDir: string | null;
  token?: string;
}

export interface RunningServer {
  root: string;
  port: number;
  token: string;
  url: string;
  ready: Promise<void>;
  close(): Promise<void>;
}

function tryListen(app: Hono, port: number): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }) as Server;
    server.once('error', reject);
    server.once('listening', () => resolve(server));
  });
}

async function listen(app: Hono, port: number): Promise<Server> {
  for (let attempt = 0; attempt < PORT_ATTEMPTS; attempt++) {
    try {
      return await tryListen(app, port === 0 ? 0 : port + attempt);
    } catch (error) {
      if (errorCode(error) !== 'EADDRINUSE' || port === 0) throw error;
    }
  }
  throw new Error(`No free port found in the range ${port}-${port + PORT_ATTEMPTS - 1}`);
}

export async function startServer(options: StartOptions): Promise<RunningServer> {
  let root = await assertReadableDir(options.root);
  const hub = new EventHub();
  let watcher = watchRoot(root, hub);
  await touchRecent(root);

  const ctx: AppContext = {
    token: options.token ?? createToken(),
    port: options.port,
    webDir: options.webDir,
    hub,
    getRoot: () => root,
    setRoot: async (dir) => {
      const next = await assertReadableDir(dir);
      if (next !== root) {
        await watcher.close();
        root = next;
        watcher = watchRoot(root, hub);
      }
      await touchRecent(root);
      hub.emit({ type: 'review-changed' });
    },
  };
  const server = await listen(createApp(ctx), options.port);
  ctx.port = (server.address() as AddressInfo).port;

  return {
    root,
    port: ctx.port,
    token: ctx.token,
    url: `http://127.0.0.1:${ctx.port}/?token=${ctx.token}`,
    ready: watcher.ready,
    async close() {
      await watcher.close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
````

- [ ] **Step 5: Create `src/server/args.ts`**

````ts
import { parseArgs } from 'node:util';

export const DEFAULT_PORT = 4477;

export const USAGE = `Usage: docsreview [directory] [--port <n>] [--no-open]

  directory   working directory with .md files (defaults to the current directory)
  --port <n>  server port (default ${DEFAULT_PORT}; if busy, the next free one)
  --no-open   do not open the browser
  --help      show this help`;

export interface CliArgs {
  root: string;
  port: number;
  open: boolean;
  help: boolean;
}

export function parseCliArgs(argv: string[]): CliArgs {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      options: {
        port: { type: 'string' },
        'no-open': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
      allowPositionals: true,
    });
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : String(error));
  }
  const { values, positionals } = parsed;
  if (positionals.length > 1) throw new Error('Provide at most one directory');

  let port = DEFAULT_PORT;
  if (values.port !== undefined) {
    port = Number(values.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error(`Invalid port: ${values.port}`);
    }
  }
  return {
    root: positionals[0] ?? process.cwd(),
    port,
    open: values['no-open'] !== true,
    help: values.help === true,
  };
}
````

- [ ] **Step 6: Create `src/server/cli.ts`**

The first line must be exactly `#!/usr/bin/env node`; the compiler carries it over to `dist/server/cli.js`. The frontend directory is `dist/web`, next to `dist/server`.

````ts
#!/usr/bin/env node
import { fileURLToPath } from 'node:url';
import open from 'open';
import { parseCliArgs, USAGE, type CliArgs } from './args.js';
import { HttpError } from './errors.js';
import { startServer, type RunningServer } from './start.js';

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

async function main(): Promise<void> {
  let args: CliArgs;
  try {
    args = parseCliArgs(process.argv.slice(2));
  } catch (error) {
    fail(`${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`);
  }
  if (args.help) {
    console.log(USAGE);
    return;
  }

  const webDir = fileURLToPath(new URL('../web', import.meta.url));
  let server: RunningServer;
  try {
    server = await startServer({ root: args.root, port: args.port, webDir });
  } catch (error) {
    if (error instanceof HttpError) fail(error.message);
    throw error;
  }

  console.log(`DocsReview is running: ${server.url}`);
  console.log(`Working directory: ${server.root}`);
  console.log('Stop: Ctrl+C');
  if (args.open) await open(server.url);

  const shutdown = (): void => {
    void server.close().finally(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

await main();
````

- [ ] **Step 7: Run the test and check that it passes**

Run: `npx vitest run tests/server/start.test.ts`
Expected: PASS, 12 tests.

- [ ] **Step 8: Run all tests and check types**

Run: `npm test && npm run typecheck`
Expected: PASS, 135 tests in 9 files; no type errors.

- [ ] **Step 9: Check the CLI**

Run: `npx tsc -p tsconfig.server.json && node dist/server/cli.js --help`
Expected: text starting with `Usage: docsreview [directory] [--port <n>] [--no-open]`.

Run: `node dist/server/cli.js /no/such/directory --no-open; echo "code: $?"`
Expected: `Directory does not exist or cannot be read: /no/such/directory` and `code: 1`.

Run: `node dist/server/cli.js --port abc; echo "code: $?"`
Expected: `Invalid port: abc`, the help text and `code: 1`.

- [ ] **Step 10: Commit**

```bash
git add src/server/watcher.ts src/server/start.ts src/server/args.ts src/server/cli.ts tests/server/start.test.ts
git commit -m "feat: add file watcher, server startup and CLI"
```

---

### Task 9: Frontend libraries

**Files:**
- Create: `src/web/strings.ts`
- Create: `src/web/lib/frontmatter.ts`
- Create: `src/web/lib/blocks.ts`
- Create: `src/web/lib/render.ts`
- Create: `src/web/lib/tree.ts`
- Create: `src/web/lib/route.ts`
- Test: `tests/web/render.test.ts`
- Test: `tests/web/lib.test.ts`

**Interfaces:**
- Consumes: `splitLines` from `src/core/lines.ts`; `FileEntry` from `src/core/types.ts`.
- Produces:
  - `t` (an object with the interface texts) and `needsCheckQuestion(count: number): string` from `src/web/strings.ts`
  - `interface FrontmatterEntry { key: string; value: string; line: number; endLine: number }`
  - `interface Frontmatter { entries: FrontmatterEntry[]; endLine: number }` (`endLine` is the line of the closing `---`)
  - `parseFrontmatter(lines: string[]): Frontmatter | null`
  - `interface BlockRange { start: number; end: number }`
  - `findBlockIndex(blocks: BlockRange[], line: number): number` (`-1` when there are no blocks)
  - `renderMarkdown(content: string): string` (HTML; every commentable element has the attributes `data-block`, `data-line-start`, `data-line-end`; code lines are `<span class="code-line">`)
  - `interface TreeNode { name: string; path: string; file: FileEntry | null; ignored: boolean; openComments: number; children: TreeNode[] }`
  - `buildTree(files: FileEntry[]): TreeNode[]`
  - `type Tab = 'files' | 'comments'`, `interface Route { tab: Tab; file: string | null }`
  - `parseRoute(hash: string): Route`, `formatRoute(route: Route): string`

- [ ] **Step 1: Write the failing tests**

Create `tests/web/render.test.ts`:

````ts
import { describe, expect, it } from 'vitest';
import { splitLines } from '../../src/core/lines.js';
import { parseFrontmatter } from '../../src/web/lib/frontmatter.js';
import { renderMarkdown } from '../../src/web/lib/render.js';

function blocks(html: string): Array<[string, number, number]> {
  return [...html.matchAll(/<(\w+)[^>]*\bdata-block=""[^>]*>/g)].map((match) => {
    const tag = match[0];
    const start = Number(/data-line-start="(\d+)"/.exec(tag)![1]);
    const end = Number(/data-line-end="(\d+)"/.exec(tag)![1]);
    return [match[1]!, start, end];
  });
}

const DOCUMENT = [
  '# Title', // 1
  '', // 2
  'Para line one', // 3
  'para line two', // 4
  '', // 5
  '- item a', // 6
  '- item b', // 7
  '  - nested', // 8
  '', // 9
  '| h1 | h2 |', // 10
  '|----|----|', // 11
  '| c1 | c2 |', // 12
  '', // 13
  '```sh', // 14
  'npx docsreview', // 15
  '', // 16
  'echo done', // 17
  '```', // 18
  '', // 19
  '> quote', // 20
  '', // 21
  '---', // 22
].join('\n');

describe('renderMarkdown', () => {
  it('marks every commentable block with its source line range', () => {
    expect(blocks(renderMarkdown(DOCUMENT))).toEqual([
      ['h1', 1, 1],
      ['p', 3, 4],
      ['li', 6, 6],
      ['li', 7, 9],
      ['li', 8, 9],
      ['tr', 10, 10],
      ['tr', 12, 12],
      ['span', 15, 15],
      ['span', 16, 16],
      ['span', 17, 17],
      ['p', 20, 20],
      ['hr', 22, 22],
    ]);
  });

  it('renders each line of a fenced code block separately and keeps the language', () => {
    const html = renderMarkdown(DOCUMENT);
    expect(html).toContain('<pre class="code-block" data-line-start="14" data-line-end="18" data-lang="sh">');
    expect(html).toContain('<span class="code-line" data-block="" data-line-start="15" data-line-end="15">npx docsreview</span>');
    expect(html).toContain('<span class="code-line" data-block="" data-line-start="16" data-line-end="16"></span>');
  });

  it('numbers the lines of an indented code block', () => {
    expect(blocks(renderMarkdown('para\n\n    first\n    second\n'))).toEqual([
      ['p', 1, 1],
      ['span', 3, 3],
      ['span', 4, 4],
    ]);
  });

  it('numbers code lines inside a list item and in a fence that is never closed', () => {
    expect(blocks(renderMarkdown('- item\n\n  ```\n  code\n  ```\n')).filter(([tag]) => tag === 'span')).toEqual([
      ['span', 4, 4],
    ]);
    expect(blocks(renderMarkdown('```\ncode'))).toEqual([['span', 2, 2]]);
  });

  it('uses the same line numbers for CRLF files and files without a trailing newline', () => {
    const expected = [
      ['h1', 1, 1],
      ['p', 3, 3],
    ];
    expect(blocks(renderMarkdown('# T\r\n\r\npara\r\n'))).toEqual(expected);
    expect(blocks(renderMarkdown('# T\n\npara'))).toEqual(expected);
    expect(splitLines('# T\r\n\r\npara\r\n')).toHaveLength(3);
  });

  it('shows HTML and XML tags from the file as text', () => {
    const html = renderMarkdown('<HARD-GATE>\nstop\n</HARD-GATE>\n\n<script>alert(1)</script>\n');
    expect(html).toContain('&lt;HARD-GATE&gt;');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>');
  });

  it('does not load images and opens links in a new tab without a referrer', () => {
    const html = renderMarkdown('![alt](https://example.com/x.png)\n\n[link](https://example.com)\n\n[bad](javascript:alert(1))\n');
    expect(html).not.toContain('<img');
    expect(html).toContain('<a href="https://example.com" target="_blank" rel="noopener noreferrer">link</a>');
    expect(html).not.toContain('href="javascript:');
  });

  it('renders frontmatter as a table and offsets the body lines', () => {
    const html = renderMarkdown('---\nname: deploy\ndescription: Use when\n  deploying <things>\n---\n\n# Title\n');
    expect(html).toContain('<table class="frontmatter" data-line-start="1" data-line-end="5">');
    expect(html).toContain('<th>name</th><td>deploy</td>');
    expect(html).toContain('<td>Use when\ndeploying &lt;things&gt;</td>');
    expect(blocks(html)).toEqual([
      ['tr', 2, 2],
      ['tr', 3, 4],
      ['h1', 7, 7],
    ]);
  });

  it('renders a file as plain markdown when the frontmatter is never closed', () => {
    const html = renderMarkdown('---\nname: deploy\n\ntext\n');
    expect(html).not.toContain('class="frontmatter"');
    expect(html).toContain('<hr');
  });

  it('renders an empty file as nothing', () => {
    expect(renderMarkdown('')).toBe('');
  });
});

describe('parseFrontmatter', () => {
  it('returns null without an opening or a closing delimiter', () => {
    expect(parseFrontmatter(['# Title'])).toBeNull();
    expect(parseFrontmatter(['---', 'name: x'])).toBeNull();
    expect(parseFrontmatter([])).toBeNull();
  });

  it('splits keys and values and records their lines', () => {
    expect(parseFrontmatter(['---', 'name: deploy', 'description: "Use: when"', '---', 'body'])).toEqual({
      entries: [
        { key: 'name', value: 'deploy', line: 2, endLine: 2 },
        { key: 'description', value: '"Use: when"', line: 3, endLine: 3 },
      ],
      endLine: 4,
    });
  });

  it('attaches continuation lines to the previous key', () => {
    const result = parseFrontmatter(['---', 'description: >', '  first', '  second', 'name: x', '---']);
    expect(result!.entries).toEqual([
      { key: 'description', value: '>\nfirst\nsecond', line: 2, endLine: 4 },
      { key: 'name', value: 'x', line: 5, endLine: 5 },
    ]);
  });

  it('keeps a line that comes before any key', () => {
    expect(parseFrontmatter(['---', '# comment', 'name: x', '---'])!.entries[0]).toEqual({
      key: '',
      value: '# comment',
      line: 2,
      endLine: 2,
    });
  });

  it('accepts an empty block and CRLF line endings already split by splitLines', () => {
    expect(parseFrontmatter(['---', '---'])).toEqual({ entries: [], endLine: 2 });
    expect(parseFrontmatter(splitLines('---\r\nname: x\r\n---\r\n'))!.entries).toHaveLength(1);
  });
});
````

Create `tests/web/lib.test.ts`:

````ts
import { describe, expect, it } from 'vitest';
import type { FileEntry } from '../../src/core/types.js';
import { findBlockIndex } from '../../src/web/lib/blocks.js';
import { formatRoute, parseRoute } from '../../src/web/lib/route.js';
import { buildTree } from '../../src/web/lib/tree.js';
import { needsCheckQuestion } from '../../src/web/strings.js';

function entry(path: string, overrides: Partial<FileEntry> = {}): FileEntry {
  return { path, openComments: 0, ignored: false, roundStatus: 'unchanged', ...overrides };
}

describe('findBlockIndex', () => {
  const blocks = [
    { start: 1, end: 1 },
    { start: 3, end: 4 },
    { start: 7, end: 9 },
    { start: 8, end: 9 },
    { start: 12, end: 12 },
  ];

  it('returns the block that contains the line', () => {
    expect(findBlockIndex(blocks, 4)).toBe(1);
  });

  it('prefers the innermost of nested blocks', () => {
    expect(findBlockIndex(blocks, 8)).toBe(3);
    expect(findBlockIndex(blocks, 7)).toBe(2);
  });

  it('falls back to the nearest block above a line that belongs to no block', () => {
    expect(findBlockIndex(blocks, 5)).toBe(1);
    expect(findBlockIndex(blocks, 11)).toBe(3);
    expect(findBlockIndex(blocks, 99)).toBe(4);
  });

  it('falls back to the first block for a line above every block', () => {
    expect(findBlockIndex([{ start: 3, end: 4 }], 1)).toBe(0);
  });

  it('returns -1 when there are no blocks', () => {
    expect(findBlockIndex([], 1)).toBe(-1);
  });
});

describe('buildTree', () => {
  it('nests files in directories, directories first, sorted by name', () => {
    const tree = buildTree([entry('README.md'), entry('docs/b.md'), entry('docs/adr/0001.md'), entry('docs/a.md')]);
    expect(tree.map((node) => node.name)).toEqual(['docs', 'README.md']);
    const docs = tree[0]!;
    expect(docs).toMatchObject({ path: 'docs', file: null });
    expect(docs.children.map((node) => node.name)).toEqual(['adr', 'a.md', 'b.md']);
    expect(docs.children[0]!.children[0]).toMatchObject({ name: '0001.md', path: 'docs/adr/0001.md' });
  });

  it('marks a directory as ignored only when everything inside it is ignored', () => {
    const tree = buildTree([
      entry('vendor/pkg/README.md', { ignored: true }),
      entry('docs/a.md'),
      entry('docs/local.md', { ignored: true }),
    ]);
    expect(tree.map((node) => [node.name, node.ignored])).toEqual([
      ['docs', false],
      ['vendor', true],
    ]);
    expect(tree[1]!.children[0]).toMatchObject({ name: 'pkg', ignored: true });
  });

  it('sums open comments of the files inside a directory', () => {
    const tree = buildTree([
      entry('docs/a.md', { openComments: 2 }),
      entry('docs/adr/0001.md', { openComments: 1 }),
      entry('README.md'),
    ]);
    expect(tree.map((node) => [node.name, node.openComments])).toEqual([
      ['docs', 3],
      ['README.md', 0],
    ]);
  });

  it('returns an empty tree for no files', () => {
    expect(buildTree([])).toEqual([]);
  });
});

describe('route', () => {
  it('defaults to the files tab with nothing selected', () => {
    expect(parseRoute('')).toEqual({ tab: 'files', file: null });
  });

  it('round-trips a file name with spaces, accented letters and a hash sign', () => {
    const route = { tab: 'comments' as const, file: 'docs/Rollout plan café #2.md' };
    expect(parseRoute(formatRoute(route))).toEqual(route);
  });

  it('falls back to the files tab for an unknown tab', () => {
    expect(parseRoute('#tab=settings&file=a.md')).toEqual({ tab: 'files', file: 'a.md' });
  });
});

describe('needsCheckQuestion', () => {
  it('uses the right singular and plural form', () => {
    expect(needsCheckQuestion(1)).toBe('1 comment from the previous round has a changed line.');
    expect(needsCheckQuestion(2)).toBe('2 comments from the previous round have a changed line.');
    expect(needsCheckQuestion(5)).toBe('5 comments from the previous round have a changed line.');
    expect(needsCheckQuestion(12)).toBe('12 comments from the previous round have a changed line.');
    expect(needsCheckQuestion(22)).toBe('22 comments from the previous round have a changed line.');
  });
});
````

- [ ] **Step 2: Run the tests and check that they fail**

Run: `npx vitest run tests/web`
Expected: FAIL, because the modules from `src/web` cannot be imported.

- [ ] **Step 3: Create `src/web/strings.ts`**

````ts
export const t = {
  appName: 'DocsReview',
  tabFiles: 'Files',
  tabComments: 'Comments',
  changeDir: 'Change directory',
  connectionLost: 'No connection to the server. Retrying…',
  dismiss: 'Dismiss',

  showIgnored: 'Show ignored',
  showResolved: 'Show resolved',
  noFiles: 'No .md files in this directory.',
  noFilesHint: 'If the files are ignored by git, turn on "Show ignored" above the file tree.',
  selectFile: 'Select a file from the tree on the left.',
  fileMissing: 'The file does not exist.',
  tooLarge: 'The file is larger than 1 MB, so it is shown only as raw text.',
  statusChanged: 'changed',
  statusNew: 'new',
  raw: 'Raw',
  render: 'Render',
  addComment: 'Add comment',

  commentPlaceholder: 'Comment text',
  save: 'Save',
  cancel: 'Cancel',
  saveHint: 'Cmd/Ctrl+Enter saves, Esc cancels',
  edit: 'Edit',
  remove: 'Delete',
  resolve: 'Resolve',
  reopen: 'Reopen',
  stillValid: 'Still valid',
  open: 'open',
  resolved: 'resolved',
  handedOff: 'handed off',
  lineChanged: 'line changed',
  needsCheck: 'needs check',
  was: 'was:',
  missingFile: 'file does not exist',
  fileChangedWhileCommenting: 'The file changed while you were writing. Check the line and save the comment again.',

  filterOpen: 'Open',
  filterResolved: 'Resolved',
  filterAll: 'All',
  groupNeedsCheck: 'Needs check',
  removeResolved: 'Delete resolved',
  noComments: 'No comments.',
  output: 'Output',
  noOpenComments: 'No open comments',
  copy: 'Copy',
  copied: 'Copied. A new round has started.',
  copyFailed: 'Could not copy to the clipboard. The round was not started.',
  copyAnyway: 'Copy anyway?',
  showThem: 'Show them',

  pickerTitle: 'Change working directory',
  recent: 'Recent',
  browse: 'Browse',
  parentDir: '.. (parent directory)',
  chooseThis: 'Choose this directory',
  noSubdirs: 'No subdirectories.',
};

export function needsCheckQuestion(count: number): string {
  if (count === 1) return '1 comment from the previous round has a changed line.';
  return `${count} comments from the previous round have a changed line.`;
}
````

- [ ] **Step 4: Create `src/web/lib/frontmatter.ts`**

````ts
export interface FrontmatterEntry {
  key: string;
  value: string;
  line: number;
  endLine: number;
}

export interface Frontmatter {
  entries: FrontmatterEntry[];
  endLine: number;
}

const DELIMITER = '---';
const KEY_PATTERN = /^([A-Za-z0-9_-]+):\s?(.*)$/;

export function parseFrontmatter(lines: string[]): Frontmatter | null {
  if (lines[0]?.trimEnd() !== DELIMITER) return null;
  const closing = lines.findIndex((line, index) => index > 0 && line.trimEnd() === DELIMITER);
  if (closing === -1) return null;

  const entries: FrontmatterEntry[] = [];
  for (let index = 1; index < closing; index++) {
    const text = lines[index]!;
    const lineNumber = index + 1;
    const match = KEY_PATTERN.exec(text);
    const previous = entries.at(-1);
    if (match !== null) {
      entries.push({ key: match[1]!, value: match[2]!, line: lineNumber, endLine: lineNumber });
    } else if (previous !== undefined) {
      previous.value = previous.value === '' ? text.trim() : `${previous.value}\n${text.trim()}`;
      previous.endLine = lineNumber;
    } else {
      entries.push({ key: '', value: text.trim(), line: lineNumber, endLine: lineNumber });
    }
  }
  return { entries, endLine: closing + 1 };
}
````

- [ ] **Step 5: Create `src/web/lib/blocks.ts`**

A comment goes under the innermost block that contains its line. A line that belongs to no block (blank, table separator, code block fence) goes under the nearest block above it.

````ts
export interface BlockRange {
  start: number;
  end: number;
}

export function findBlockIndex(blocks: BlockRange[], line: number): number {
  let containing = -1;
  let preceding = -1;
  for (let index = 0; index < blocks.length; index++) {
    const block = blocks[index]!;
    if (block.start <= line && line <= block.end) {
      const best = blocks[containing];
      if (best === undefined || block.end - block.start <= best.end - best.start) containing = index;
    }
    if (block.start <= line) {
      const best = blocks[preceding];
      if (best === undefined || block.start >= best.start) preceding = index;
    }
  }
  if (containing !== -1) return containing;
  if (preceding !== -1) return preceding;
  return blocks.length > 0 ? 0 : -1;
}
````

- [ ] **Step 6: Create `src/web/lib/render.ts`**

markdown-it 15 exports the class as the default export and the types as named exports (`MarkdownIt`, `RendererRule`). `token.map` is `[first line counting from 0, line after the block]`, so the 1-based range is `map[0] + 1` to `map[1]`. A paragraph inside a tight list has `hidden: true` and does not get `data-block`; the list item is the commentable element then.

````ts
import Markdown, { type MarkdownIt, type RendererRule } from 'markdown-it';
import { splitLines } from '../../core/lines.js';
import { parseFrontmatter, type Frontmatter } from './frontmatter.js';

interface RenderEnv {
  lineOffset?: number;
}

const COMMENTABLE = new Set(['heading_open', 'paragraph_open', 'list_item_open', 'tr_open', 'hr']);

function createMarkdown(): MarkdownIt {
  const md = new Markdown({ html: false, linkify: false });
  md.disable('image');

  md.core.ruler.push('source_lines', (state) => {
    const offset = (state.env as RenderEnv).lineOffset ?? 0;
    for (const token of state.tokens) {
      if (token.map === null) continue;
      if (token.nesting !== 1 && token.type !== 'hr') continue;
      token.attrSet('data-line-start', String(token.map[0] + 1 + offset));
      token.attrSet('data-line-end', String(token.map[1] + offset));
      if (COMMENTABLE.has(token.type) && !token.hidden) token.attrSet('data-block', '');
    }
  });

  const renderCode: RendererRule = (tokens, index, _options, env) => {
    const token = tokens[index]!;
    const offset = (env as RenderEnv).lineOffset ?? 0;
    const [start, end] = token.map ?? [0, 0];
    const firstLine = start + 1 + offset + (token.type === 'fence' ? 1 : 0);
    const lines = token.content.split('\n');
    if (lines.at(-1) === '') lines.pop();
    const body = lines
      .map((line, lineIndex) => {
        const number = firstLine + lineIndex;
        return `<span class="code-line" data-block="" data-line-start="${number}" data-line-end="${number}">${md.utils.escapeHtml(line)}</span>`;
      })
      .join('');
    const language = token.type === 'fence' ? token.info.trim().split(/\s+/)[0] ?? '' : '';
    const languageAttr = language === '' ? '' : ` data-lang="${md.utils.escapeHtml(language)}"`;
    return `<pre class="code-block" data-line-start="${start + 1 + offset}" data-line-end="${end + offset}"${languageAttr}><code>${body}</code></pre>\n`;
  };
  md.renderer.rules.fence = renderCode;
  md.renderer.rules.code_block = renderCode;

  const defaultLinkOpen = md.renderer.rules.link_open;
  md.renderer.rules.link_open = (tokens, index, options, env, self) => {
    tokens[index]!.attrSet('target', '_blank');
    tokens[index]!.attrSet('rel', 'noopener noreferrer');
    return defaultLinkOpen ? defaultLinkOpen(tokens, index, options, env, self) : self.renderToken(tokens, index, options);
  };

  return md;
}

const markdown = createMarkdown();

function renderFrontmatter(frontmatter: Frontmatter): string {
  const rows = frontmatter.entries
    .map(
      (entry) =>
        `<tr data-block="" data-line-start="${entry.line}" data-line-end="${entry.endLine}">` +
        `<th>${markdown.utils.escapeHtml(entry.key)}</th><td>${markdown.utils.escapeHtml(entry.value)}</td></tr>`,
    )
    .join('\n');
  return `<table class="frontmatter" data-line-start="1" data-line-end="${frontmatter.endLine}"><tbody>\n${rows}\n</tbody></table>\n`;
}

export function renderMarkdown(content: string): string {
  const lines = splitLines(content);
  const frontmatter = parseFrontmatter(lines);
  if (frontmatter === null) return markdown.render(lines.join('\n'), { lineOffset: 0 });
  const body = lines.slice(frontmatter.endLine).join('\n');
  return renderFrontmatter(frontmatter) + markdown.render(body, { lineOffset: frontmatter.endLine });
}
````

- [ ] **Step 7: Create `src/web/lib/tree.ts`**

````ts
import type { FileEntry } from '../../core/types.js';

export interface TreeNode {
  name: string;
  path: string;
  file: FileEntry | null;
  ignored: boolean;
  openComments: number;
  children: TreeNode[];
}

function finish(nodes: TreeNode[]): { ignored: boolean; openComments: number } {
  nodes.sort((a, b) => {
    if ((a.file === null) !== (b.file === null)) return a.file === null ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  let ignored = nodes.length > 0;
  let openComments = 0;
  for (const node of nodes) {
    if (node.file === null) Object.assign(node, finish(node.children));
    if (!node.ignored) ignored = false;
    openComments += node.openComments;
  }
  return { ignored, openComments };
}

export function buildTree(files: FileEntry[]): TreeNode[] {
  const roots: TreeNode[] = [];
  const dirs = new Map<string, TreeNode>();
  for (const file of files) {
    const parts = file.path.split('/');
    let siblings = roots;
    for (let index = 0; index < parts.length - 1; index++) {
      const dirPath = parts.slice(0, index + 1).join('/');
      let dir = dirs.get(dirPath);
      if (dir === undefined) {
        dir = { name: parts[index]!, path: dirPath, file: null, ignored: false, openComments: 0, children: [] };
        dirs.set(dirPath, dir);
        siblings.push(dir);
      }
      siblings = dir.children;
    }
    siblings.push({
      name: parts.at(-1)!,
      path: file.path,
      file,
      ignored: file.ignored,
      openComments: file.openComments,
      children: [],
    });
  }
  finish(roots);
  return roots;
}
````

- [ ] **Step 8: Create `src/web/lib/route.ts`**

````ts
export type Tab = 'files' | 'comments';

export interface Route {
  tab: Tab;
  file: string | null;
}

export function parseRoute(hash: string): Route {
  const params = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
  return {
    tab: params.get('tab') === 'comments' ? 'comments' : 'files',
    file: params.get('file') || null,
  };
}

export function formatRoute(route: Route): string {
  const params = new URLSearchParams();
  params.set('tab', route.tab);
  if (route.file !== null) params.set('file', route.file);
  return `#${params.toString()}`;
}
````

- [ ] **Step 9: Run the tests and check that they pass**

Run: `npx vitest run tests/web`
Expected: PASS, 28 tests in 2 files.

- [ ] **Step 10: Run all tests and check types**

Run: `npm test && npm run typecheck`
Expected: PASS, 163 tests in 11 files; no type errors.

- [ ] **Step 11: Commit**

```bash
git add src/web/strings.ts src/web/lib/frontmatter.ts src/web/lib/blocks.ts src/web/lib/render.ts src/web/lib/tree.ts src/web/lib/route.ts tests/web/render.test.ts tests/web/lib.test.ts
git commit -m "feat: add markdown rendering with source lines and frontend helpers"
```

---

### Task 10: The "Files" view

After this task the tool can be run: file tree, RAW and RENDER panes, comments in both panes, scroll sync. The "Comments" tab, handoff and changing the directory arrive in Task 11, so the "Change directory" button in the empty state does nothing yet.

**Files:**
- Create: `playwright.config.ts`
- Create: `tests/e2e/prepare.mjs`
- Test: `tests/e2e/comments.spec.ts`
- Test: `tests/e2e/ignored.spec.ts`
- Create: `vite.config.ts`
- Create: `src/web/index.html`
- Create: `src/web/main.ts`
- Create: `src/web/style.css`
- Create: `src/web/api.ts`
- Create: `src/web/state.ts`
- Create: `src/web/lib/scrollSync.ts`
- Create: `src/web/components/CommentForm.vue`
- Create: `src/web/components/CommentBadges.vue`
- Create: `src/web/components/CommentActions.vue`
- Create: `src/web/components/CommentCard.vue`
- Create: `src/web/components/RawPane.vue`
- Create: `src/web/components/RenderPane.vue`
- Create: `src/web/components/FileTreeNode.vue`
- Create: `src/web/components/FileTree.vue`
- Create: `src/web/components/FilesView.vue`
- Create: `src/web/App.vue`

**Interfaces:**
- Consumes: API from Task 7; `renderMarkdown`, `findBlockIndex`, `buildTree`, `parseRoute`, `formatRoute`, `t`; types from `src/core/types.ts`; `splitLines`.
- Produces from `src/web/api.ts`:
  - `class ApiError extends Error { status: number }` (`status` 0 means no connection)
  - `initToken(): void`
  - `api.session()`, `api.setRoot(path)`, `api.dirs(path?)`, `api.setShowIgnored(value)`, `api.files()`, `api.file(path)`, `api.comments()`, `api.addComment(file, line, text, contentHash)`, `api.patchComment(id, patch)`, `api.deleteComment(id)`, `api.deleteResolved()`, `api.handoff()`
  - `interface CommentPatch { text?: string; status?: CommentStatus; checked?: true }`
  - `openEvents(onChange: () => void, onStatus: (connected: boolean) => void): EventSource`
- Produces from `src/web/state.ts`:
  - `store` (reactive): `session`, `files`, `fileView`, `fileError`, `comments`, `route`, `focusLine`, `connected`, `showResolved`, `draft`, `error`, `notice`
  - `interface Draft { line: number; pane: 'raw' | 'render'; text: string }`
  - `init(): Promise<void>`, `refresh(): Promise<void>`
  - `navigate(change: Partial<Route>): void`, `openFile(path: string, line?: number | null): void`
  - `startDraft(line: number, pane: Draft['pane']): void`, `submitDraft(text: string): Promise<void>`
  - `updateComment(id: string, patch: CommentPatch): Promise<boolean>`, `removeComment(id: string): Promise<boolean>`, `removeResolved(): Promise<boolean>`
  - `setShowIgnored(value: boolean): Promise<boolean>`, `changeRoot(path: string): Promise<boolean>`, `copyAndHandOff(): Promise<boolean>`
- Produces from `src/web/lib/scrollSync.ts`: `topLine(pane: HTMLElement): number | null`, `scrollToLine(pane: HTMLElement, line: number): void`, `syncScroll(first: HTMLElement, second: HTMLElement): () => void`
- Produces components:
  - `CommentForm`: props `initial: string`; events `submit(text)`, `cancel()`, `change(text)`
  - `CommentBadges`: props `comment: CommentView`
  - `CommentActions`: props `comment: CommentView`, `editable?: boolean`; event `edit()`
  - `CommentCard`: props `comment: CommentView`
  - `RawPane`, `RenderPane`: props `view: FileView`, `comments: CommentView[]`; `RenderPane` emits `rendered()`
  - `FileTree` (no props), `FileTreeNode`: props `node: TreeNode`, `toggled: Set<string>`, `collapseIgnored: boolean`; event `toggle(path)`
  - `FilesView`: event `change-dir()`
- Classes and attributes the end-to-end tests rely on: `.file-path`, `.tree-file`, `.tree-file.ignored`, `.count`, `[data-pane="raw"]`, `[data-pane="render"]`, `.raw-line`, `.raw-line.changed`, `.comment`, `.comment.resolved`, `.comment.needs-check`, `.main .empty`, `.root`.

- [ ] **Step 1: Install the browser for Playwright**

Run: `npx playwright install chromium`
Expected: Chromium is downloaded or already present.

- [ ] **Step 2: Create `tests/e2e/prepare.mjs`**

The script creates the working directory and the state directory for one server instance from scratch. The `ignored` variant has a working directory that the parent repository ignores. Task 11 will use the `round` variant.

````js
import fs from 'node:fs/promises';
import path from 'node:path';

const name = process.argv[2];
if (name === undefined) throw new Error('usage: node tests/e2e/prepare.mjs <name>');

const work = path.resolve('tests/e2e/.work', name);
const guide = ['# Guide', '', 'Run `npm start`.', '', '- first step', '- second step', ''].join('\n');

await fs.rm(work, { recursive: true, force: true });
await fs.mkdir(path.join(work, 'root/docs'), { recursive: true });
await fs.mkdir(path.join(work, 'home'), { recursive: true });
await fs.writeFile(path.join(work, 'root/docs/guide.md'), guide);

if (name === 'comments') {
  await fs.writeFile(path.join(work, 'root/docs/Rollout plan café #2.md'), '# Plan\n\nPlan contents.\n');
}

if (name === 'ignored') {
  await fs.mkdir(path.join(work, '.git'));
  await fs.writeFile(path.join(work, '.gitignore'), 'root/\n');
}
````

- [ ] **Step 3: Create `playwright.config.ts`**

Each test file has its own server instance so that tests do not share comments.

````ts
import path from 'node:path';
import { defineConfig } from '@playwright/test';

const servers = [
  { name: 'comments', port: 4599 },
  { name: 'ignored', port: 4600 },
];

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  workers: 1,
  use: {
    permissions: ['clipboard-read', 'clipboard-write'],
  },
  webServer: servers.map(({ name, port }) => ({
    command: `node tests/e2e/prepare.mjs ${name} && node dist/server/cli.js tests/e2e/.work/${name}/root --no-open --port ${port}`,
    url: `http://127.0.0.1:${port}/`,
    reuseExistingServer: false,
    env: {
      DOCSREVIEW_TOKEN: 'e2e',
      DOCSREVIEW_HOME: path.resolve('tests/e2e/.work', name, 'home'),
    },
  })),
});
````

- [ ] **Step 4: Write the end-to-end tests that fail**

Create `tests/e2e/comments.spec.ts`:

````ts
import fs from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const ROOT = path.resolve('tests/e2e/.work/comments/root');
const GUIDE = path.join(ROOT, 'docs/guide.md');
const PLAN = 'docs/Rollout plan café #2.md';

test.use({ baseURL: 'http://127.0.0.1:4599' });

test('comments from both panes are shared, editable and persistent', async ({ page }) => {
  await page.goto('/?token=e2e');
  await page.locator('.tree-file', { hasText: 'guide.md' }).click();
  await expect(page.locator('.file-path')).toHaveText('docs/guide.md');

  const raw = page.locator('[data-pane="raw"]');
  const render = page.locator('[data-pane="render"]');
  const field = page.getByPlaceholder('Comment text');

  await test.step('Esc cancels a draft and an empty comment cannot be saved', async () => {
    await raw.locator('.raw-line').nth(0).hover();
    await raw.getByRole('button', { name: 'Add comment: 1', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(field).toHaveCount(0);
  });

  await test.step('a comment added in the raw pane shows in both panes', async () => {
    await raw.locator('.raw-line').nth(2).hover();
    await raw.getByRole('button', { name: 'Add comment: 3', exact: true }).click();
    await field.fill('give the npx command');
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(raw.locator('.comment')).toHaveCount(1);
    await expect(render.locator('.comment')).toHaveText(/give the npx command/);
  });

  await test.step('a comment added on a rendered block lands on its source line', async () => {
    await render.locator('li', { hasText: 'second step' }).hover();
    await render.getByRole('button', { name: 'Add comment: 6', exact: true }).click();
    await field.fill('expand this step');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(raw.locator('.comment')).toHaveCount(2);
    await expect(page.locator('.tree-file', { hasText: 'guide.md' }).locator('.count')).toHaveText('2');
  });

  await test.step('editing changes the text in both panes', async () => {
    await raw.locator('.comment').first().getByRole('button', { name: 'Edit' }).click();
    await raw.locator('.comment').first().getByPlaceholder('Comment text').fill('give the npx docsreview command');
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(render.locator('.comment').first()).toContainText('give the npx docsreview command');
  });

  await test.step('comments survive a reload', async () => {
    await page.reload();
    await expect(page.locator('.file-path')).toHaveText('docs/guide.md');
    await expect(raw.locator('.comment')).toHaveCount(2);
  });

  await test.step('a resolved comment is hidden until resolved comments are shown', async () => {
    await raw.locator('.comment').first().getByRole('button', { name: 'Resolve' }).click();
    await expect(raw.locator('.comment')).toHaveCount(1);
    await page.getByLabel('Show resolved').check();
    await expect(raw.locator('.comment.resolved')).toContainText('resolved');
    await raw.locator('.comment.resolved').getByRole('button', { name: 'Delete' }).click();
    await expect(raw.locator('.comment')).toHaveCount(1);
  });
});

test('a draft is not lost when files change while typing', async ({ page }) => {
  await page.goto('/?token=e2e');
  await page.locator('.tree-file', { hasText: 'guide.md' }).click();
  const render = page.locator('[data-pane="render"]');
  const field = page.getByPlaceholder('Comment text');

  await render.locator('li', { hasText: 'first step' }).hover();
  await render.getByRole('button', { name: 'Add comment: 5', exact: true }).click();
  await field.fill('while typing');

  await fs.writeFile(path.join(ROOT, 'docs/later.md'), '# Later\n');
  await expect(page.locator('.tree-file', { hasText: 'later.md' })).toBeVisible();
  await expect(field).toHaveValue('while typing');

  const original = await fs.readFile(GUIDE, 'utf8');
  await fs.writeFile(GUIDE, `New first line.\n\n${original}`);
  await expect(render.locator('p', { hasText: 'New first line.' })).toBeVisible();
  await expect(field).toHaveValue('while typing');

  await fs.writeFile(GUIDE, original);
  await expect(render.locator('p', { hasText: 'New first line.' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(render.locator('.comment', { hasText: 'while typing' })).toBeVisible();
});

test('saving a comment on a file that just changed asks to check the line', async ({ page }) => {
  await page.goto('/?token=e2e');
  await page.locator('.tree-file', { hasText: 'guide.md' }).click();
  const raw = page.locator('[data-pane="raw"]');
  const field = page.getByPlaceholder('Comment text');

  await raw.locator('.raw-line').nth(0).hover();
  await raw.getByRole('button', { name: 'Add comment: 1', exact: true }).click();
  await field.fill('title to change');

  await page.route(/\/api\/file\?/, (route) => route.abort());
  const original = await fs.readFile(GUIDE, 'utf8');
  await fs.writeFile(GUIDE, `${original}\nAppended line.\n`);
  await expect(page.getByRole('alert')).toContainText('No connection');
  await page.unroute(/\/api\/file\?/);
  await page.getByRole('button', { name: 'Save' }).click();

  await expect(page.getByRole('alert')).toContainText('The file changed while you were typing');
  await expect(field).toHaveValue('title to change');
  await expect(raw.locator('.raw-line')).toHaveCount(8);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(raw.locator('.comment', { hasText: 'title to change' })).toBeVisible();
});

test('a file name with spaces, accented letters and a hash sign opens and survives a reload', async ({ page }) => {
  await page.goto('/?token=e2e');
  await page.locator('.tree-file', { hasText: 'Rollout plan café #2.md' }).click();
  await expect(page.locator('.file-path')).toHaveText(PLAN);
  await expect(page.locator('[data-pane="render"] h1')).toHaveText('Plan');

  await page.reload();
  await expect(page.locator('.file-path')).toHaveText(PLAN);

  await fs.rm(path.join(ROOT, PLAN));
  await expect(page.locator('.main .empty')).toHaveText('The file does not exist.');
  await expect(page.locator('.tree-file', { hasText: 'Rollout plan café #2.md' })).toHaveCount(0);
});
````

Create `tests/e2e/ignored.spec.ts`:

````ts
import { expect, test } from '@playwright/test';

test.use({ baseURL: 'http://127.0.0.1:4600' });

test('a working directory that git ignores points to the show-ignored switch', async ({ page }) => {
  await page.goto('/?token=e2e');
  await expect(page.locator('.main .empty')).toContainText('No .md files in this directory.');
  await expect(page.locator('.main .empty')).toContainText('Show ignored');

  await page.getByLabel('Show ignored').check();
  await expect(page.locator('.tree-file.ignored', { hasText: 'guide.md' })).toBeVisible();
  await expect(page.locator('.file-path')).toHaveText('docs/guide.md');
});
````

- [ ] **Step 5: Run the tests and check that they fail**

Run: `npm run test:e2e`
Expected: FAIL already at build time: `vite build` has no config or `index.html` yet.

- [ ] **Step 6: Create `vite.config.ts`**

````ts
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
  root: 'src/web',
  plugins: [vue()],
  build: { outDir: '../../dist/web', emptyOutDir: true },
  server: { proxy: { '/api': { target: 'http://127.0.0.1:4477', changeOrigin: true } } },
});
````

- [ ] **Step 7: Create `src/web/index.html`**

````html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="referrer" content="no-referrer" />
    <title>DocsReview</title>
  </head>
  <body>
    <div id="app"></div>
    <script type="module" src="./main.ts"></script>
  </body>
</html>
````

- [ ] **Step 8: Create `src/web/main.ts`**

````ts
import { createApp } from 'vue';
import App from './App.vue';
import './style.css';

createApp(App).mount('#app');
````

- [ ] **Step 9: Create `src/web/style.css`**

````css
:root {
  --bg: #ffffff;
  --bg-soft: #f5f6f8;
  --bg-hover: #e9ecf1;
  --border: #d5d9e0;
  --text: #1c2330;
  --text-soft: #5d6778;
  --accent: #2459d6;
  --accent-soft: #e6edfc;
  --changed: #fff3d1;
  --changed-edge: #e0a100;
  --danger: #b3261e;
  --danger-soft: #fbe9e7;
  --ok-soft: #e4f4e7;
  --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  color-scheme: light dark;
}

@media (prefers-color-scheme: dark) {
  :root {
    --bg: #171a20;
    --bg-soft: #1f232b;
    --bg-hover: #2a303a;
    --border: #353c48;
    --text: #e6e9ee;
    --text-soft: #9aa4b5;
    --accent: #7da2ff;
    --accent-soft: #24304d;
    --changed: #3d3319;
    --changed-edge: #d9a514;
    --danger: #ff8a80;
    --danger-soft: #45221f;
    --ok-soft: #1f3a26;
  }
}

* {
  box-sizing: border-box;
}

html,
body,
#app {
  height: 100%;
  margin: 0;
}

body {
  background: var(--bg);
  color: var(--text);
  font: 14px/1.5 system-ui, -apple-system, 'Segoe UI', sans-serif;
}

button {
  font: inherit;
  color: inherit;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 3px 10px;
  cursor: pointer;
}

button:hover:not(:disabled) {
  background: var(--bg-hover);
}

button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

button.primary {
  background: var(--accent);
  border-color: var(--accent);
  color: #fff;
}

button.primary:hover:not(:disabled) {
  background: var(--accent);
  filter: brightness(1.1);
}

.app {
  display: flex;
  flex-direction: column;
  height: 100%;
}

.header {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 12px;
  background: var(--bg-soft);
  border-bottom: 1px solid var(--border);
}

.tabs {
  display: flex;
  gap: 4px;
}

.tabs button.active,
.filters button.active {
  background: var(--accent-soft);
  border-color: var(--accent);
  font-weight: 600;
}

.root {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--mono);
  font-size: 12px;
  color: var(--text-soft);
}

.banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin: 0;
  padding: 6px 12px;
  border-bottom: 1px solid var(--border);
}

.banner.error {
  background: var(--danger-soft);
  color: var(--danger);
}

.banner.warning {
  background: var(--changed);
}

.banner.notice {
  background: var(--ok-soft);
}

.files-view,
.comments-view {
  display: flex;
  flex: 1;
  min-height: 0;
}

.sidebar {
  width: 280px;
  flex: none;
  overflow: auto;
  border-right: 1px solid var(--border);
  background: var(--bg-soft);
}

.main {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

.empty {
  margin: auto;
  padding: 24px;
  text-align: center;
  color: var(--text-soft);
}

.hint {
  color: var(--text-soft);
  font-size: 12px;
}

.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 6px 12px;
  border-bottom: 1px solid var(--border);
}

.file-path,
.location,
.dir-current {
  font-family: var(--mono);
  font-size: 12px;
}

.panes {
  display: flex;
  flex: 1;
  min-height: 0;
}

.pane {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

.pane + .pane {
  border-left: 1px solid var(--border);
}

.pane-title {
  padding: 4px 12px;
  border-bottom: 1px solid var(--border);
  color: var(--text-soft);
  font-size: 11px;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}

.pane-scroll {
  flex: 1;
  overflow: auto;
}

/* File tree */

.tree {
  padding: 8px;
}

.tree-toggle {
  display: block;
  margin-bottom: 8px;
  font-size: 12px;
}

.tree-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.tree-list .tree-list {
  padding-left: 14px;
}

.tree-row {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 2px 6px;
  border: none;
  background: none;
  text-align: left;
  font-family: var(--mono);
  font-size: 12px;
}

.tree-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tree-file.active > .tree-row {
  background: var(--accent-soft);
}

.tree-dir.ignored > .tree-row,
.tree-file.ignored > .tree-row {
  color: var(--text-soft);
  font-style: italic;
}

.count {
  flex: none;
  min-width: 18px;
  padding: 0 6px;
  border-radius: 9px;
  background: var(--accent);
  color: #fff;
  font: 600 11px/18px system-ui, sans-serif;
  text-align: center;
}

.badge {
  flex: none;
  padding: 0 6px;
  border: 1px solid var(--border);
  border-radius: 9px;
  font: 11px/16px system-ui, sans-serif;
  white-space: nowrap;
}

.badge.round-changed,
.badge.line-changed,
.badge.needs-check {
  border-color: var(--changed-edge);
  background: var(--changed);
}

.badge.round-new,
.badge.handed-off {
  border-color: var(--accent);
  background: var(--accent-soft);
}

.badge.missing {
  border-color: var(--danger);
  color: var(--danger);
}

/* Raw pane */

.raw {
  padding: 4px 0;
  font-family: var(--mono);
  font-size: 12.5px;
}

.raw-line {
  display: flex;
  align-items: flex-start;
  min-height: 20px;
  border-left: 3px solid transparent;
}

.raw-line.changed,
.render-body .changed {
  background: var(--changed);
  box-shadow: inset 3px 0 0 var(--changed-edge);
}

.raw-number {
  flex: none;
  width: 44px;
  padding-right: 8px;
  color: var(--text-soft);
  text-align: right;
  user-select: none;
}

.raw-text {
  flex: 1;
  min-width: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.add {
  flex: none;
  width: 18px;
  height: 18px;
  padding: 0;
  border-color: var(--accent);
  border-radius: 4px;
  background: var(--accent);
  color: #fff;
  font: 700 13px/16px system-ui, sans-serif;
}

.raw-line .add {
  margin-right: 6px;
  opacity: 0;
}

.raw-line:hover .add,
.raw-line .add:focus-visible {
  opacity: 1;
}

.raw-comments {
  padding: 4px 12px 6px 68px;
  font-family: system-ui, sans-serif;
}

/* Render pane */

.render {
  position: relative;
  padding: 12px 16px 12px 34px;
}

.render-add {
  position: absolute;
  left: 8px;
  margin-top: 2px;
}

.render-body [data-block] {
  border-radius: 3px;
}

.render-body [data-block]:hover {
  outline: 1px dashed var(--border);
  outline-offset: 2px;
}

.render-body h1,
.render-body h2,
.render-body h3,
.render-body h4 {
  margin: 0.8em 0 0.4em;
  line-height: 1.25;
}

.render-body p,
.render-body ul,
.render-body ol,
.render-body table,
.render-body pre,
.render-body blockquote {
  margin: 0 0 0.8em;
}

.render-body blockquote {
  padding-left: 12px;
  border-left: 3px solid var(--border);
  color: var(--text-soft);
}

.render-body table {
  border-collapse: collapse;
}

.render-body th,
.render-body td {
  padding: 4px 8px;
  border: 1px solid var(--border);
  text-align: left;
  vertical-align: top;
}

.render-body .frontmatter {
  font-family: var(--mono);
  font-size: 12px;
}

.render-body .frontmatter td {
  white-space: pre-wrap;
}

.render-body code {
  font-family: var(--mono);
  font-size: 0.92em;
}

.render-body :not(pre) > code {
  padding: 1px 4px;
  border-radius: 3px;
  background: var(--bg-soft);
}

.render-body .code-block {
  padding: 8px 0;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-soft);
  overflow-x: auto;
}

.render-body .code-line {
  display: block;
  min-height: 1.5em;
  padding: 0 10px;
  white-space: pre;
}

.comment-slot {
  font-family: system-ui, sans-serif;
  font-size: 14px;
  font-style: normal;
  font-weight: 400;
  white-space: normal;
}

.comment-slot:empty {
  display: none;
}

.render-body .comment-slot-row > td {
  border: none;
  padding: 0;
}

/* Comments */

.comment,
.comment-form {
  margin: 4px 0;
  padding: 8px 10px;
  border: 1px solid var(--accent);
  border-radius: 6px;
  background: var(--accent-soft);
  color: var(--text);
}

.comment.resolved {
  border-color: var(--border);
  background: var(--bg-soft);
  opacity: 0.75;
}

.comment.needs-check,
.comment-row.needs-check {
  border-color: var(--changed-edge);
}

.comment .comment-form {
  margin: 6px 0 0;
  padding: 0;
  border: none;
  background: none;
}

.badges {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 4px;
}

.comment-was {
  margin-top: 4px;
  color: var(--text-soft);
  font-family: var(--mono);
  font-size: 12px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.comment-text {
  margin: 4px 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.comment-actions,
.comment-form-actions,
.modal-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
}

.comment-actions button,
.comment-form-actions button {
  padding: 1px 8px;
  font-size: 12px;
}

.comment-form textarea {
  display: block;
  width: 100%;
  margin-bottom: 6px;
  padding: 6px 8px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg);
  color: var(--text);
  font: inherit;
  resize: vertical;
}

.comment-form-actions .hint {
  margin-right: auto;
}

/* Comments view */

.comments-list,
.output {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

.output {
  border-left: 1px solid var(--border);
}

.filters {
  display: flex;
  gap: 4px;
}

.comments-scroll {
  flex: 1;
  overflow: auto;
  padding: 8px 12px;
}

.comment-group h3 {
  margin: 12px 0 4px;
  font-family: var(--mono);
  font-size: 12px;
  color: var(--text-soft);
}

.comment-group.needs-check-group h3 {
  font-family: inherit;
  font-size: 13px;
  color: var(--text);
}

.comment-group ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

.comment-row {
  margin-bottom: 6px;
  padding: 6px 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
}

.comment-row.resolved {
  opacity: 0.65;
}

.comment-row-main {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 0;
  border: none;
  background: none;
  text-align: left;
}

.comment-row-main:disabled {
  opacity: 1;
}

.comment-row-main .comment-text {
  flex-basis: 100%;
}

.output-text {
  flex: 1;
  margin: 12px;
  padding: 10px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-soft);
  color: var(--text);
  font-family: var(--mono);
  font-size: 12.5px;
  resize: none;
}

/* Modals */

.modal-backdrop {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgb(0 0 0 / 45%);
}

.modal {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: min(560px, calc(100vw - 32px));
  max-height: calc(100vh - 64px);
  padding: 16px;
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg);
}

.modal h2,
.modal h3 {
  margin: 0;
}

.modal h3 {
  margin-top: 8px;
  font-size: 13px;
  color: var(--text-soft);
}

.dir-list {
  margin: 4px 0;
  padding: 0;
  list-style: none;
}

.dir-browser {
  max-height: 240px;
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: 6px;
}

.dir-list button {
  width: 100%;
  border: none;
  border-radius: 0;
  background: none;
  text-align: left;
  font-family: var(--mono);
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
````

- [ ] **Step 10: Create `src/web/api.ts`**

Every access to `sessionStorage` is wrapped in `try/catch`, because it can throw in private mode.

````ts
import type {
  CommentStatus,
  CommentsResponse,
  DirListing,
  FileEntry,
  FileView,
  SessionInfo,
} from '../core/types.js';
import { t } from './strings.js';

const TOKEN_KEY = 'docsreview-token';
let token = '';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function initToken(): void {
  const fromUrl = new URLSearchParams(location.search).get('token');
  try {
    if (fromUrl !== null) sessionStorage.setItem(TOKEN_KEY, fromUrl);
    token = fromUrl ?? sessionStorage.getItem(TOKEN_KEY) ?? '';
  } catch {
    token = fromUrl ?? '';
  }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, t.connectionLost);
  }
  const data = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) throw new ApiError(response.status, data.error ?? `HTTP ${response.status}`);
  return data as T;
}

export interface CommentPatch {
  text?: string;
  status?: CommentStatus;
  checked?: true;
}

export const api = {
  session: () => request<SessionInfo>('GET', '/api/session'),
  setRoot: (path: string) => request<SessionInfo>('POST', '/api/root', { path }),
  dirs: (path?: string) =>
    request<DirListing>('GET', path === undefined ? '/api/dirs' : `/api/dirs?path=${encodeURIComponent(path)}`),
  setShowIgnored: (showIgnored: boolean) => request<unknown>('PATCH', '/api/review', { showIgnored }),
  files: () => request<FileEntry[]>('GET', '/api/files'),
  file: (path: string) => request<FileView>('GET', `/api/file?path=${encodeURIComponent(path)}`),
  comments: () => request<CommentsResponse>('GET', '/api/comments'),
  addComment: (file: string, line: number, text: string, contentHash: string) =>
    request<{ id: string }>('POST', '/api/comments', { file, line, text, contentHash }),
  patchComment: (id: string, patch: CommentPatch) =>
    request<unknown>('PATCH', `/api/comments/${encodeURIComponent(id)}`, patch),
  deleteComment: (id: string) => request<unknown>('DELETE', `/api/comments/${encodeURIComponent(id)}`),
  deleteResolved: () => request<unknown>('DELETE', '/api/comments?status=resolved'),
  handoff: () => request<unknown>('POST', '/api/handoff'),
};

export function openEvents(onChange: () => void, onStatus: (connected: boolean) => void): EventSource {
  const source = new EventSource(`/api/events?token=${encodeURIComponent(token)}`);
  source.addEventListener('open', () => onStatus(true));
  source.addEventListener('error', () => onStatus(false));
  source.addEventListener('files-changed', onChange);
  source.addEventListener('review-changed', onChange);
  return source;
}
````

- [ ] **Step 11: Create `src/web/state.ts`**

`navigate` changes the state immediately and only then the URL hash, so the `hashchange` event after our own navigation does not load the file a second time. The comment draft text is kept in `store.draft.text` so that it survives the RENDER pane being rebuilt after a file change.

````ts
import { reactive } from 'vue';
import type { CommentsResponse, FileEntry, FileView, SessionInfo } from '../core/types.js';
import { api, ApiError, initToken, openEvents, type CommentPatch } from './api.js';
import { formatRoute, parseRoute, type Route } from './lib/route.js';
import { t } from './strings.js';

export interface Draft {
  line: number;
  pane: 'raw' | 'render';
  text: string;
}

interface Store {
  session: SessionInfo | null;
  files: FileEntry[];
  fileView: FileView | null;
  fileError: string | null;
  comments: CommentsResponse;
  route: Route;
  focusLine: number | null;
  connected: boolean;
  showResolved: boolean;
  draft: Draft | null;
  error: string | null;
  notice: string | null;
}

const REFRESH_DELAY_MS = 50;
const NOTICE_MS = 4000;

export const store = reactive<Store>({
  session: null,
  files: [],
  fileView: null,
  fileError: null,
  comments: { comments: [], output: '' },
  route: parseRoute(location.hash),
  focusLine: null,
  connected: true,
  showResolved: false,
  draft: null,
  error: null,
  notice: null,
});

let refreshTimer: number | null = null;
let noticeTimer: number | null = null;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function showNotice(message: string): void {
  store.notice = message;
  if (noticeTimer !== null) clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(() => {
    store.notice = null;
  }, NOTICE_MS);
}

async function loadFile(): Promise<void> {
  const path = store.route.file;
  if (path === null) {
    store.fileView = null;
    store.fileError = null;
    return;
  }
  try {
    const view = await api.file(path);
    if (store.route.file !== path) return;
    store.fileView = view;
    store.fileError = null;
  } catch (error) {
    if (store.route.file !== path) return;
    if (error instanceof ApiError && error.status === 404) {
      store.fileView = null;
      store.fileError = t.fileMissing;
    } else if (store.fileView === null) {
      store.fileError = messageOf(error);
    } else {
      store.error = messageOf(error);
    }
  }
}

function applyRoute(next: Route): void {
  const fileChanged = next.file !== store.route.file;
  store.route = next;
  if (fileChanged) {
    store.fileView = null;
    store.fileError = null;
    store.draft = null;
    void loadFile();
  }
}

export function navigate(change: Partial<Route>): void {
  const next: Route = { ...store.route, ...change };
  applyRoute(next);
  const hash = formatRoute(next);
  if (hash !== location.hash) location.hash = hash;
}

export function openFile(path: string, line: number | null = null): void {
  store.focusLine = line;
  navigate({ tab: 'files', file: path });
}

export async function refresh(): Promise<void> {
  try {
    const [session, files, comments] = await Promise.all([api.session(), api.files(), api.comments()]);
    store.session = session;
    store.files = files;
    store.comments = comments;
    if (store.route.file === null && files.length > 0) {
      navigate({ file: files[0]!.path });
      return;
    }
    await loadFile();
  } catch (error) {
    store.error = messageOf(error);
  }
}

function scheduleRefresh(): void {
  if (refreshTimer !== null) return;
  refreshTimer = window.setTimeout(() => {
    refreshTimer = null;
    void refresh();
  }, REFRESH_DELAY_MS);
}

export async function init(): Promise<void> {
  initToken();
  window.addEventListener('hashchange', () => applyRoute(parseRoute(location.hash)));
  await refresh();
  openEvents(scheduleRefresh, (connected) => {
    const reconnected = connected && !store.connected;
    store.connected = connected;
    if (reconnected) scheduleRefresh();
  });
}

async function run(action: () => Promise<unknown>): Promise<boolean> {
  let ok = true;
  try {
    await action();
    store.error = null;
  } catch (error) {
    store.error = messageOf(error);
    ok = false;
  }
  await refresh();
  return ok;
}

export function startDraft(line: number, pane: Draft['pane']): void {
  if (!store.connected) return;
  store.draft = { line, pane, text: '' };
}

export async function submitDraft(text: string): Promise<void> {
  const view = store.fileView;
  const draft = store.draft;
  if (view === null || draft === null || text.trim() === '') return;
  draft.text = text;
  try {
    await api.addComment(view.path, draft.line, text, view.contentHash);
    store.draft = null;
    store.error = null;
  } catch (error) {
    const stale = error instanceof ApiError && error.status === 409;
    store.error = stale ? t.fileChangedWhileCommenting : messageOf(error);
  }
  await refresh();
}

export function updateComment(id: string, patch: CommentPatch): Promise<boolean> {
  return run(() => api.patchComment(id, patch));
}

export function removeComment(id: string): Promise<boolean> {
  return run(() => api.deleteComment(id));
}

export function removeResolved(): Promise<boolean> {
  return run(() => api.deleteResolved());
}

export function setShowIgnored(value: boolean): Promise<boolean> {
  return run(() => api.setShowIgnored(value));
}

export async function changeRoot(path: string): Promise<boolean> {
  try {
    await api.setRoot(path);
  } catch (error) {
    store.error = messageOf(error);
    return false;
  }
  store.error = null;
  navigate({ tab: 'files', file: null });
  await refresh();
  return true;
}

export async function copyAndHandOff(): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(store.comments.output);
  } catch {
    store.error = t.copyFailed;
    return false;
  }
  const done = await run(() => api.handoff());
  if (done) showNotice(t.copied);
  return done;
}
````

- [ ] **Step 12: Create `src/web/lib/scrollSync.ts`**

````ts
const SUPPRESS_MS = 150;
const LINE_SELECTOR = '.raw-line, [data-block]';

function lineElements(pane: HTMLElement): HTMLElement[] {
  return [...pane.querySelectorAll<HTMLElement>(LINE_SELECTOR)];
}

export function topLine(pane: HTMLElement): number | null {
  const edge = pane.getBoundingClientRect().top + 1;
  let crossing: number | null = null;
  let below: number | null = null;
  for (const element of lineElements(pane)) {
    const rect = element.getBoundingClientRect();
    const start = Number(element.dataset.lineStart);
    if (rect.top <= edge && rect.bottom > edge) {
      if (crossing === null || start > crossing) crossing = start;
    } else if (rect.top > edge && below === null) {
      below = start;
    }
  }
  return crossing ?? below;
}

export function scrollToLine(pane: HTMLElement, line: number): void {
  let target: HTMLElement | null = null;
  let bestStart = -1;
  for (const element of lineElements(pane)) {
    const start = Number(element.dataset.lineStart);
    if (start <= line && start >= bestStart) {
      target = element;
      bestStart = start;
    }
  }
  if (target === null) return;
  pane.scrollTop += target.getBoundingClientRect().top - pane.getBoundingClientRect().top;
}

function follow(source: HTMLElement, target: HTMLElement): void {
  const sourceMax = source.scrollHeight - source.clientHeight;
  if (source.scrollTop <= 0) {
    target.scrollTop = 0;
  } else if (source.scrollTop >= sourceMax - 1) {
    target.scrollTop = target.scrollHeight - target.clientHeight;
  } else {
    const line = topLine(source);
    if (line !== null) scrollToLine(target, line);
  }
}

export function syncScroll(first: HTMLElement, second: HTMLElement): () => void {
  let suppressed: HTMLElement | null = null;
  let timer: number | null = null;

  const listener = (source: HTMLElement, target: HTMLElement) => (): void => {
    if (suppressed === source) return;
    suppressed = target;
    if (timer !== null) clearTimeout(timer);
    timer = window.setTimeout(() => {
      suppressed = null;
    }, SUPPRESS_MS);
    follow(source, target);
  };

  const onFirst = listener(first, second);
  const onSecond = listener(second, first);
  first.addEventListener('scroll', onFirst, { passive: true });
  second.addEventListener('scroll', onSecond, { passive: true });
  return () => {
    first.removeEventListener('scroll', onFirst);
    second.removeEventListener('scroll', onSecond);
    if (timer !== null) clearTimeout(timer);
  };
}
````

- [ ] **Step 13: Create `src/web/components/CommentForm.vue`**

````vue
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { t } from '../strings.js';

const props = defineProps<{ initial: string }>();
const emit = defineEmits<{ submit: [text: string]; cancel: []; change: [text: string] }>();

const text = ref(props.initial);
const area = ref<HTMLTextAreaElement | null>(null);

onMounted(() => area.value?.focus());

function submit(): void {
  if (text.value.trim() !== '') emit('submit', text.value);
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
    event.preventDefault();
    submit();
  } else if (event.key === 'Escape') {
    event.preventDefault();
    emit('cancel');
  }
}
</script>

<template>
  <div class="comment-form">
    <textarea
      ref="area"
      v-model="text"
      rows="3"
      :placeholder="t.commentPlaceholder"
      :aria-label="t.commentPlaceholder"
      @input="emit('change', text)"
      @keydown="onKeydown"
    ></textarea>
    <div class="comment-form-actions">
      <span class="hint">{{ t.saveHint }}</span>
      <button type="button" @click="emit('cancel')">{{ t.cancel }}</button>
      <button type="button" class="primary" :disabled="text.trim() === ''" @click="submit">{{ t.save }}</button>
    </div>
  </div>
</template>
````

- [ ] **Step 14: Create `src/web/components/CommentBadges.vue`**

````vue
<script setup lang="ts">
import type { CommentView } from '../../core/types.js';
import { t } from '../strings.js';

defineProps<{ comment: CommentView }>();
</script>

<template>
  <span class="badges">
    <span class="badge" :class="comment.status">{{ comment.status === 'open' ? t.open : t.resolved }}</span>
    <span v-if="comment.handedOff" class="badge handed-off">{{ t.handedOff }}</span>
    <span v-if="comment.lineChanged" class="badge line-changed">{{ t.lineChanged }}</span>
    <span v-if="comment.needsCheck" class="badge needs-check">{{ t.needsCheck }}</span>
    <span v-if="comment.fileMissing" class="badge missing">{{ t.missingFile }}</span>
  </span>
</template>
````

- [ ] **Step 15: Create `src/web/components/CommentActions.vue`**

````vue
<script setup lang="ts">
import type { CommentView } from '../../core/types.js';
import { removeComment, store, updateComment } from '../state.js';
import { t } from '../strings.js';

defineProps<{ comment: CommentView; editable?: boolean }>();
const emit = defineEmits<{ edit: [] }>();
</script>

<template>
  <div class="comment-actions">
    <button
      v-if="comment.needsCheck"
      type="button"
      :disabled="!store.connected"
      @click="updateComment(comment.id, { checked: true })"
    >
      {{ t.stillValid }}
    </button>
    <button
      v-if="comment.status === 'open'"
      type="button"
      :disabled="!store.connected"
      @click="updateComment(comment.id, { status: 'resolved' })"
    >
      {{ t.resolve }}
    </button>
    <button v-else type="button" :disabled="!store.connected" @click="updateComment(comment.id, { status: 'open' })">
      {{ t.reopen }}
    </button>
    <button v-if="editable" type="button" :disabled="!store.connected" @click="emit('edit')">{{ t.edit }}</button>
    <button type="button" :disabled="!store.connected" @click="removeComment(comment.id)">{{ t.remove }}</button>
  </div>
</template>
````

- [ ] **Step 16: Create `src/web/components/CommentCard.vue`**

````vue
<script setup lang="ts">
import { ref } from 'vue';
import type { CommentView } from '../../core/types.js';
import { updateComment } from '../state.js';
import { t } from '../strings.js';
import CommentActions from './CommentActions.vue';
import CommentBadges from './CommentBadges.vue';
import CommentForm from './CommentForm.vue';

const props = defineProps<{ comment: CommentView }>();
const editing = ref(false);

async function saveEdit(text: string): Promise<void> {
  if (await updateComment(props.comment.id, { text })) editing.value = false;
}
</script>

<template>
  <div class="comment" :class="[comment.status, { 'needs-check': comment.needsCheck }]">
    <CommentBadges :comment="comment" />
    <div v-if="comment.lineChanged" class="comment-was">{{ t.was }} {{ comment.previousLineText }}</div>
    <CommentForm v-if="editing" :initial="comment.text" @submit="saveEdit" @cancel="editing = false" />
    <template v-else>
      <div class="comment-text">{{ comment.text }}</div>
      <CommentActions :comment="comment" editable @edit="editing = true" />
    </template>
  </div>
</template>
````

- [ ] **Step 17: Create `src/web/components/RawPane.vue`**

````vue
<script setup lang="ts">
import { computed } from 'vue';
import { splitLines } from '../../core/lines.js';
import type { CommentView, FileView } from '../../core/types.js';
import { startDraft, store, submitDraft } from '../state.js';
import { t } from '../strings.js';
import CommentCard from './CommentCard.vue';
import CommentForm from './CommentForm.vue';

const props = defineProps<{ view: FileView; comments: CommentView[] }>();

const lines = computed(() => splitLines(props.view.content));
const changed = computed(() => new Set(props.view.changedLines));

const byLine = computed(() => {
  const lastLine = Math.max(lines.value.length, 1);
  const map = new Map<number, CommentView[]>();
  for (const comment of props.comments) {
    const line = Math.min(comment.currentLine, lastLine);
    map.set(line, [...(map.get(line) ?? []), comment]);
  }
  return map;
});

const rows = computed(() => (lines.value.length === 0 ? [''] : lines.value));

function hasDraft(line: number): boolean {
  return store.draft?.pane === 'raw' && store.draft.line === line;
}

function setDraftText(text: string): void {
  if (store.draft !== null) store.draft.text = text;
}
</script>

<template>
  <div class="raw">
    <template v-for="(text, index) in rows" :key="index">
      <div class="raw-line" :class="{ changed: changed.has(index + 1) }" :data-line-start="index + 1">
        <span class="raw-number">{{ index + 1 }}</span>
        <button
          v-if="lines.length > 0"
          type="button"
          class="add"
          :title="t.addComment"
          :aria-label="`${t.addComment}: ${index + 1}`"
          @click="startDraft(index + 1, 'raw')"
        >
          +
        </button>
        <span class="raw-text">{{ text }}</span>
      </div>
      <div v-if="byLine.has(index + 1) || hasDraft(index + 1)" class="raw-comments">
        <CommentCard v-for="comment in byLine.get(index + 1)" :key="comment.id" :comment="comment" />
        <CommentForm
          v-if="hasDraft(index + 1)"
          :initial="store.draft?.text ?? ''"
          @change="setDraftText"
          @submit="submitDraft"
          @cancel="store.draft = null"
        />
      </div>
    </template>
  </div>
</template>
````

- [ ] **Step 18: Create `src/web/components/RenderPane.vue`**

The HTML from `renderMarkdown` is inserted via `innerHTML` rather than `v-html`, so the component itself decides when to replace it. Empty `.comment-slot` elements are created under the blocks, and `Teleport` puts the comments and the form into them. A rebuild happens only when the file content, the changed lines, the comments or the draft position change.

````vue
<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef, watch } from 'vue';
import type { CommentView, FileView } from '../../core/types.js';
import { findBlockIndex } from '../lib/blocks.js';
import { renderMarkdown } from '../lib/render.js';
import { startDraft, store, submitDraft } from '../state.js';
import { t } from '../strings.js';
import CommentCard from './CommentCard.vue';
import CommentForm from './CommentForm.vue';

interface Slot {
  key: number;
  target: HTMLElement;
  comments: CommentView[];
  draft: boolean;
}

const props = defineProps<{ view: FileView; comments: CommentView[] }>();
const emit = defineEmits<{ rendered: [] }>();

const body = ref<HTMLElement | null>(null);
const slots = shallowRef<Slot[]>([]);
const hovered = ref<{ line: number; top: number } | null>(null);
let renderedHash: string | null = null;
let generation = 0;

const draftLine = computed(() => (store.draft?.pane === 'render' ? store.draft.line : null));

const signature = computed(() =>
  JSON.stringify([props.view.contentHash, props.view.changedLines, props.comments, draftLine.value]),
);

function createSlot(block: HTMLElement): HTMLElement {
  const holder = document.createElement('div');
  holder.className = 'comment-slot';
  if (block.tagName === 'TR') {
    const row = document.createElement('tr');
    row.className = 'comment-slot-row';
    const cell = document.createElement('td');
    cell.colSpan = 99;
    cell.append(holder);
    row.append(cell);
    block.after(row);
  } else if (block.tagName === 'LI') {
    const nested = block.querySelector(':scope > ul, :scope > ol');
    if (nested === null) block.append(holder);
    else nested.before(holder);
  } else {
    block.after(holder);
  }
  return holder;
}

async function rebuild(): Promise<void> {
  const current = ++generation;
  slots.value = [];
  hovered.value = null;
  await nextTick();
  const element = body.value;
  if (element === null || current !== generation) return;

  if (renderedHash !== props.view.contentHash) {
    element.innerHTML = renderMarkdown(props.view.content);
    renderedHash = props.view.contentHash;
  } else {
    for (const old of element.querySelectorAll('.comment-slot-row, .comment-slot')) old.remove();
  }

  const blocks = [...element.querySelectorAll<HTMLElement>('[data-block]')];
  const ranges = blocks.map((block) => ({
    start: Number(block.dataset.lineStart),
    end: Number(block.dataset.lineEnd),
  }));
  const changed = new Set(props.view.changedLines);
  blocks.forEach((block, index) => {
    const range = ranges[index]!;
    let isChanged = false;
    for (let line = range.start; line <= range.end && !isChanged; line++) isChanged = changed.has(line);
    block.classList.toggle('changed', isChanged);
  });

  const byBlock = new Map<number, Slot>();
  const slotAt = (index: number): Slot => {
    let slot = byBlock.get(index);
    if (slot === undefined) {
      slot = { key: index, target: createSlot(blocks[index]!), comments: [], draft: false };
      byBlock.set(index, slot);
    }
    return slot;
  };
  for (const comment of props.comments) {
    const index = findBlockIndex(ranges, comment.currentLine);
    if (index !== -1) slotAt(index).comments.push(comment);
  }
  if (draftLine.value !== null) {
    const index = findBlockIndex(ranges, draftLine.value);
    if (index !== -1) slotAt(index).draft = true;
  }
  slots.value = [...byBlock.values()];
  await nextTick();
  if (current === generation) emit('rendered');
}

function onHover(event: MouseEvent): void {
  const target = event.target as HTMLElement;
  if (target.closest('.render-add, .comment-slot') !== null) return;
  const block = target.closest<HTMLElement>('[data-block]');
  const pane = event.currentTarget as HTMLElement;
  if (block === null) return;
  hovered.value = {
    line: Number(block.dataset.lineStart),
    top: block.getBoundingClientRect().top - pane.getBoundingClientRect().top,
  };
}

function setDraftText(text: string): void {
  if (store.draft !== null) store.draft.text = text;
}

watch(signature, rebuild, { flush: 'post' });
onMounted(rebuild);
</script>

<template>
  <div class="render" @mouseover="onHover" @mouseleave="hovered = null">
    <button
      v-if="hovered !== null"
      type="button"
      class="add render-add"
      :style="{ top: `${hovered.top}px` }"
      :title="t.addComment"
      :aria-label="`${t.addComment}: ${hovered.line}`"
      @click="startDraft(hovered.line, 'render')"
    >
      +
    </button>
    <div ref="body" class="render-body"></div>
    <Teleport v-for="slot in slots" :key="slot.key" :to="slot.target">
      <CommentCard v-for="comment in slot.comments" :key="comment.id" :comment="comment" />
      <CommentForm
        v-if="slot.draft"
        :initial="store.draft?.text ?? ''"
        @change="setDraftText"
        @submit="submitDraft"
        @cancel="store.draft = null"
      />
    </Teleport>
  </div>
</template>
````

- [ ] **Step 19: Create `src/web/components/FileTreeNode.vue`**

````vue
<script setup lang="ts">
import { computed } from 'vue';
import type { TreeNode } from '../lib/tree.js';
import { openFile, store } from '../state.js';
import { t } from '../strings.js';

const props = defineProps<{ node: TreeNode; toggled: Set<string>; collapseIgnored: boolean }>();
const emit = defineEmits<{ toggle: [path: string] }>();

const collapsedByDefault = computed(
  () => props.collapseIgnored && props.node.ignored && props.node.openComments === 0,
);
const collapsed = computed(() => props.toggled.has(props.node.path) !== collapsedByDefault.value);
</script>

<template>
  <li v-if="node.file === null" class="tree-dir" :class="{ ignored: node.ignored }">
    <button type="button" class="tree-row" :aria-expanded="!collapsed" @click="emit('toggle', node.path)">
      <span class="tree-arrow">{{ collapsed ? '▸' : '▾' }}</span>
      <span class="tree-name">{{ node.name }}/</span>
      <span v-if="collapsed && node.openComments > 0" class="count">{{ node.openComments }}</span>
    </button>
    <ul v-if="!collapsed" class="tree-list">
      <FileTreeNode
        v-for="child in node.children"
        :key="child.path"
        :node="child"
        :toggled="toggled"
        :collapse-ignored="collapseIgnored"
        @toggle="emit('toggle', $event)"
      />
    </ul>
  </li>
  <li v-else class="tree-file" :class="{ ignored: node.ignored, active: store.route.file === node.path }">
    <button type="button" class="tree-row" :title="node.path" @click="openFile(node.path)">
      <span class="tree-name">{{ node.name }}</span>
      <span v-if="node.file.roundStatus === 'changed'" class="badge round-changed">{{ t.statusChanged }}</span>
      <span v-if="node.file.roundStatus === 'new'" class="badge round-new">{{ t.statusNew }}</span>
      <span v-if="node.file.openComments > 0" class="count">{{ node.file.openComments }}</span>
    </button>
  </li>
</template>
````

- [ ] **Step 20: Create `src/web/components/FileTree.vue`**

````vue
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { buildTree } from '../lib/tree.js';
import { setShowIgnored, store } from '../state.js';
import { t } from '../strings.js';
import FileTreeNode from './FileTreeNode.vue';

const tree = computed(() => buildTree(store.files));
const toggled = ref(new Set<string>());
const collapseIgnored = computed(() => store.files.some((file) => !file.ignored));

function storageKey(): string {
  return `docsreview-toggled:${store.session?.root ?? ''}`;
}

function load(): Set<string> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(storageKey()) ?? '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []);
  } catch {
    return new Set();
  }
}

function toggle(path: string): void {
  const next = new Set(toggled.value);
  if (!next.delete(path)) next.add(path);
  toggled.value = next;
  try {
    localStorage.setItem(storageKey(), JSON.stringify([...next]));
  } catch {
    // collapsing still works for this page view without storage
  }
}

function onShowIgnored(event: Event): void {
  void setShowIgnored((event.target as HTMLInputElement).checked);
}

watch(
  () => store.session?.root,
  () => {
    toggled.value = load();
  },
  { immediate: true },
);
</script>

<template>
  <div class="tree">
    <label class="tree-toggle">
      <input
        type="checkbox"
        :checked="store.session?.showIgnored ?? false"
        :disabled="!store.connected"
        @change="onShowIgnored"
      />
      {{ t.showIgnored }}
    </label>
    <ul class="tree-list tree-root">
      <FileTreeNode
        v-for="node in tree"
        :key="node.path"
        :node="node"
        :toggled="toggled"
        :collapse-ignored="collapseIgnored"
        @toggle="toggle"
      />
    </ul>
  </div>
</template>
````

- [ ] **Step 21: Create `src/web/components/FilesView.vue`**

````vue
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { scrollToLine, syncScroll } from '../lib/scrollSync.js';
import { store } from '../state.js';
import { t } from '../strings.js';
import FileTree from './FileTree.vue';
import RawPane from './RawPane.vue';
import RenderPane from './RenderPane.vue';

const emit = defineEmits<{ 'change-dir': [] }>();

const rawScroll = ref<HTMLElement | null>(null);
const renderScroll = ref<HTMLElement | null>(null);
let stopSync: (() => void) | null = null;

const visibleComments = computed(() =>
  (store.fileView?.comments ?? []).filter((comment) => store.showResolved || comment.status === 'open'),
);

function applyFocus(clear: boolean): void {
  const line = store.focusLine;
  if (line === null) return;
  if (rawScroll.value !== null) scrollToLine(rawScroll.value, line);
  if (renderScroll.value !== null) scrollToLine(renderScroll.value, line);
  if (clear) store.focusLine = null;
}

watch(
  [rawScroll, renderScroll],
  ([raw, render]) => {
    stopSync?.();
    stopSync = raw !== null && render !== null ? syncScroll(raw, render) : null;
  },
  { flush: 'post' },
);

watch(
  () => [store.fileView?.contentHash, store.focusLine] as const,
  async () => {
    await nextTick();
    applyFocus(store.fileView?.tooLarge === true);
  },
  { flush: 'post', immediate: true },
);

onBeforeUnmount(() => stopSync?.());
</script>

<template>
  <div class="files-view">
    <aside class="sidebar">
      <FileTree />
    </aside>
    <section class="main">
      <div v-if="store.files.length === 0" class="empty">
        <p>{{ t.noFiles }}</p>
        <p class="hint">{{ t.noFilesHint }}</p>
        <button type="button" @click="emit('change-dir')">{{ t.changeDir }}</button>
      </div>
      <div v-else-if="store.fileError !== null" class="empty">{{ store.fileError }}</div>
      <div v-else-if="store.fileView === null" class="empty">{{ t.selectFile }}</div>
      <template v-else>
        <div class="toolbar">
          <span class="file-path">{{ store.fileView.path }}</span>
          <label>
            <input v-model="store.showResolved" type="checkbox" />
            {{ t.showResolved }}
          </label>
        </div>
        <div v-if="store.fileView.tooLarge" class="banner warning">{{ t.tooLarge }}</div>
        <div class="panes">
          <div class="pane">
            <div class="pane-title">{{ t.raw }}</div>
            <div ref="rawScroll" class="pane-scroll" data-pane="raw">
              <RawPane :view="store.fileView" :comments="visibleComments" />
            </div>
          </div>
          <div v-if="!store.fileView.tooLarge" class="pane">
            <div class="pane-title">{{ t.render }}</div>
            <div ref="renderScroll" class="pane-scroll" data-pane="render">
              <RenderPane :view="store.fileView" :comments="visibleComments" @rendered="applyFocus(true)" />
            </div>
          </div>
        </div>
      </template>
    </section>
  </div>
</template>
````

- [ ] **Step 22: Create `src/web/App.vue`**

This is the version without tabs; Task 11 replaces this file with the full version.

````vue
<script setup lang="ts">
import { onMounted } from 'vue';
import FilesView from './components/FilesView.vue';
import { init, store } from './state.js';
import { t } from './strings.js';

onMounted(init);
</script>

<template>
  <div class="app">
    <header class="header">
      <strong class="app-name">{{ t.appName }}</strong>
      <span class="root" :title="store.session?.root">{{ store.session?.root }}</span>
    </header>
    <div v-if="!store.connected" class="banner error" role="alert">{{ t.connectionLost }}</div>
    <div v-if="store.error !== null" class="banner error" role="alert">
      {{ store.error }}
      <button type="button" @click="store.error = null">{{ t.dismiss }}</button>
    </div>
    <FilesView />
  </div>
</template>
````

- [ ] **Step 23: Check types**

Run: `npm run typecheck`
Expected: no errors.

- [ ] **Step 24: Run the end-to-end tests and check that they pass**

Run: `npm run test:e2e`
Expected: PASS, 5 tests (4 in `comments.spec.ts`, 1 in `ignored.spec.ts`).

- [ ] **Step 25: Run the unit tests**

Run: `npm test`
Expected: PASS, 163 tests.

- [ ] **Step 26: Commit**

```bash
git add playwright.config.ts vite.config.ts tests/e2e/prepare.mjs tests/e2e/comments.spec.ts tests/e2e/ignored.spec.ts src/web/index.html src/web/main.ts src/web/style.css src/web/api.ts src/web/state.ts src/web/lib/scrollSync.ts src/web/components src/web/App.vue
git commit -m "feat: add files view with comments in raw and rendered panes"
```

---

### Task 11: The "Comments" view, handoff and changing the directory

**Files:**
- Create: `src/web/components/CommentRow.vue`
- Create: `src/web/components/CommentsView.vue`
- Create: `src/web/components/DirPicker.vue`
- Modify: `src/web/App.vue` (whole file)
- Modify: `playwright.config.ts` (whole file)
- Test: `tests/e2e/round.spec.ts`
- Create: `README.md`

**Interfaces:**
- Consumes: `store`, `openFile`, `navigate`, `init`, `copyAndHandOff`, `removeResolved`, `changeRoot` from `src/web/state.ts`; `api.dirs`; `CommentActions`, `CommentBadges`, `FilesView`; `needsCheckQuestion`, `t`.
- Produces:
  - `CommentRow`: props `comment: CommentView`
  - `CommentsView` (no props)
  - `DirPicker`: event `close()`
  - full `App.vue` with the "Files" and "Comments (N)" tabs
- Classes the end-to-end tests rely on: `.output`, `.badge.handed-off`, `.needs-check-group`, `.comment-row`, `.comment-row-main`, `.dir-current`.

- [ ] **Step 1: Replace `playwright.config.ts`** (adds the `round` instance)

````ts
import path from 'node:path';
import { defineConfig } from '@playwright/test';

const servers = [
  { name: 'comments', port: 4599 },
  { name: 'ignored', port: 4600 },
  { name: 'round', port: 4601 },
];

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  workers: 1,
  use: {
    permissions: ['clipboard-read', 'clipboard-write'],
  },
  webServer: servers.map(({ name, port }) => ({
    command: `node tests/e2e/prepare.mjs ${name} && node dist/server/cli.js tests/e2e/.work/${name}/root --no-open --port ${port}`,
    url: `http://127.0.0.1:${port}/`,
    reuseExistingServer: false,
    env: {
      DOCSREVIEW_TOKEN: 'e2e',
      DOCSREVIEW_HOME: path.resolve('tests/e2e/.work', name, 'home'),
    },
  })),
});
````

- [ ] **Step 2: Write the end-to-end test that fails**

Create `tests/e2e/round.spec.ts`:

````ts
import fs from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const ROOT = path.resolve('tests/e2e/.work/round/root');
const FIRST_OUTPUT = '### docs/guide.md:3 > give the npx command\n\n### docs/guide.md:6 > expand this step';

test.use({ baseURL: 'http://127.0.0.1:4601' });

test('a full review round', async ({ page }) => {
  await page.goto('/?token=e2e');
  await expect(page.locator('.file-path')).toHaveText('docs/guide.md');

  const raw = page.locator('[data-pane="raw"]');
  const render = page.locator('[data-pane="render"]');

  await test.step('comment on a line in the raw pane', async () => {
    await raw.locator('.raw-line').nth(2).hover();
    await raw.getByRole('button', { name: 'Add comment: 3', exact: true }).click();
    await page.getByPlaceholder('Comment text').fill('give the npx command');
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(raw.locator('.comment')).toHaveCount(1);
    await expect(render.locator('.comment')).toHaveCount(1);
  });

  await test.step('comment on a block in the render pane', async () => {
    await render.locator('li', { hasText: 'second step' }).hover();
    await render.getByRole('button', { name: 'Add comment: 6', exact: true }).click();
    await page.getByPlaceholder('Comment text').fill('expand this step');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(raw.locator('.comment')).toHaveCount(2);
    await expect(render.locator('.comment')).toHaveCount(2);
  });

  const output = page.getByRole('textbox', { name: 'Output' });
  const copy = page.locator('.output').getByRole('button', { name: 'Copy' });

  await test.step('copy the output, which starts a round', async () => {
    await page.getByRole('button', { name: 'Comments (2)' }).click();
    await expect(output).toHaveValue(FIRST_OUTPUT);
    await copy.click();
    await expect(page.getByRole('status')).toHaveText('Copied. A new round has started.');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(FIRST_OUTPUT);
    await expect(page.locator('.badge.handed-off')).toHaveCount(2);
  });

  await test.step('the agent changes one file and adds another', async () => {
    await fs.writeFile(
      path.join(ROOT, 'docs/guide.md'),
      ['# Guide', '', 'Run `npx docsreview`.', '', '- first step', '- second step', ''].join('\n'),
    );
    await fs.writeFile(path.join(ROOT, 'docs/new.md'), '# New\n');
    await expect(page.locator('.needs-check-group .comment-row')).toHaveCount(1);
    await expect(page.locator('.needs-check-group')).toContainText('line changed');
  });

  await test.step('copying again asks about comments that need a check', async () => {
    await copy.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('1 comment from the previous round has a changed line. Copy anyway?');
    await dialog.getByRole('button', { name: 'Show them' }).click();
    await expect(dialog).toHaveCount(0);
  });

  await test.step('the files view shows what changed in this round', async () => {
    await page.locator('.needs-check-group .comment-row-main').click();
    await expect(page.locator('.tree-file', { hasText: 'guide.md' }).locator('.badge')).toHaveText('changed');
    await expect(page.locator('.tree-file', { hasText: 'new.md' }).locator('.badge')).toHaveText('new');
    await expect(raw.locator('.raw-line.changed')).toHaveCount(1);
    await expect(render.locator('p.changed')).toHaveText('Run npx docsreview.');
    const card = raw.locator('.comment.needs-check');
    await expect(card).toContainText('was: Run `npm start`.');
    await card.getByRole('button', { name: 'Resolve' }).click();
    await expect(raw.locator('.comment')).toHaveCount(1);
  });

  await test.step('the resolved comment is gone from the output', async () => {
    await page.getByRole('button', { name: 'Comments (1)' }).click();
    await expect(output).toHaveValue('### docs/guide.md:6 > expand this step');
  });
});

test('the working directory can be changed and restored from the recent list', async ({ page }) => {
  await page.goto('/?token=e2e');
  await page.getByRole('button', { name: 'Change directory' }).click();
  const dialog = page.getByRole('dialog', { name: 'Change working directory' });

  await dialog.getByRole('button', { name: 'docs/', exact: true }).click();
  await expect(dialog.locator('.dir-current')).toHaveText(path.join(ROOT, 'docs'));
  await dialog.getByRole('button', { name: 'Select this directory' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.root')).toHaveText(path.join(ROOT, 'docs'));
  await expect(page.locator('.file-path')).toHaveText('guide.md');
  await expect(page.getByRole('button', { name: 'Comments (0)' })).toBeVisible();

  await page.getByRole('button', { name: 'Change directory' }).click();
  await dialog.getByRole('button', { name: ROOT, exact: true }).click();
  await expect(page.locator('.root')).toHaveText(ROOT);
  await expect(page.locator('.file-path')).toHaveText('docs/guide.md');
});
````

- [ ] **Step 3: Run the test and check that it fails**

Run: `npm run test:e2e -- tests/e2e/round.spec.ts`
Expected: FAIL, because the page has no "Comments (2)" or "Change directory" button.

- [ ] **Step 4: Create `src/web/components/CommentRow.vue`**

````vue
<script setup lang="ts">
import type { CommentView } from '../../core/types.js';
import { openFile } from '../state.js';
import CommentActions from './CommentActions.vue';
import CommentBadges from './CommentBadges.vue';

const props = defineProps<{ comment: CommentView }>();

function open(): void {
  if (!props.comment.fileMissing) openFile(props.comment.file, props.comment.currentLine);
}
</script>

<template>
  <li class="comment-row" :class="[comment.status, { 'needs-check': comment.needsCheck }]">
    <button type="button" class="comment-row-main" :disabled="comment.fileMissing" @click="open">
      <span class="location">{{ comment.file }}:{{ comment.currentLine }}</span>
      <CommentBadges :comment="comment" />
      <span class="comment-text">{{ comment.text }}</span>
    </button>
    <CommentActions :comment="comment" />
  </li>
</template>
````

- [ ] **Step 5: Create `src/web/components/CommentsView.vue`**

The first click on "Copy" with comments to check opens the question; copying happens only after clicking "Copy" in the question. `copyAndHandOff` from `state.ts` does the copying and records the handoff: clipboard first, then `POST /api/handoff`.

````vue
<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import type { CommentView } from '../../core/types.js';
import { copyAndHandOff, removeResolved, store } from '../state.js';
import { needsCheckQuestion, t } from '../strings.js';
import CommentRow from './CommentRow.vue';

type Filter = 'open' | 'resolved' | 'all';

const filter = ref<Filter>('open');
const confirming = ref(false);
const checkGroup = ref<HTMLElement | null>(null);

const filters: Array<{ value: Filter; label: string }> = [
  { value: 'open', label: t.filterOpen },
  { value: 'resolved', label: t.filterResolved },
  { value: 'all', label: t.filterAll },
];

const filtered = computed(() =>
  store.comments.comments.filter((comment) => filter.value === 'all' || comment.status === filter.value),
);
const toCheck = computed(() => filtered.value.filter((comment) => comment.needsCheck));
const groups = computed(() => {
  const byFile = new Map<string, CommentView[]>();
  for (const comment of filtered.value) {
    if (comment.needsCheck) continue;
    byFile.set(comment.file, [...(byFile.get(comment.file) ?? []), comment]);
  }
  return [...byFile];
});
const pendingChecks = computed(() => store.comments.comments.filter((comment) => comment.needsCheck).length);
const hasResolved = computed(() => store.comments.comments.some((comment) => comment.status === 'resolved'));
const canCopy = computed(() => store.comments.output !== '' && store.connected);

async function copy(): Promise<void> {
  if (pendingChecks.value > 0 && !confirming.value) {
    confirming.value = true;
    return;
  }
  confirming.value = false;
  await copyAndHandOff();
}

async function showThem(): Promise<void> {
  confirming.value = false;
  filter.value = 'open';
  await nextTick();
  checkGroup.value?.scrollIntoView({ block: 'start' });
}
</script>

<template>
  <div class="comments-view">
    <section class="comments-list">
      <div class="toolbar">
        <div class="filters" role="group">
          <button
            v-for="option in filters"
            :key="option.value"
            type="button"
            :class="{ active: filter === option.value }"
            :aria-pressed="filter === option.value"
            @click="filter = option.value"
          >
            {{ option.label }}
          </button>
        </div>
        <button type="button" :disabled="!hasResolved || !store.connected" @click="removeResolved()">
          {{ t.removeResolved }}
        </button>
      </div>
      <div class="comments-scroll">
        <p v-if="filtered.length === 0" class="empty">{{ t.noComments }}</p>
        <div v-if="toCheck.length > 0" ref="checkGroup" class="comment-group needs-check-group">
          <h3>{{ t.groupNeedsCheck }}</h3>
          <ul>
            <CommentRow v-for="comment in toCheck" :key="comment.id" :comment="comment" />
          </ul>
        </div>
        <div v-for="[file, comments] in groups" :key="file" class="comment-group">
          <h3>{{ file }}</h3>
          <ul>
            <CommentRow v-for="comment in comments" :key="comment.id" :comment="comment" />
          </ul>
        </div>
      </div>
    </section>
    <section class="output">
      <div class="toolbar">
        <strong>{{ t.output }}</strong>
        <button type="button" class="primary" :disabled="!canCopy" @click="copy">{{ t.copy }}</button>
      </div>
      <textarea
        class="output-text"
        readonly
        :aria-label="t.output"
        :placeholder="t.noOpenComments"
        :value="store.comments.output"
      ></textarea>
    </section>
    <div v-if="confirming" class="modal-backdrop" @click.self="confirming = false">
      <div class="modal" role="dialog" aria-modal="true">
        <p>{{ needsCheckQuestion(pendingChecks) }} {{ t.copyAnyway }}</p>
        <div class="modal-actions">
          <button type="button" @click="showThem">{{ t.showThem }}</button>
          <button type="button" class="primary" @click="copy">{{ t.copy }}</button>
        </div>
      </div>
    </div>
  </div>
</template>
````

- [ ] **Step 6: Create `src/web/components/DirPicker.vue`**

````vue
<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import type { DirListing } from '../../core/types.js';
import { api } from '../api.js';
import { changeRoot, store } from '../state.js';
import { t } from '../strings.js';

const emit = defineEmits<{ close: [] }>();

const listing = ref<DirListing | null>(null);
const error = ref<string | null>(null);

async function browse(path?: string): Promise<void> {
  try {
    listing.value = await api.dirs(path);
    error.value = null;
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  }
}

function child(name: string): string {
  const base = listing.value?.path ?? '';
  return base.endsWith('/') ? `${base}${name}` : `${base}/${name}`;
}

async function choose(path: string): Promise<void> {
  if (await changeRoot(path)) {
    emit('close');
  } else {
    error.value = store.error;
    store.error = null;
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') emit('close');
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown);
  void browse(store.session?.root);
});
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown));
</script>

<template>
  <div class="modal-backdrop" @click.self="emit('close')">
    <div class="modal dir-picker" role="dialog" aria-modal="true" :aria-label="t.pickerTitle">
      <h2>{{ t.pickerTitle }}</h2>
      <p v-if="error !== null" class="banner error" role="alert">{{ error }}</p>
      <section v-if="(store.session?.recent.length ?? 0) > 0">
        <h3>{{ t.recent }}</h3>
        <ul class="dir-list">
          <li v-for="dir in store.session?.recent" :key="dir">
            <button type="button" @click="choose(dir)">{{ dir }}</button>
          </li>
        </ul>
      </section>
      <section v-if="listing !== null">
        <h3>{{ t.browse }}</h3>
        <p class="dir-current">{{ listing.path }}</p>
        <ul class="dir-list dir-browser">
          <li v-if="listing.parent !== null">
            <button type="button" @click="browse(listing.parent)">{{ t.parentDir }}</button>
          </li>
          <li v-for="dir in listing.dirs" :key="dir">
            <button type="button" @click="browse(child(dir))">{{ dir }}/</button>
          </li>
        </ul>
        <p v-if="listing.dirs.length === 0" class="hint">{{ t.noSubdirs }}</p>
      </section>
      <div class="modal-actions">
        <button type="button" @click="emit('close')">{{ t.cancel }}</button>
        <button type="button" class="primary" :disabled="listing === null" @click="listing && choose(listing.path)">
          {{ t.chooseThis }}
        </button>
      </div>
    </div>
  </div>
</template>
````

- [ ] **Step 7: Replace `src/web/App.vue`**

````vue
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import CommentsView from './components/CommentsView.vue';
import DirPicker from './components/DirPicker.vue';
import FilesView from './components/FilesView.vue';
import { init, navigate, store } from './state.js';
import { t } from './strings.js';

const pickerOpen = ref(false);
const warningDismissed = ref(false);

const openCount = computed(
  () => store.comments.comments.filter((comment) => comment.status === 'open' && !comment.fileMissing).length,
);

onMounted(init);
</script>

<template>
  <div class="app">
    <header class="header">
      <strong class="app-name">{{ t.appName }}</strong>
      <nav class="tabs">
        <button type="button" :class="{ active: store.route.tab === 'files' }" @click="navigate({ tab: 'files' })">
          {{ t.tabFiles }}
        </button>
        <button
          type="button"
          :class="{ active: store.route.tab === 'comments' }"
          @click="navigate({ tab: 'comments' })"
        >
          {{ t.tabComments }} ({{ openCount }})
        </button>
      </nav>
      <span class="root" :title="store.session?.root">{{ store.session?.root }}</span>
      <button type="button" :disabled="!store.connected" @click="pickerOpen = true">{{ t.changeDir }}</button>
    </header>
    <div v-if="!store.connected" class="banner error" role="alert">{{ t.connectionLost }}</div>
    <div v-if="store.session?.warning && !warningDismissed" class="banner warning" role="alert">
      {{ store.session.warning }}
      <button type="button" @click="warningDismissed = true">{{ t.dismiss }}</button>
    </div>
    <div v-if="store.error !== null" class="banner error" role="alert">
      {{ store.error }}
      <button type="button" @click="store.error = null">{{ t.dismiss }}</button>
    </div>
    <div v-if="store.notice !== null" class="banner notice" role="status">{{ store.notice }}</div>
    <FilesView v-if="store.route.tab === 'files'" @change-dir="pickerOpen = true" />
    <CommentsView v-else />
    <DirPicker v-if="pickerOpen" @close="pickerOpen = false" />
  </div>
</template>
````

- [ ] **Step 8: Check types**

Run: `npm run typecheck`
Expected: no errors.

- [ ] **Step 9: Run all end-to-end tests**

Run: `npm run test:e2e`
Expected: PASS, 7 tests in 3 files.

- [ ] **Step 10: Run the unit tests**

Run: `npm test`
Expected: PASS, 163 tests.

- [ ] **Step 11: Create `README.md`**

````markdown
# DocsReview

A local tool for reviewing Markdown files written for and by AI agents (skills, documentation, ADRs, specifications). It shows raw markdown next to the rendered version, lets you comment on lines, and generates output to paste to the agent.

## Requirements

- Node.js 20.19 or newer to run it.
- Node.js 22.12 or newer to work on the project (Vitest requires it).

## Installation

```sh
npm install
npm run build
npm link
```

## Running

Run the tool in the same directory the agent works in, because the paths in the output are relative to the working directory:

```sh
docsreview [directory] [--port <n>] [--no-open]
```

- `directory`: the working directory; defaults to the current one.
- `--port <n>`: server port; defaults to 4477, and if that is taken, the next free one.
- `--no-open`: do not open the browser.

The server listens only on `127.0.0.1` and prints the address with the token. Without the token the API does not respond.

## What a round looks like

1. In the "Files" tab you add comments to lines in the RAW pane or to blocks in the RENDER pane.
2. In the "Comments" tab you click "Copy" and paste the output to the agent. That is the handoff: it starts a new round.
3. The agent changes files. The tree marks changed and new files, and changed lines are highlighted.
4. Comments whose line changed go to the "Needs check" group. You resolve each one, edit it, or mark it as still valid.
5. The next "Copy" starts the following round.

Output format:

```
### docs/adr/0001-storage.md:8 > justify the choice
```

## Which files are shown

The tool shows `.md` files that git does not ignore. The "Show ignored" switch above the tree reveals the rest. The `.git` and `node_modules` directories are always skipped.

## Where the data lives

Comments and file snapshots live in `~/.docsreview/`, separately for each working directory. Reviewed files are never modified.

## Development

```sh
npm test            # unit and integration tests
npm run test:e2e    # build and end-to-end tests (Playwright)
npm run typecheck
```

Before the first run of the end-to-end tests: `npx playwright install chromium`.

Development mode is two processes:

```sh
npm run dev:server -- <directory>   # API on port 4477, token "dev"
npm run dev:web                     # Vite with a proxy to the API
```

Then open `http://localhost:5173/?token=dev`.

The glossary is in `CONTEXT.md`, and architectural decisions are in `docs/adr/`.
````

- [ ] **Step 12: Check the tool manually on this repository**

Run: `node dist/server/cli.js .`
Expected: the terminal prints an address with the token and the browser opens.

Check in order:
1. The tree shows `CONTEXT.md`, `README.md` and the files from `docs/`; it shows nothing from `node_modules`.
2. After opening `docs/superpowers/specs/2026-10-01-docsreview-design.md`, tables and code blocks are rendered, and scrolling one pane scrolls the other.
3. Hovering over a line in RAW and over a block in RENDER shows "+"; the added comment is visible in both panes.
4. The "Comments" tab shows the comment and the output in the format `### {path}:{line} > {text}`.
5. The "Show ignored" switch reveals files from `.superpowers/`, if such a directory exists.
6. "Change directory" opens a window with a list of subdirectories.
7. After stopping the server (Ctrl+C), the banner "No connection to the server" appears.

At the end, delete the test comment in the interface and stop the server.

- [ ] **Step 13: Commit**

```bash
git add src/web/components/CommentRow.vue src/web/components/CommentsView.vue src/web/components/DirPicker.vue src/web/App.vue playwright.config.ts tests/e2e/round.spec.ts README.md
git commit -m "feat: add comments view, handoff and directory picker"
```
