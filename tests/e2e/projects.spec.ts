import fs from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import {
  addProject,
  blockChanges,
  dataDir,
  expectActive,
  makeDir,
  openApp,
  panel,
  projectEntry,
  removeDirs,
  resetProjects,
  TOKEN,
  treeFile,
  write,
} from './helpers.js';

test.use({ baseURL: 'http://127.0.0.1:4599' });

test.beforeEach(async () => {
  await resetProjects('projects');
});

test.afterEach(async () => {
  await removeDirs();
});

test('an empty list invites to add the first project', async ({ page }) => {
  await openApp(page);

  await expect(page.locator('.main')).toContainText(/first project/i);
  await expect(page.locator('.main').getByRole('button', { name: 'Add project' })).toBeVisible();
  await expect(page.locator('.tree')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('adding, cancelling and adding again', async ({ page }) => {
  const handbook = await makeDir({ 'a.md': '# A\n' }, 'handbook');
  const notes = await makeDir({ 'b.md': '# B\n' }, 'notes');
  const link = path.join(path.dirname(handbook), 'link');
  await fs.symlink(notes, link);
  await openApp(page);

  await addProject(page, handbook);
  await expectActive(page, 'handbook', handbook);
  await expect(page.locator('.file-path')).toHaveText('a.md');
  await addProject(page, notes);
  await expectActive(page, 'notes', notes);

  await addProject(page, null);
  await expect(panel(page).getByRole('button', { name: /^(handbook|notes|link)$/ })).toHaveText(['handbook', 'notes']);
  await expectActive(page, 'notes', notes);
  await expect(page.getByRole('alert')).toHaveCount(0);

  await addProject(page, handbook);
  await expectActive(page, 'handbook', handbook);
  await addProject(page, link);
  await expectActive(page, 'notes', notes);
  await expect(panel(page).getByRole('button', { name: /^(handbook|notes|link)$/ })).toHaveText(['handbook', 'notes']);
});

test('an unreadable directory shows an error', async ({ page }) => {
  const kept = await makeDir({ 'a.md': '# A\n', 'file.txt': 'x' }, 'kept');
  await openApp(page);
  await addProject(page, kept);
  await expectActive(page, 'kept', kept);

  for (const bad of [path.join(kept, 'missing'), path.join(kept, 'file.txt')]) {
    await addProject(page, bad);

    await expect(page.getByRole('alert').filter({ hasText: bad })).toBeVisible();
    await expectActive(page, 'kept', kept);
    await expect(treeFile(page, 'a.md')).toBeVisible();
    await expect(panel(page).getByRole('button', { name: /^(missing|file\.txt)$/ })).toHaveCount(0);
  }
});

test('many projects and equal names are listed with their paths', async ({ page }) => {
  const names = Array.from({ length: 23 }, (_, index) => `project-${String(23 - index).padStart(2, '0')}`);
  const roots: string[] = [];
  for (const name of names) roots.push(await makeDir({ 'a.md': `# ${name}\n` }, name));
  const docs = [await makeDir({ 'one.md': '1\n' }, 'docs'), await makeDir({ 'two.md': '2\n' }, 'docs')];
  for (const root of [...roots, ...docs]) {
    const added = await page.request.post('/api/projects', {
      headers: { authorization: `Bearer ${TOKEN}` },
      data: { path: root },
    });
    expect(added.status()).toBe(200);
  }
  await openApp(page);

  const entries = panel(page).getByRole('button', { name: /^(project-\d\d|docs)$/ });
  await expect(entries).toHaveText([...names, 'docs', 'docs']);
  await expect(entries.nth(23)).toHaveAttribute('title', docs[0]!);
  await expect(entries.nth(24)).toHaveAttribute('title', docs[1]!);
  // The list scrolls on its own and leaves room for the tree.
  await expect(treeFile(page, 'two.md')).toBeInViewport();

  await entries.nth(0).click();
  await expect(page.locator('.header .root')).toHaveText(roots[0]!);
  await entries.nth(23).click();
  await expect(page.locator('.header .root')).toHaveText(docs[0]!);
  await expect(page.locator('.file-path')).toHaveText('one.md');
});

test('switching projects changes the tree, the file and the header', async ({ page }) => {
  const first = await makeDir({ 'alpha.md': '# Alpha\n', 'docs/z.md': 'z\n' }, 'first');
  const second = await makeDir({ 'beta.md': '# Beta\n' }, 'second');
  await openApp(page);
  await addProject(page, first);
  await expectActive(page, 'first', first);
  await addProject(page, second);
  await expectActive(page, 'second', second);
  await expect(page.locator('[data-pane="render"] h1')).toHaveText('Beta');

  await projectEntry(page, 'first').click();

  await expectActive(page, 'first', first);
  await expect(treeFile(page, 'alpha.md')).toBeVisible();
  await expect(treeFile(page, 'beta.md')).toHaveCount(0);
  // The first file of the list, in the order of the paths.
  await expect(page.locator('.file-path')).toHaveText('alpha.md');
  await expect(page.locator('[data-pane="render"] h1')).toHaveText('Alpha');
});

test('switching back shows a file added on disk', async ({ page }) => {
  const first = await makeDir({ 'a.md': 'a\n' }, 'first');
  const second = await makeDir({ 'b.md': 'b\n' }, 'second');
  await blockChanges(page);
  await openApp(page);
  await addProject(page, first);
  await expectActive(page, 'first', first);
  await addProject(page, second);
  await expectActive(page, 'second', second);
  await write(first, { 'later.md': 'later\n' });

  await projectEntry(page, 'first').click();
  await expect(treeFile(page, 'later.md')).toBeVisible();

  await write(first, { 'latest.md': 'latest\n' });
  await projectEntry(page, 'first').click();
  await expect(treeFile(page, 'latest.md')).toBeVisible();
});

test('a project whose directory is gone stays listed and shows an error', async ({ page }) => {
  const gone = await makeDir({ 'a.md': 'a\n' }, 'gone');
  const kept = await makeDir({ 'b.md': 'b\n' }, 'kept');
  await openApp(page);
  await addProject(page, gone);
  await expectActive(page, 'gone', gone);
  await addProject(page, kept);
  await expectActive(page, 'kept', kept);
  await fs.rm(gone, { recursive: true });

  await projectEntry(page, 'gone').click();

  await expectActive(page, 'gone', gone);
  await expect(page.getByRole('alert').filter({ hasText: gone })).toBeVisible();
  await expect(page.locator('.tree-file')).toHaveCount(0);
  await expect(page.locator('[data-pane]')).toHaveCount(0);

  // The same at the start, when it is the last opened project.
  await openApp(page);
  await expectActive(page, 'gone', gone);
  await expect(projectEntry(page, 'kept')).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: gone })).toBeVisible();

  await projectEntry(page, 'kept').click();
  await expect(page.locator('.file-path')).toHaveText('b.md');
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('the corrupt list warning can be dismissed', async ({ page }) => {
  await fs.writeFile(path.join(dataDir('projects'), 'projects.json'), '{ not json');

  await openApp(page);

  const warning = page.getByRole('alert').filter({ hasText: 'projects.json.broken-' });
  await expect(warning).toBeVisible();
  await warning.getByRole('button', { name: 'Dismiss' }).click();
  await expect(warning).toHaveCount(0);
  await expect(page.locator('.main')).toContainText(/first project/i);
});

test('reload keeps projects and the last opened one', async ({ page }) => {
  const first = await makeDir({ 'a.md': 'a\n' }, 'first');
  const second = await makeDir({ 'b.md': 'b\n' }, 'second');
  await openApp(page);
  await addProject(page, first);
  await expectActive(page, 'first', first);
  await addProject(page, second);
  await expectActive(page, 'second', second);
  await projectEntry(page, 'first').click();
  await expectActive(page, 'first', first);

  await page.reload();
  await expectActive(page, 'first', first);
  await expect(projectEntry(page, 'second')).toBeVisible();

  // Without the address of the previous view, as after a restart.
  await openApp(page);
  await expectActive(page, 'first', first);
  await expect(page.locator('.file-path')).toHaveText('a.md');
});

test('back and forward move between projects, each with its file', async ({ page }) => {
  const handbook = await makeDir({ 'a.md': '# A\n' }, 'handbook');
  const notes = await makeDir({ 'b.md': '# B\n' }, 'notes');
  await openApp(page);
  await addProject(page, handbook);
  await expect(page.locator('.file-path')).toHaveText('a.md');
  await addProject(page, notes);
  await expect(page.locator('.file-path')).toHaveText('b.md');

  await page.goBack();
  await expectActive(page, 'handbook', handbook);
  await expect(page.locator('.file-path')).toHaveText('a.md');

  await page.goForward();
  await expectActive(page, 'notes', notes);
  await expect(page.locator('.file-path')).toHaveText('b.md');
});

test('starting the application adds no history entry', async ({ page }) => {
  const handbook = await makeDir({ 'a.md': '# A\n' }, 'handbook');
  await openApp(page);
  await addProject(page, handbook);
  await expect(page.locator('.file-path')).toHaveText('a.md');

  const fresh = await page.context().newPage();
  await openApp(fresh);

  await expect(fresh.locator('.file-path')).toHaveText('a.md');
  await fresh.goBack();
  expect(fresh.url()).toBe('about:blank');
});

test('after switching, changes of the new project appear', async ({ page }) => {
  const first = await makeDir({ 'a.md': 'a\n' }, 'first');
  const second = await makeDir({ 'b.md': 'old text\n' }, 'second');
  await openApp(page);
  await addProject(page, second);
  await expectActive(page, 'second', second);
  await addProject(page, first);
  await expectActive(page, 'first', first);
  await projectEntry(page, 'second').click();
  await expect(page.locator('[data-pane="render"] p')).toHaveText('old text');

  await write(second, { 'b.md': 'new text\n', 'later.md': 'later\n' });

  await expect(page.locator('[data-pane="render"] p')).toHaveText('new text');
  await expect(treeFile(page, 'later.md')).toBeVisible();
  await expect(treeFile(page, 'a.md')).toHaveCount(0);
});

test('going back after a refresh opens the previous project', async ({ page }) => {
  const handbook = await makeDir({ 'a.md': '# A\n' }, 'handbook');
  const notes = await makeDir({ 'b.md': '# B\n' }, 'notes');
  await openApp(page);
  await addProject(page, handbook);
  await expect(page.locator('.file-path')).toHaveText('a.md');
  await addProject(page, notes);
  await expect(page.locator('.file-path')).toHaveText('b.md');
  await write(notes, { 'b.md': '# Changed\n', 'c.md': 'c\n' });
  await expect(page.locator('[data-pane="render"] h1')).toHaveText('Changed');
  await expect(treeFile(page, 'c.md')).toBeVisible();

  await page.goBack();

  await expectActive(page, 'handbook', handbook);
  await expect(page.locator('.file-path')).toHaveText('a.md');
});

test('a project directory that disappears shows an error and returns', async ({ page }) => {
  // The watch outlives the directory on macOS only; elsewhere the project has to be opened again.
  test.skip(process.platform !== 'darwin', 'verified behaviour on macOS only');
  const root = await makeDir({ 'a.md': 'a\n' }, 'moving');
  await openApp(page);
  await addProject(page, root);
  await expect(page.locator('.file-path')).toHaveText('a.md');

  await fs.rm(root, { recursive: true });

  await expect(page.getByRole('alert').filter({ hasText: root })).toBeVisible();
  await expect(page.locator('.tree-file')).toHaveCount(0);

  await write(root, { 'a.md': 'a\n', 'back.md': 'back\n' });

  await expect(treeFile(page, 'back.md')).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: root })).toHaveCount(0);
});
