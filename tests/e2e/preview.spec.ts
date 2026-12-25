import fs from 'node:fs/promises';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { addProject, blockChanges, expectActive, makeDir, openApp, removeDirs, resetProjects, treeFile, write } from './helpers.js';

const PLAN = 'docs/Rollout plan café #2.md';
const SYNTAX = ['# Syntax', '', 'Run `npm start` and **wait**.', '', '- first step', '', '```sh', 'npm install', '```', ''];

test.use({ baseURL: 'http://127.0.0.1:4601' });

test.beforeEach(async () => {
  await resetProjects('preview');
});

test.afterEach(async () => {
  await removeDirs();
});

/** Adds a project with these files and waits until its first file is shown. */
async function open(page: Page, files: Record<string, string | Buffer>): Promise<string> {
  const root = await makeDir(files);
  await openApp(page);
  await addProject(page, root);
  await expectActive(page, 'project', root);
  await expect(page.locator('.file-path')).toBeVisible();
  return root;
}

const raw = (page: Page) => page.locator('[data-pane="raw"]');
const render = (page: Page) => page.locator('[data-pane="render"]');

/** Answers requests to other hosts itself and reports them, so that nothing reaches the network. */
async function watchRemote(page: Page): Promise<string[]> {
  const requested: string[] = [];
  await page.route(
    (url) => url.hostname !== '127.0.0.1',
    (route) => {
      requested.push(route.request().url());
      return route.abort();
    },
  );
  return requested;
}

test('a file name with spaces, accented letters and a hash sign opens and survives a reload', async ({ page }) => {
  const root = await open(page, { 'a.md': '# A\n', [PLAN]: '# Plan\n' });
  await treeFile(page, path.basename(PLAN)).click();
  await expect(page.locator('.file-path')).toHaveText(PLAN);
  await expect(render(page).locator('h1')).toHaveText('Plan');

  await page.reload();

  await expectActive(page, 'project', root);
  await expect(page.locator('.file-path')).toHaveText(PLAN);
  await expect(render(page).locator('h1')).toHaveText('Plan');
});

test('a relative link to a markdown file opens it in the same window', async ({ page }) => {
  await open(page, { 'docs/links.md': 'See [the guide](guide.md).\n', 'docs/zz/guide.md': 'no\n', 'docs/guide.md': '# Guide\n' });
  await treeFile(page, 'links.md').click();

  await render(page).getByRole('link', { name: 'the guide' }).click();

  await expect(page.locator('.file-path')).toHaveText('docs/guide.md');
  await expect(render(page).locator('h1')).toHaveText('Guide');
  expect(page.context().pages()).toHaveLength(1);
});

test('a link out of the project does nothing', async ({ page }) => {
  const links = ['../../outside.md', '/etc/outside.md', '#section', 'notes.txt', 'file:///etc/outside.md'];
  const root = await open(page, {
    'docs/links.md': links.map((target, index) => `[link ${index}](${target})`).join('\n\n') + '\n',
    'docs/notes.txt': 'x',
  });
  await write(path.dirname(root), { 'outside.md': '# Outside\n' });
  const address = page.url();

  // markdown-it leaves some of these as text; whatever became a link must lead nowhere.
  const anchors = render(page).locator('a');
  await expect(anchors.first()).toBeVisible();
  for (const anchor of await anchors.all()) await anchor.click();

  await expect(page.locator('.file-path')).toHaveText('docs/links.md');
  expect(page.url()).toBe(address);
  await expect(render(page).getByRole('link', { name: 'link 0' })).toBeVisible();
  expect(page.context().pages()).toHaveLength(1);
});

test('the raw pane highlights markdown syntax without changing the text', async ({ page }) => {
  await open(page, { 'syntax.md': SYNTAX.join('\n') });
  const lines = raw(page).locator('.raw-line');

  await expect(lines.nth(0).locator('.md-heading')).toHaveText('# Syntax');
  await expect(lines.nth(2).locator('.md-inline-code')).toHaveText('`npm start`');
  await expect(lines.nth(2).locator('.md-strong')).toHaveText('**wait**');
  await expect(lines.nth(4).locator('.md-marker')).toHaveText('-');
  await expect(lines.nth(6).locator('.md-fence')).toHaveText('```sh');
  await expect(lines.nth(7).locator('.md-code')).toHaveText('npm install');

  const texts = await lines.locator('.raw-text').evaluateAll((all) => all.map((element) => element.textContent));
  expect(texts).toEqual(SYNTAX.slice(0, -1));
  const headingColor = await lines.nth(0).locator('.md-heading').evaluate((element) => getComputedStyle(element).color);
  const plainColor = await lines.nth(4).locator('.raw-text').evaluate((element) => getComputedStyle(element).color);
  expect(headingColor).not.toBe(plainColor);
});

