// Empties the data directory of one test server. `root` is a sample project for QA by hand.
import fs from 'node:fs/promises';
import path from 'node:path';

const name = process.argv[2];
if (name === undefined) throw new Error('usage: node tests/e2e/prepare.mjs <name>');

const work = path.resolve('tests/e2e/.work', name);
const guide = ['# Guide', '', 'Run `npm start`.', '', '- first step', '- second step', ''].join('\n');

await fs.rm(work, { recursive: true, force: true });
await fs.mkdir(path.join(work, 'data'), { recursive: true });
await fs.mkdir(path.join(work, 'root/docs'), { recursive: true });
// The work directory sits inside this repository, whose .gitignore ignores it.
// A .git directory makes the sample its own repository root, so those rules do not apply.
await fs.mkdir(path.join(work, 'root/.git'));
await fs.writeFile(path.join(work, 'root/docs/guide.md'), guide);
