import fs from 'node:fs/promises';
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

test('files added, deleted and renamed on disk change the tree', async ({ page }) => {
  const root = await makeDir({ 'a.md': 'a\n', 'keep.md': 'keep\n', 'old.md': 'old\n' });
  await openApp(page);
  await add(page, root);
  await expect(treeFile(page, 'old.md')).toBeVisible();

  await write(root, { 'new.md': 'new\n' });
  await fs.rm(path.join(root, 'old.md'));
  await fs.rename(path.join(root, 'a.md'), path.join(root, 'b.md'));

  await expect(page.locator('.tree-file')).toHaveText(['b.md', 'keep.md', 'new.md']);
});

test('a renamed directory moves its files in the tree', async ({ page }) => {
  const root = await makeDir({ 'docs/a.md': 'a\n', 'docs/b.md': 'b\n' });
  await openApp(page);
  await add(page, root);
  await expect(treeDir(page, 'docs')).toBeVisible();

  await fs.rename(path.join(root, 'docs'), path.join(root, 'guides'));

  await expect(treeDir(page, 'guides')).toBeVisible();
  await expect(treeDir(page, 'docs')).toHaveCount(0);
  await expect(page.locator('.tree-file')).toHaveText(['a.md', 'b.md']);
});

test('a refresh keeps collapsed directories', async ({ page }) => {
  const root = await makeDir({ 'a.md': 'a\n', 'docs/z.md': 'z\n' });
  await openApp(page);
  await add(page, root);
  await treeDir(page, 'docs').click();
  await expect(treeFile(page, 'z.md')).toHaveCount(0);

  await write(root, { 'new.md': 'new\n' });

  await expect(treeFile(page, 'new.md')).toBeVisible();
  await expect(treeDir(page, 'docs')).toHaveAttribute('aria-expanded', 'false');
  await expect(treeFile(page, 'z.md')).toHaveCount(0);
});

test('a changed gitignore hides and shows files', async ({ page }) => {
  const root = await makeDir({ 'a.md': 'a\n', 'drafts/d.md': 'a draft\n' });
  await openApp(page);
  await add(page, root);
  await treeFile(page, 'd.md').click();
  await expect(page.locator('[data-pane="render"] p')).toHaveText('a draft');

  await write(root, { '.gitignore': 'drafts/\n' });

  await expect(treeDir(page, 'drafts')).toHaveCount(0);
  await expect(treeFile(page, 'a.md')).toBeVisible();
  // The open file is still on the disk, so the panes keep it.
  await expect(page.locator('.file-path')).toHaveText('drafts/d.md');
  await expect(page.locator('[data-pane="render"] p')).toHaveText('a draft');

  await write(root, { '.gitignore': '' });

  await expect(treeDir(page, 'drafts')).toBeVisible();
  await expect(treeFile(page, 'd.md')).toBeVisible();
});

test('the first file added to an empty project is listed and not opened', async ({ page }) => {
  const root = await makeDir();
  await openApp(page);
  await add(page, root);
  await expect(page.locator('.main .empty')).toContainText('No .md files in this directory.');

  await write(root, { 'plan.md': '# Plan\n' });

  await expect(treeFile(page, 'plan.md')).toBeVisible();
  await expect(page.locator('.main .empty')).toHaveText('Select a file from the tree on the left.');
  await expect(page.locator('.tree-file.active')).toHaveCount(0);
  await expect(page.locator('[data-pane]')).toHaveCount(0);
});