test('panes keep a readable width on an ultrawide window', async ({ page }) => {
  await page.setViewportSize({ width: 3440, height: 1200 });
  await open(page, { 'syntax.md': SYNTAX.join('\n') });

  const main = (await page.locator('.main').boundingBox())!;
  const left = (await page.locator('.pane').nth(0).boundingBox())!;
  const right = (await page.locator('.pane').nth(1).boundingBox())!;
  expect(left.width).toBeLessThanOrEqual(900);
  expect(right.width).toBeLessThanOrEqual(900);
  expect(Math.abs(left.x + left.width - right.x)).toBeLessThanOrEqual(1);
  const leftGap = left.x - main.x;
  const rightGap = main.x + main.width - (right.x + right.width);
  expect(leftGap).toBeGreaterThan(100);
  expect(Math.abs(leftGap - rightGap)).toBeLessThanOrEqual(2);

  // The sidebar keeps its 280 pixels, so each pane gets half of the rest.
  await page.setViewportSize({ width: 1280, height: 800 });
  const narrow = (await page.locator('.pane').nth(0).boundingBox())!;
  expect(Math.abs(narrow.width - (1280 - 280) / 2)).toBeLessThanOrEqual(1);
});

test('the font size control scales the document text and is remembered', async ({ page }) => {
  await page.setViewportSize({ width: 3440, height: 1200 });
  await open(page, { 'syntax.md': SYNTAX.join('\n') });
  const fontSize = (selector: string): Promise<number> =>
    page
      .locator(selector)
      .first()
      .evaluate((element) => parseFloat(getComputedStyle(element).fontSize));
  const value = page.locator('.font-scale-value');
  const larger = page.getByRole('button', { name: 'Larger font' });
  const smaller = page.getByRole('button', { name: 'Smaller font' });

  await expect(value).toHaveText('100%');
  const rawSize = await fontSize('[data-pane="raw"] .raw-text');
  const renderSize = await fontSize('[data-pane="render"] p');
  const tree = await fontSize('.tree-row');

  await larger.click();
  await larger.click();
  await expect(value).toHaveText('125%');
  expect(await fontSize('[data-pane="raw"] .raw-text')).toBeCloseTo(rawSize * 1.25, 1);
  expect(await fontSize('[data-pane="render"] p')).toBeCloseTo(renderSize * 1.25, 1);
  expect(await fontSize('.tree-row')).toBe(tree);
  const pane = (await page.locator('.pane').first().boundingBox())!;
  expect(Math.abs(pane.width - 1125)).toBeLessThanOrEqual(1);

  await page.reload();
  await expect(value).toHaveText('125%');
  await expect(raw(page).locator('.raw-text').first()).toBeVisible();
  expect(await fontSize('[data-pane="raw"] .raw-text')).toBeCloseTo(rawSize * 1.25, 1);

  await smaller.click();
  await expect(value).toHaveText('110%');
  await value.click();
  await expect(value).toHaveText('100%');
  expect(await fontSize('[data-pane="raw"] .raw-text')).toBeCloseTo(rawSize, 1);

  for (let step = 0; step < 2; step++) await smaller.click();
  await expect(value).toHaveText('80%');
  await expect(smaller).toBeDisabled();
});

test('frontmatter is a table', async ({ page }) => {
  await open(page, { 'skill.md': '---\nname: deploy\ndescription: Use when deploying\n---\n\n# Deploy\n' });
  const table = render(page).locator('table.frontmatter');

  await expect(table.locator('th')).toHaveText(['name', 'description']);
  await expect(table.locator('td')).toHaveText(['deploy', 'Use when deploying']);
  const tableBox = (await table.boundingBox())!;
  const heading = (await render(page).locator('h1').boundingBox())!;
  expect(tableBox.y).toBeLessThan(heading.y);
});

test('HTML is text, scripts do not run and nothing is requested', async ({ page }) => {
  const requested = await watchRemote(page);
  const lines = [
    '<script>document.title = "ran"</script>',
    '',
    '<img src="https://remote.invalid/a.png" onerror="document.title = \'ran\'">',
    '',
    '![remote](https://remote.invalid/b.png)',
    '',
  ];
  await open(page, { 'html.md': lines.join('\n') });

  await expect(render(page)).toContainText('<script>document.title = "ran"</script>');
  await expect(render(page)).toContainText('<img src="https://remote.invalid/a.png"');
  await expect(render(page).locator('script, img, [onerror]')).toHaveCount(0);
  await expect(page).toHaveTitle('DocsReview');
  expect(requested).toEqual([]);
});

