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

test('a draft survives file changes and saving it on a changed file asks to check the line', async ({ page }) => {
  await page.goto('/?token=e2e');
  await page.locator('.tree-file', { hasText: 'guide.md' }).click();
  const raw = page.locator('[data-pane="raw"]');
  const render = page.locator('[data-pane="render"]');
  const field = page.getByPlaceholder('Comment text');
  const original = await fs.readFile(GUIDE, 'utf8');

  await render.locator('li', { hasText: 'first step' }).hover();
  await render.getByRole('button', { name: 'Add comment: 5', exact: true }).click();
  await field.fill('while typing');

  await test.step('the typed text survives a refresh caused by another file appearing', async () => {
    await fs.writeFile(path.join(ROOT, 'docs/later.md'), '# Later\n');
    await expect(page.locator('.tree-file', { hasText: 'later.md' })).toBeVisible();
    await expect(field).toHaveValue('while typing');
  });

  await test.step('the typed text survives a change of the open file', async () => {
    await fs.writeFile(GUIDE, `New first line.\n\n${original}`);
    await expect(render.locator('p', { hasText: 'New first line.' })).toBeVisible();
    await expect(field).toHaveValue('while typing');
  });

  await test.step('saving on the changed file asks to check the line and creates no comment', async () => {
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('alert')).toContainText('The file changed while you were typing');
    await expect(field).toHaveValue('while typing');
    await expect(page.locator('.comment', { hasText: 'while typing' })).toHaveCount(0);
  });

  await test.step('saving again creates the comment on the draft line in the current content', async () => {
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(field).toHaveCount(0);
    await expect(render.locator('.comment', { hasText: 'while typing' })).toHaveCount(1);
    await expect(raw.locator('.raw-line[data-line-start="5"] + .raw-comments .comment')).toContainText(
      'while typing',
    );
  });

  await fs.writeFile(GUIDE, original);
  await expect(render.locator('p', { hasText: 'New first line.' })).toHaveCount(0);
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

test('a relative link to a markdown file opens it in the same tab', async ({ page }) => {
  await page.goto('/?token=e2e');
  await page.locator('.tree-file', { hasText: 'links.md' }).click();
  await expect(page.locator('.file-path')).toHaveText('docs/links.md');

  await page.locator('[data-pane="render"] a', { hasText: 'the guide' }).click();
  await expect(page.locator('.file-path')).toHaveText('docs/guide.md');
  expect(page.context().pages()).toHaveLength(1);
});

test('double-clicking Save on a new draft creates exactly one comment', async ({ page }) => {
  await page.goto('/?token=e2e');
  await page.locator('.tree-file', { hasText: 'guide.md' }).click();
  const raw = page.locator('[data-pane="raw"]');

  await raw.locator('.raw-line').nth(0).hover();
  await raw.getByRole('button', { name: 'Add comment: 1', exact: true }).click();
  await page.getByPlaceholder('Comment text').fill('double click');
  await page.getByRole('button', { name: 'Save' }).dblclick();

  await expect(raw.locator('.comment', { hasText: 'double click' })).toHaveCount(1);
  await page.waitForTimeout(500);
  await page.reload();
  await expect(page.locator('.file-path')).toHaveText('docs/guide.md');
  await expect(raw.locator('.comment', { hasText: 'double click' })).toHaveCount(1);
});

test('an edit of a comment in the rendered pane survives a change of the open file', async ({ page }) => {
  await page.goto('/?token=e2e');
  await page.locator('.tree-file', { hasText: 'guide.md' }).click();
  const raw = page.locator('[data-pane="raw"]');
  const render = page.locator('[data-pane="render"]');
  const original = await fs.readFile(GUIDE, 'utf8');

  await raw.locator('.raw-line').nth(2).hover();
  await raw.getByRole('button', { name: 'Add comment: 3', exact: true }).click();
  await page.getByPlaceholder('Comment text').fill('to edit');
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(render.locator('.comment', { hasText: 'to edit' })).toHaveCount(1);

  await render.locator('.comment', { hasText: 'to edit' }).getByRole('button', { name: 'Edit' }).click();
  const editField = render.locator('.comment .comment-form textarea');
  await editField.fill('after edit');

  await fs.writeFile(GUIDE, `Added at the top.\n\n${original}`);
  await expect(render.locator('p', { hasText: 'Added at the top.' })).toBeVisible();
  await expect(editField).toHaveValue('after edit');

  await render.locator('.comment .comment-form').getByRole('button', { name: 'Save' }).click();
  await expect(render.locator('.comment .comment-form')).toHaveCount(0);
  await expect(render.locator('.comment', { hasText: 'after edit' })).toHaveCount(1);
  await expect(raw.locator('.comment', { hasText: 'after edit' })).toHaveCount(1);

  await fs.writeFile(GUIDE, original);
  await expect(render.locator('p', { hasText: 'Added at the top.' })).toHaveCount(0);
});

test('the raw pane highlights markdown syntax without changing the text', async ({ page }) => {
  await page.goto('/?token=e2e');
  await page.locator('.tree-file', { hasText: 'syntax.md' }).click();
  await expect(page.locator('.file-path')).toHaveText('docs/syntax.md');
  const lines = page.locator('[data-pane="raw"] .raw-line');

  await expect(lines.nth(0).locator('.md-heading')).toHaveText('# Syntax');
  await expect(lines.nth(2).locator('.md-inline-code')).toHaveText('`npm start`');
  await expect(lines.nth(2).locator('.md-strong')).toHaveText('**wait**');
  await expect(lines.nth(4).locator('.md-marker')).toHaveText('-');
  await expect(lines.nth(6).locator('.md-fence')).toHaveText('```sh');
  await expect(lines.nth(7).locator('.md-code')).toHaveText('npm install');

  const text = await lines.nth(2).locator('.raw-text').evaluate((element) => element.textContent);
  expect(text).toBe('Run `npm start` and **wait**.');
  const headingColor = await lines.nth(0).locator('.md-heading').evaluate((element) => getComputedStyle(element).color);
  const plainColor = await lines.nth(4).locator('.raw-text').evaluate((element) => getComputedStyle(element).color);
  expect(headingColor).not.toBe(plainColor);
});

test('panes keep a readable width on an ultrawide window', async ({ page }) => {
  await page.setViewportSize({ width: 3440, height: 1200 });
  await page.goto('/?token=e2e');
  await page.locator('.tree-file', { hasText: 'syntax.md' }).click();
  await expect(page.locator('.file-path')).toHaveText('docs/syntax.md');

  const main = (await page.locator('.main').boundingBox())!;
  const raw = (await page.locator('.pane').nth(0).boundingBox())!;
  const render = (await page.locator('.pane').nth(1).boundingBox())!;
  expect(raw.width).toBeLessThanOrEqual(900);
  expect(render.width).toBeLessThanOrEqual(900);
  expect(Math.abs(raw.x + raw.width - render.x)).toBeLessThanOrEqual(1);
  const leftGap = raw.x - main.x;
  const rightGap = main.x + main.width - (render.x + render.width);
  expect(leftGap).toBeGreaterThan(100);
  expect(Math.abs(leftGap - rightGap)).toBeLessThanOrEqual(2);

  await page.getByRole('button', { name: /^Comments/ }).click();
  const list = (await page.locator('.comments-list').boundingBox())!;
  const output = (await page.locator('.output').boundingBox())!;
  expect(list.width).toBeLessThanOrEqual(900);
  expect(output.width).toBeLessThanOrEqual(900);
  expect(Math.abs(list.x - (3440 - (output.x + output.width)))).toBeLessThanOrEqual(2);

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole('button', { name: 'Files' }).click();
  await expect(page.locator('.file-path')).toHaveText('docs/syntax.md');
  const narrow = (await page.locator('.pane').nth(0).boundingBox())!;
  expect(Math.abs(narrow.width - (1280 - 280) / 2)).toBeLessThanOrEqual(1);
});

test('the font size control scales the document text and is remembered', async ({ page }) => {
  await page.setViewportSize({ width: 3440, height: 1200 });
  await page.goto('/?token=e2e');
  await page.locator('.tree-file', { hasText: 'syntax.md' }).click();
  await expect(page.locator('.file-path')).toHaveText('docs/syntax.md');

  const fontSize = (selector: string): Promise<number> =>
    page
      .locator(selector)
      .first()
      .evaluate((element) => parseFloat(getComputedStyle(element).fontSize));
  const value = page.locator('.font-scale-value');
  const larger = page.getByRole('button', { name: 'Larger font' });
  const smaller = page.getByRole('button', { name: 'Smaller font' });

  await expect(value).toHaveText('100%');
  const raw = await fontSize('[data-pane="raw"] .raw-text');
  const render = await fontSize('[data-pane="render"] p');
  const tree = await fontSize('.tree-row');

  await larger.click();
  await larger.click();
  await expect(value).toHaveText('125%');
  expect(await fontSize('[data-pane="raw"] .raw-text')).toBeCloseTo(raw * 1.25, 1);
  expect(await fontSize('[data-pane="render"] p')).toBeCloseTo(render * 1.25, 1);
  expect(await fontSize('.tree-row')).toBe(tree);
  const pane = (await page.locator('.pane').first().boundingBox())!;
  expect(Math.abs(pane.width - 1125)).toBeLessThanOrEqual(1);

  await page.reload();
  await expect(value).toHaveText('125%');
  expect(await fontSize('[data-pane="raw"] .raw-text')).toBeCloseTo(raw * 1.25, 1);

  await smaller.click();
  await expect(value).toHaveText('110%');
  await value.click();
  await expect(value).toHaveText('100%');
  expect(await fontSize('[data-pane="raw"] .raw-text')).toBeCloseTo(raw, 1);

  for (let step = 0; step < 2; step++) await smaller.click();
  await expect(value).toHaveText('80%');
  await expect(smaller).toBeDisabled();
});
