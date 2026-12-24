import { describe, expect, it } from 'vitest';
import { formatRoute as formatCurrent, parseRoute } from '../../src/web/lib/route.js';
import { buildTree as buildCurrent, type TreeNode } from '../../src/web/lib/tree.js';
import type { FileEntry } from '../../src/web/types.js';

// The signatures these take once routes name a project (task 3.4) and files carry no comments (task 4.3).
const formatRoute = formatCurrent as unknown as (route: { project: number | null; file: string | null }) => string;
const buildTree = buildCurrent as unknown as (files: FileEntry[]) => TreeNode[];

function entry(path: string, overrides: Partial<FileEntry> = {}): FileEntry {
  return { path, ignored: false, ...overrides };
}

describe('buildTree', () => {
  it('nests files in directories, directories first, sorted by name', () => {
    const tree = buildTree([entry('README.md'), entry('docs/b.md'), entry('docs/adr/0001.md'), entry('docs/a.md')]);
    expect(tree.map((node) => node.name)).toEqual(['docs', 'README.md']);
    const docs = tree[0]!;
    expect(docs).toMatchObject({ path: 'docs', file: null });
    expect(docs.children.map((node) => node.name)).toEqual(['adr', 'a.md', 'b.md']);
    expect(docs.children[0]!.children[0]).toMatchObject({ name: '0001.md', path: 'docs/adr/0001.md' });
  });

  it('marks a directory as ignored only when everything inside it is ignored', () => {
    const tree = buildTree([
      entry('vendor/pkg/README.md', { ignored: true }),
      entry('docs/a.md'),
      entry('docs/local.md', { ignored: true }),
    ]);
    expect(tree.map((node) => [node.name, node.ignored])).toEqual([
      ['docs', false],
      ['vendor', true],
    ]);
    expect(tree[1]!.children[0]).toMatchObject({ name: 'pkg', ignored: true });
  });

  it('puts a directory before a file that sorts ahead of it, at every depth', () => {
    const tree = buildTree([entry('a.md'), entry('m.md'), entry('zeta/b.md'), entry('zeta/deep/c.md'), entry('zeta/a.md')]);
    expect(tree.map((node) => node.name)).toEqual(['zeta', 'a.md', 'm.md']);
    expect(tree[0]!.children.map((node) => node.name)).toEqual(['deep', 'a.md', 'b.md']);
    expect(tree[0]!.children[0]!.path).toBe('zeta/deep');
    expect(tree[1]!.children).toEqual([]);
  });

  it('returns an empty tree for no files', () => {
    expect(buildTree([])).toEqual([]);
  });
});

describe('route', () => {
  it('defaults to no project and no file', () => {
    expect(parseRoute('')).toEqual({ project: null, file: null });
  });

  it('round-trips a project and a file name with spaces, accented letters and a hash sign', () => {
    const route = { project: 12, file: 'docs/Rollout plan café #2 & more.md' };
    expect(formatRoute(route).startsWith('#')).toBe(true);
    expect(parseRoute(formatRoute(route))).toEqual(route);
  });

  it('reads the address with or without the leading hash sign', () => {
    expect(parseRoute('project=3&file=a.md')).toEqual({ project: 3, file: 'a.md' });
    expect(parseRoute('#project=3&file=a.md')).toEqual({ project: 3, file: 'a.md' });
  });

  it('takes a project that is not a positive whole number as none', () => {
    for (const value of ['abc', '', '1.5', '-1']) {
      expect(parseRoute(`#project=${value}&file=a.md`), value).toEqual({ project: null, file: 'a.md' });
    }
  });

  it('leaves out of the address what is not chosen', () => {
    expect(formatRoute({ project: 2, file: null })).toBe('#project=2');
    expect(formatRoute({ project: null, file: 'a.md' })).toBe('#file=a.md');
  });
});