test('aligned columns are aligned', async ({ page }) => {
  await open(page, { 'table.md': '| left | centre | right |\n|:-----|:------:|------:|\n| a | b | c |\n' });

  for (const cells of ['th', 'td']) {
    const alignments = await render(page)
      .locator(cells)
      .evaluateAll((all) => all.map((element) => getComputedStyle(element).textAlign));
    expect(alignments, cells).toEqual(['left', 'center', 'right']);
  }
});

test('scrolling one pane moves the other', async ({ page }) => {
  const sections = Array.from({ length: 80 }, (_, n) => `## Section ${n}\n\n${'Words of the section. '.repeat(30)}\n`);
  await open(page, { 'long.md': sections.join('\n') });
  await expect(render(page).locator('h2')).toHaveCount(80);
  const offset = async (): Promise<number> => {
    const heading = (await render(page).locator('h2', { hasText: /^Section 40$/ }).boundingBox())!;
    const pane = (await render(page).boundingBox())!;
    return Math.abs(heading.y - pane.y);
  };

  await raw(page)
    .locator('.raw-line', { hasText: /## Section 40$/ })
    .evaluate((element) => element.scrollIntoView({ block: 'start' }));
  await expect.poll(offset).toBeLessThan(40);

  await raw(page).evaluate((element) => (element.scrollTop = element.scrollHeight));
  await expect
    .poll(() => render(page).evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop))
    .toBeLessThanOrEqual(1);
});

test('external links are marked to open outside the window', async ({ page }) => {
  await open(page, { 'web.md': '[site](https://remote.invalid/) [mail](mailto:a@remote.invalid)\n' });

  for (const name of ['site', 'mail']) {
    await expect(render(page).getByRole('link', { name })).toHaveAttribute('target', '_blank');
  }
});

test('a file above 1 MB is raw only and one at the limit has both panes', async ({ page }) => {
  const limit = `${'a'.repeat(1023)}\n`.repeat(1024);
  await open(page, { 'a.md': 'small\n', 'limit.md': limit, 'over.md': `${limit}a` });

  await treeFile(page, 'over.md').click();
  await expect(page.locator('.file-path')).toHaveText('over.md');
  await expect(page.locator('.main')).toContainText('larger than 1 MB');
  await expect(raw(page).locator('.raw-line')).toHaveCount(1025);
  await expect(render(page)).toHaveCount(0);

  await treeFile(page, 'limit.md').click();
  await expect(page.locator('.file-path')).toHaveText('limit.md');
  await expect(render(page).locator('p')).toHaveCount(1);
  await expect(raw(page).locator('.raw-line')).toHaveCount(1024);
  await expect(page.locator('.main')).not.toContainText('larger than 1 MB');
});

test('a deleted file shows a message', async ({ page }) => {
  await blockChanges(page);
  const root = await open(page, { 'a.md': 'a\n', 'b.md': 'b\n' });
  await fs.rm(path.join(root, 'b.md'));

  await treeFile(page, 'b.md').click();

  await expect(page.locator('.main .empty')).toHaveText('The file does not exist.');
  await expect(page.locator('[data-pane]')).toHaveCount(0);
});

test('reopening a file shows new content', async ({ page }) => {
  await blockChanges(page);
  const root = await open(page, { 'a.md': 'old text\n', 'b.md': 'b\n' });
  await treeFile(page, 'b.md').click();
  await expect(page.locator('.file-path')).toHaveText('b.md');
  await write(root, { 'a.md': 'new text\n' });

  await treeFile(page, 'a.md').click();

  await expect(render(page).locator('p')).toHaveText('new text');
  await expect(raw(page).locator('.raw-text')).toHaveText(['new text']);
});

test('the content policy blocks injected scripts and remote requests', async ({ page }) => {
  const requested = await watchRemote(page);
  await open(page, { 'a.md': 'a\n' });

  const blocked = await page.evaluate(async () => {
    const violations = new Set<string>();
    const all = new Promise<void>((resolve) => {
      document.addEventListener('securitypolicyviolation', (event) => {
        violations.add(event.effectiveDirective);
        if (violations.size === 4) resolve();
      });
    });
    const script = document.createElement('script');
    script.textContent = 'document.title = "ran"';
    const styled = document.createElement('div');
    styled.setAttribute('style', 'color: red');
    const image = document.createElement('img');
    image.src = 'https://remote.invalid/a.png';
    document.body.append(script, styled, image);
    await fetch('https://remote.invalid/data').catch(() => undefined);
    await all;
    return [...violations].sort();
  });

  expect(blocked).toEqual(['connect-src', 'img-src', 'script-src-elem', 'style-src-attr']);
  await expect(page).toHaveTitle('DocsReview');
  expect(requested).toEqual([]);
});

const message = (page: Page) => page.locator('.main .empty');

/** Lets the browser draw what has changed and pass on a scroll. */
const drawn = (page: Page): Promise<void> =>
  page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));

