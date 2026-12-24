# DocsReview

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A local tool for reviewing Markdown files written for and by AI agents (skills, documentation, ADRs, specifications). It shows the raw Markdown next to the rendered version, lets you comment on lines and produces output you can paste straight back to the agent.

![DocsReview demo](docs/demo.gif)

## Requirements

- Node.js 20.19 or newer to run it.
- Node.js 22.12 or newer to work on the project (Vitest requires it).

## Installation

```sh
npm install
npm run build
npm link
```

## Usage

Run the tool in the same directory the agent works in, because paths in the output are relative to the working directory:

```sh
docsreview [directory] [--port <n>] [--no-open]
```

- `directory`: working directory; defaults to the current one.
- `--port <n>`: server port; defaults to 4477, or the next free one if that is taken.
- `--no-open`: do not open the browser.

The server listens on `127.0.0.1` only and prints an address containing a token. Without the token the API does not respond.

## What a round looks like

1. In the "Files" tab, add comments to lines in the RAW pane or to blocks in the RENDER pane.
2. In the "Comments" tab, click "Copy" and paste the output to the agent. This is the handoff: it starts a new round.
3. The agent changes the files. The tree marks changed and new files, and changed lines are highlighted.
4. Comments whose line changed land in the "Needs check" group. You resolve each one, edit it, or mark it as still valid.
5. The next "Copy" starts the next round.

Output format:

```
### docs/adr/0001-storage.md:8 > justify the choice
```

## Which files are shown

The tool shows `.md` files that git does not ignore. The "Show ignored" toggle above the tree reveals the rest. The `.git` and `node_modules` directories are always skipped.

## Where data is stored

Comments and file snapshots live in `~/.docsreview/`, separately for each working directory. Reviewed files are never modified.

## Development

```sh
npm test            # unit and integration tests
npm run test:e2e    # build and end-to-end tests (Playwright)
npm run typecheck
```

Before the first end-to-end run: `npx playwright install chromium`.

Development mode is two processes:

```sh
npm run dev:server -- <directory>   # API on port 4477, token "dev"
npm run dev:web                     # Vite with a proxy to the API
```

Then open `http://localhost:5173/?token=dev`.

The glossary is in `CONTEXT.md` and architectural decisions are in `docs/adr/`.

## License

[MIT](LICENSE)
