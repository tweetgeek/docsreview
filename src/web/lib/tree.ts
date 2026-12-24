import type { FileEntry } from '../types.js';

export interface TreeNode {
  name: string;
  path: string;
  file: FileEntry | null;
  ignored: boolean;
  children: TreeNode[];
}

/** Sorts every level and returns whether everything in this one is ignored. */
function finish(nodes: TreeNode[]): boolean {
  nodes.sort((a, b) => {
    if ((a.file === null) !== (b.file === null)) return a.file === null ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  let ignored = nodes.length > 0;
  for (const node of nodes) {
    if (node.file === null) node.ignored = finish(node.children);
    if (!node.ignored) ignored = false;
  }
  return ignored;
}

export function buildTree(files: FileEntry[]): TreeNode[] {
  const roots: TreeNode[] = [];
  const dirs = new Map<string, TreeNode>();
  for (const file of files) {
    const parts = file.path.split('/');
    let siblings = roots;
    for (let index = 0; index < parts.length - 1; index++) {
      const dirPath = parts.slice(0, index + 1).join('/');
      let dir = dirs.get(dirPath);
      if (dir === undefined) {
        dir = { name: parts[index]!, path: dirPath, file: null, ignored: false, children: [] };
        dirs.set(dirPath, dir);
        siblings.push(dir);
      }
      siblings = dir.children;
    }
    siblings.push({
      name: parts.at(-1)!,
      path: file.path,
      file,
      ignored: file.ignored,
      children: [],
    });
  }
  finish(roots);
  return roots;
}