test('a change on disk appears in both panes', async ({ page }) => {
  const root = await open(page, { 'a.md': 'old text\n' });

  await write(root, { 'a.md': 'new text\n' });

  await expect(render(page).locator('p')).toHaveText('new text');
  await expect(raw(page).locator('.raw-text')).toHaveText(['new text']);
});

test('a refresh keeps the scroll position of both panes', async ({ page }) => {
  const sections = Array.from({ length: 80 }, (_, n) => `## Section ${n}\n\n${'Words of the section. '.repeat(30)}\n`);
  const root = await open(page, { 'long.md': sections.join('\n') });
  await expect(render(page).locator('h2')).toHaveCount(80);
  const offsets = async (): Promise<number[]> => {
    await drawn(page);
    return [await raw(page).evaluate((el) => el.scrollTop), await render(page).evaluate((el) => el.scrollTop)];
  };
  await raw(page).evaluate((element) => (element.scrollTop = element.scrollHeight / 2));
  await expect.poll(() => render(page).evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  const before = await offsets();
  await expect.poll(offsets).toEqual(before);

  sections[78] = '## Section 78\n\nChanged by the agent.\n';
  await write(root, { 'long.md': sections.join('\n') });

  await expect(render(page)).toContainText('Changed by the agent.');
  await expect(raw(page)).toContainText('Changed by the agent.');
  const after = await offsets();
  for (const pane of [0, 1]) expect(Math.abs(after[pane]! - before[pane]!)).toBeLessThanOrEqual(1);
});

test('a change of another file keeps the selection', async ({ page }) => {
  const root = await open(page, { 'a.md': 'Keep this selected.\n', 'b.md': 'b\n' });
  const paragraph = render(page).locator('p');
  await paragraph.selectText();
  const selection = (): Promise<string> => page.evaluate(() => window.getSelection()?.toString() ?? '');
  expect(await selection()).toBe('Keep this selected.');

  await write(root, { 'b.md': 'changed\n', 'c.md': 'c\n' });

  // The new file in the tree shows that the window has been refreshed.
  await expect(treeFile(page, 'c.md')).toBeVisible();
  await drawn(page);
  expect(await selection()).toBe('Keep this selected.');
  await expect(page.locator('.file-path')).toHaveText('a.md');
});

test('a deleted open file shows a message and comes back', async ({ page }) => {
  const root = await open(page, { 'a.md': 'a text\n', 'b.md': 'b\n' });

  await fs.rm(path.join(root, 'a.md'));

  await expect(message(page)).toHaveText('The file does not exist.');
  await expect(page.locator('[data-pane]')).toHaveCount(0);
  await expect(treeFile(page, 'a.md')).toHaveCount(0);
  await expect(treeFile(page, 'b.md')).toBeVisible();
  await expect(page.locator('.tree-file.active')).toHaveCount(0);

  await write(root, { 'a.md': 'back again\n' });

  await expect(render(page).locator('p')).toHaveText('back again');
  await expect(raw(page).locator('.raw-text')).toHaveText(['back again']);
  await expect(treeFile(page, 'a.md')).toBeVisible();
});

test('a renamed open file shows a message and its new name in the tree', async ({ page }) => {
  const root = await open(page, { 'a.md': 'a\n', 'other.md': 'other\n' });

  await fs.rename(path.join(root, 'a.md'), path.join(root, 'b.md'));

  await expect(treeFile(page, 'b.md')).toBeVisible();
  await expect(treeFile(page, 'a.md')).toHaveCount(0);
  await expect(message(page)).toHaveText('The file does not exist.');
  await expect(page.locator('[data-pane]')).toHaveCount(0);
});

test('the only file being deleted shows the message about the file', async ({ page }) => {
  const root = await open(page, { 'a.md': 'a\n' });

  await fs.rm(path.join(root, 'a.md'));

  await expect(message(page)).toHaveText('The file does not exist.');
  await expect(page.locator('.tree-file')).toHaveCount(0);

  await write(root, { 'a.md': 'back again\n' });
  await expect(render(page).locator('p')).toHaveText('back again');
});

test('a window that cannot follow the disk says so, and the message can be dismissed', async ({ page }) => {
  await blockChanges(page);
  await open(page, { 'a.md': 'a text\n' });

  const banner = page
    .getByRole('alert')
    .filter({ hasText: 'Changes on disk will not appear by themselves. Open the project again to read them.' });
  await expect(banner).toBeVisible();
  await expect(treeFile(page, 'a.md')).toBeVisible();
  await expect(render(page).locator('p')).toHaveText('a text');

  await banner.getByRole('button', { name: 'Dismiss' }).click();

  await expect(banner).toHaveCount(0);
  await expect(render(page).locator('p')).toHaveText('a text');
});
