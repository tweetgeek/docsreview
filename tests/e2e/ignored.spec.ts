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
