import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  addProject,
  expectActive,
  makeDir,
  openApp,
  projectEntry,
  removeDirs,
  resetProjects,
  treeDir,
  treeFile,
  write,
} from './helpers.js';

test.use({ baseURL: 'http://127.0.0.1:4600' });

test.beforeEach(async () => {
  await resetProjects('tree');
});

test.afterEach(async () => {
  await removeDirs();
});

const showIgnored = (page: Page) => page.getByLabel('Show ignored');

async function add(page: Page, root: string): Promise<void> {
  await addProject(page, root);
  await expectActive(page, path.basename(root), root);
}

test('show ignored reveals and hides marked files', async ({ page }) => {
  const root = await makeDir({
    '.gitignore': 'vendor/\n',
    'docs/a.md': 'a\n',
    'vendor/pkg/README.md': '# Vendor\n',
  });
  await openApp(page);
  await add(page, root);
  await expect(treeFile(page, 'a.md')).toBeVisible();
  await expect(treeDir(page, 'vendor')).toHaveCount(0);

  await showIgnored(page).check();
  await expect(page.locator('.tree-dir.ignored').filter({ hasText: 'vendor/' })).toBeVisible();
  await treeDir(page, 'vendor').click();
  await treeDir(page, 'pkg').click();
  await expect(page.locator('.tree-file.ignored', { hasText: 'README.md' })).toBeVisible();
  await expect(page.locator('.tree-file.ignored', { hasText: 'a.md' })).toHaveCount(0);

  await page.reload();
  await expect(showIgnored(page)).toBeChecked();
  await showIgnored(page).uncheck();
  await expect(treeDir(page, 'vendor')).toHaveCount(0);
  await expect(treeFile(page, 'a.md')).toBeVisible();
});

test('a project without visible files points to the switch', async ({ page }) => {
  const root = await makeDir({ 'docs/guide.md': '# Guide\n' });
  // The repository around the project ignores all of it.
  await write(path.dirname(root), { '.git/HEAD': '', '.gitignore': 'project/\n' });
  await openApp(page);
  await add(page, root);

  await expect(page.locator('.main .empty')).toContainText('No .md files in this directory.');
  await expect(page.locator('.main .empty')).toContainText('Show ignored');

  await showIgnored(page).check();
  await expect(page.locator('.tree-file.ignored', { hasText: 'guide.md' })).toBeVisible();
  await expect(page.locator('.file-path')).toHaveText('docs/guide.md');
});

test('ignored directories start collapsed', async ({ page }) => {
  const root = await makeDir({ '.gitignore': 'vendor/\n', 'docs/a.md': 'a\n', 'vendor/b.md': 'b\n' });
  await openApp(page);
  await add(page, root);

  await showIgnored(page).check();

  await expect(treeDir(page, 'docs')).toHaveAttribute('aria-expanded', 'true');
  await expect(treeDir(page, 'vendor')).toHaveAttribute('aria-expanded', 'false');
  await expect(treeFile(page, 'b.md')).toHaveCount(0);
});

test('collapsed directories are remembered per project', async ({ page }) => {
  const first = await makeDir({ 'docs/a.md': 'a\n' }, 'first');
  const second = await makeDir({ 'docs/b.md': 'b\n' }, 'second');
  await openApp(page);
  await add(page, first);
  await add(page, second);
  await projectEntry(page, 'first').click();
  await expect(treeFile(page, 'a.md')).toBeVisible();

  await treeDir(page, 'docs').click();
  await expect(treeFile(page, 'a.md')).toHaveCount(0);

  await projectEntry(page, 'second').click();
  await expect(treeDir(page, 'docs')).toHaveAttribute('aria-expanded', 'true');
  await expect(treeFile(page, 'b.md')).toBeVisible();

  await projectEntry(page, 'first').click();
  await expect(treeDir(page, 'docs')).toHaveAttribute('aria-expanded', 'false');
  await page.reload();
  await expect(treeDir(page, 'docs')).toHaveAttribute('aria-expanded', 'false');
});

test('show ignored goes back to the stored value when it cannot be saved', async ({ page }) => {
  const root = await makeDir({ '.gitignore': 'vendor/\n', 'a.md': 'a\n', 'vendor/b.md': 'b\n' });
  await openApp(page);
  await add(page, root);
  const refuseSaving = () =>
    page.route('**/api/projects/*', (route) =>
      route.request().method() === 'PATCH'
        ? route.fulfill({ status: 500, json: { error: 'Cannot save.' } })
        : route.fallback(),
    );

  await refuseSaving();
  await showIgnored(page).click();
  await expect(page.getByRole('alert')).toContainText('Cannot save.');
  await expect(showIgnored(page)).not.toBeChecked();
  await expect(treeDir(page, 'vendor')).toHaveCount(0);

  await page.unroute('**/api/projects/*');
  await showIgnored(page).check();
  await expect(treeDir(page, 'vendor')).toBeVisible();

  await refuseSaving();
  await showIgnored(page).click();
  await expect(page.getByRole('alert')).toContainText('Cannot save.');
  await expect(showIgnored(page)).toBeChecked();
  await expect(treeDir(page, 'vendor')).toBeVisible();
});
