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
  await dialog.getByRole('button', { name: 'Choose this directory' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.root')).toHaveText(path.join(ROOT, 'docs'));
  await expect(page.locator('.file-path')).toHaveText('guide.md');
  await expect(page.getByRole('button', { name: 'Comments (0)' })).toBeVisible();

  await page.getByRole('button', { name: 'Change directory' }).click();
  await dialog.getByRole('button', { name: ROOT, exact: true }).click();
  await expect(page.locator('.root')).toHaveText(ROOT);
  await expect(page.locator('.file-path')).toHaveText('docs/guide.md');
});
