import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';

export const TOKEN = 'e2e';

const created: string[] = [];

export function dataDir(server: string): string {
  return path.resolve('tests/e2e/.work', server, 'data');
}

/** The server reads its list from disk every time, so emptying the directory starts over. */
export async function resetProjects(server: string): Promise<void> {
  const dir = dataDir(server);
  for (const name of await fs.readdir(dir)) await fs.rm(path.join(dir, name), { recursive: true, force: true });
}

export async function write(root: string, files: Record<string, string | Buffer>): Promise<void> {
  for (const [name, content] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await fs.writeFile(path.join(root, name), content);
  }
}

/** A new directory outside of any repository, with the given files. Returns its real path. */
export async function makeDir(files: Record<string, string | Buffer> = {}, name = 'project'): Promise<string> {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'docsreview-e2e-')));
  created.push(base);
  const root = path.join(base, name);
  await fs.mkdir(root);
  await write(root, files);
  return root;
}

export async function removeDirs(): Promise<void> {
  for (const dir of created.splice(0)) await fs.rm(dir, { recursive: true, force: true });
}

/**
 * The browser never gets the stream of changes, so that what a test sees was read
 * when something was opened and not by a refresh.
 */
export async function blockChanges(page: Page): Promise<void> {
  await page.route('**/api/projects/*/changes', (route) => route.abort());
}

export async function openApp(page: Page): Promise<void> {
  await page.goto(`/?token=${TOKEN}`);
}

/** Clicks "Add project" and answers the prompt for the path; null cancels it. */
export async function addProject(page: Page, dir: string | null): Promise<void> {
  const prompted = page.waitForEvent('dialog');
  const clicked = page.getByRole('button', { name: 'Add project' }).first().click();
  const dialog = await prompted;
  expect(dialog.type()).toBe('prompt');
  if (dir === null) await dialog.dismiss();
  else await dialog.accept(dir);
  await clicked;
}

export function panel(page: Page): Locator {
  return page.getByRole('navigation', { name: 'Projects' });
}

export function projectEntry(page: Page, name: string): Locator {
  return panel(page).getByRole('button', { name, exact: true });
}

export async function expectActive(page: Page, name: string, root: string): Promise<void> {
  await expect(projectEntry(page, name)).toHaveAttribute('aria-current', 'true');
  await expect(panel(page).locator('[aria-current="true"]')).toHaveCount(1);
  await expect(page.locator('.header .root')).toHaveText(root);
}

export function treeFile(page: Page, name: string): Locator {
  return page.locator('.tree-file').getByRole('button', { name, exact: true });
}

export function treeDir(page: Page, name: string): Locator {
  return page.locator('.tree-dir').getByRole('button', { name: `${name}/` });
}
