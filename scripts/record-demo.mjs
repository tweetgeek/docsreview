// Records the demo GIF in docs/demo.gif: a scripted review round against a sample project.
// Usage: npm run build && node scripts/record-demo.mjs   (needs Playwright's Chromium and ffmpeg)
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from '@playwright/test';

const PORT = 4611;
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'docsreview-demo-'));
const root = path.join(tmp, 'project');
const videos = path.join(tmp, 'video');
await fs.mkdir(path.join(root, 'docs/adr'), { recursive: true });
await fs.mkdir(path.join(root, '.git'));

const adr = (storage) => [
  '# ADR 0001: Where to store comments',
  '',
  'Status: proposed',
  '',
  '## Decision',
  '',
  storage,
  '',
  '## Consequences',
  '',
  '- Comments survive restarts.',
  '- The reviewed files are never modified.',
  '',
].join('\n');
await fs.writeFile(path.join(root, 'docs/adr/0001-storage.md'), adr('We store comments in a SQLite database.'));
await fs.writeFile(path.join(root, 'docs/guide.md'), '# Agent guide\n\nRun `npm test` before every commit.\n');

const server = spawn('node', ['dist/server/cli.js', root, '--no-open', '--port', String(PORT)], {
  env: { ...process.env, DOCSREVIEW_TOKEN: 'demo', DOCSREVIEW_HOME: path.join(tmp, 'home') },
  stdio: 'ignore',
});

try {
  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    recordVideo: { dir: videos, size: { width: 1280, height: 720 } },
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const page = await context.newPage();
  const pause = (ms) => page.waitForTimeout(ms);
  for (let i = 0; i < 50; i += 1) {
    try { await page.goto(`http://127.0.0.1:${PORT}/?token=demo`); break; } catch { await pause(200); }
  }
  await page.locator('.tree-file', { hasText: '0001-storage.md' }).click();
  await pause(1500);

  const raw = page.locator('[data-pane="raw"]');
  // 1. Comment on a line in the raw pane.
  await raw.locator('.raw-line').nth(6).hover();
  await raw.getByRole('button', { name: 'Add comment: 7', exact: true }).click();
  await page.getByPlaceholder('Comment text').pressSequentially('Why SQLite? Justify the choice.', { delay: 45 });
  await pause(500);
  await page.keyboard.press('ControlOrMeta+Enter');
  await pause(1200);

  // 2. Hand the output to the agent.
  await page.getByRole('button', { name: /^Comments/ }).click();
  await pause(1800);
  await page.locator('.output').getByRole('button', { name: 'Copy' }).click();
  await pause(2000);

  // 3. The agent rewrites the line; the comment moves to "Needs check".
  await fs.writeFile(
    path.join(root, 'docs/adr/0001-storage.md'),
    adr('We store comments as JSON files, because a database adds a dependency for no benefit.'),
  );
  await pause(2500);
  await page.getByRole('button', { name: /^Files/ }).click();
  await pause(2500);
  await page.getByRole('button', { name: /^Comments/ }).click();
  await pause(2000);
  await page.getByRole('button', { name: 'Resolve' }).first().click();
  await pause(2500);

  await context.close();
  await browser.close();
  const [webm] = (await fs.readdir(videos)).filter((f) => f.endsWith('.webm'));
  const palette = path.join(tmp, 'palette.png');
  const src = path.join(videos, webm);
  const filters = 'fps=10,scale=960:-1:flags=lanczos';
  execFileSync('ffmpeg', ['-y', '-i', src, '-vf', `${filters},palettegen`, palette], { stdio: 'ignore' });
  await fs.mkdir('docs', { recursive: true });
  execFileSync('ffmpeg', ['-y', '-i', src, '-i', palette, '-lavfi', `${filters}[x];[x][1:v]paletteuse`, 'docs/demo.gif'], { stdio: 'ignore' });
  await fs.copyFile(src, path.join(tmp, 'demo.webm'));
  console.log(`Wrote docs/demo.gif (raw video: ${path.join(tmp, 'demo.webm')})`);
} finally {
  server.kill();
}
