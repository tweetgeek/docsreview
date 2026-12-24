import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = path.resolve(import.meta.dirname, '../../scripts/mutate.mjs');
const RUST = 'crates/core/src/paths.rs';
const TYPESCRIPT = 'src/web/lib/tree.ts';

// Stands in for cargo: records the call and answers like cargo-mutants 27.
const FAKE_CARGO = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const work = process.env.FAKE_DIR;
fs.appendFileSync(path.join(work, 'cargo.log'), JSON.stringify(args) + '\\n');
const plan = JSON.parse(fs.readFileSync(path.join(work, 'plan.json'), 'utf8'));
if (args[0] === 'metadata') {
  const root = process.env.FAKE_REPO;
  console.log(JSON.stringify({ workspace_root: root, target_directory: path.join(root, 'target'),
    packages: [{ name: 'docsreview-core', manifest_path: path.join(root, 'crates/core/Cargo.toml') }] }));
  process.exit(0);
}
const mutant = (line) => ({ name: '${RUST}:' + line + ':5: replace f with ()', package: 'docsreview-core',
  file: '${RUST}', span: { start: { line, column: 5 }, end: { line, column: 9 } } });
const planned = plan.mutants;
// Kept now, because the script may remove its diff file afterwards.
const diffAt = args.indexOf('--in-diff');
const diffArg = args.find((a) => a.startsWith('--in-diff='));
const diffFile = diffArg ? diffArg.slice(10) : diffAt === -1 ? null : args[diffAt + 1];
if (diffFile) fs.writeFileSync(path.join(work, 'in.diff'), fs.readFileSync(diffFile));
if (args.includes('--list')) {
  const list = planned.map((summary, index) => mutant(10 + index));
  console.log(args.includes('--json') ? JSON.stringify(list) : list.map((m) => m.name).join('\\n'));
  process.exit(0);
}
if (planned.length === 0) {
  console.error(' INFO Diff changes no Rust source files');
  process.exit(0);
}
if (plan.noResult) process.exit(0);
const flag = args.findIndex((a) => a === '--output' || a === '-o');
const inline = args.find((a) => a.startsWith('--output='));
const output = path.join(inline ? inline.slice(9) : flag === -1 ? process.cwd() : args[flag + 1], 'mutants.out');
fs.mkdirSync(output, { recursive: true });
const count = (summary) => planned.filter((s) => s === summary).length;
const outcomes = [{ scenario: 'Baseline', summary: plan.baseline }];
if (plan.baseline === 'Success') {
  planned.forEach((summary, index) => outcomes.push({ scenario: { Mutant: mutant(10 + index) }, summary }));
}
fs.writeFileSync(path.join(output, 'outcomes.json'), JSON.stringify({ outcomes, total_mutants: planned.length,
  caught: count('CaughtMutant'), missed: count('MissedMutant'), timeout: count('Timeout'), unviable: count('Unviable') }));
process.exit(plan.baseline !== 'Success' ? 4 : count('MissedMutant') > 0 ? 2 : 0);
`;

// Stands in for npx and for the Stryker binary.
const FAKE_STRYKER = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const work = process.env.FAKE_DIR;
fs.appendFileSync(path.join(work, 'stryker.log'), JSON.stringify(process.argv.slice(2)) + '\\n');
process.exit(JSON.parse(fs.readFileSync(path.join(work, 'plan.json'), 'utf8')).strykerExit);
`;

interface Plan {
  mutants: Array<'CaughtMutant' | 'MissedMutant' | 'Timeout' | 'Unviable'>;
  baseline: 'Success' | 'Failure';
  noResult: boolean;
  strykerExit: number;
}

let base: string;
let repo: string;

function write(relative: string, content: string, executable = false): void {
  const file = path.join(base, relative);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
  if (executable) chmodSync(file, 0o755);
}

function git(...args: string[]): void {
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], {
    cwd: repo,
    env: { ...process.env, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1' },
    stdio: 'pipe',
  });
}

/**
 * A repository whose branch changed one Rust and one TypeScript file, with the script in it.
 * Since the branch started, origin/main changed the Rust file too.
 */
beforeEach(() => {
  base = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'docsreview-mutate-')));
  repo = path.join(base, 'repo');
  write('repo/Cargo.toml', '[workspace]\nmembers = ["crates/core"]\n');
  write('repo/crates/core/Cargo.toml', '[package]\nname = "docsreview-core"\n');
  write(`repo/${RUST}`, 'pub fn f() {}\n');
  write(`repo/${TYPESCRIPT}`, 'export const a = 1;\n');
  write('repo/stryker.config.json', JSON.stringify({ thresholds: { high: 90, low: 80, break: 80 } }));
  write('repo/.gitignore', 'node_modules/\nmutants.out*/\nscripts/\ntarget/\n');
  write('bin/cargo', FAKE_CARGO, true);
  write('bin/npx', FAKE_STRYKER, true);
  write('repo/node_modules/.bin/stryker', FAKE_STRYKER, true);
  git('init', '-b', 'main');
  git('add', '.');
  git('commit', '-m', 'base');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  git('checkout', '-b', 'change');
  write(`repo/${RUST}`, 'pub fn f() { g(); }\n');
  write(`repo/${TYPESCRIPT}`, 'export const a = 2;\n');
  git('commit', '-am', 'change');
  git('checkout', 'main');
  write(`repo/${RUST}`, 'pub fn f() { only_on_main(); }\n');
  git('commit', '-am', 'later on main');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  git('checkout', 'change');
  mkdirSync(path.join(repo, 'scripts'));
  copyFileSync(SCRIPT, path.join(repo, 'scripts/mutate.mjs'));
});

afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

function mutate(args: string[], plan: Partial<Plan> = {}): { code: number | null; output: string } {
  const full: Plan = { mutants: ['CaughtMutant'], baseline: 'Success', noResult: false, strykerExit: 0, ...plan };
  write('plan.json', JSON.stringify(full));
  rmSync(path.join(base, 'cargo.log'), { force: true });
  rmSync(path.join(base, 'stryker.log'), { force: true });
  rmSync(path.join(repo, 'mutants.out'), { recursive: true, force: true });
  const result = spawnSync(process.execPath, ['scripts/mutate.mjs', ...args], {
    cwd: repo,
    encoding: 'utf8',
    timeout: 30_000,
    env: {
      ...process.env,
      PATH: `${path.join(base, 'bin')}${path.delimiter}${process.env.PATH}`,
      CARGO: path.join(base, 'bin/cargo'),
      FAKE_DIR: base,
      FAKE_REPO: repo,
    },
  });
  return { code: result.status, output: `${result.stdout}${result.stderr}` };
}

function calls(tool: 'cargo' | 'stryker'): string[][] {
  let log: string;
  try {
    log = readFileSync(path.join(base, `${tool}.log`), 'utf8');
  } catch {
    return [];
  }
  return log
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as string[]);
}

const runs = (): string[][] => calls('cargo').filter((args) => args[0] === 'mutants' && !args.includes('--list'));

// 3 caught and 1 timeout against 1 missed is 80%; counting the unviable ones would give 40%.
const EIGHTY: Plan['mutants'] = [
  'CaughtMutant', 'CaughtMutant', 'CaughtMutant', 'Timeout', 'MissedMutant',
  'Unviable', 'Unviable', 'Unviable', 'Unviable', 'Unviable',
];

describe('scripts/mutate.mjs', () => {
  it('computes the Rust score without unviable mutants', () => {
    const result = mutate(['--min', '80', RUST], { mutants: EIGHTY });

    expect(result.code, result.output).toBe(0);
    // The survivor is named, so that critical paths can be checked.
    expect(result.output).toMatch(/crates\/core\/src\/paths\.rs:14\b/);
  });

  it('fails below the minimum', () => {
    const rust = mutate(['--min', '81', RUST], { mutants: EIGHTY });
    expect(rust.code, rust.output).not.toBe(0);
    expect(runs()).toHaveLength(1);

    const typescript = mutate(['--min', '80', TYPESCRIPT], { strykerExit: 1 });
    expect(typescript.code, typescript.output).not.toBe(0);
    expect(calls('stryker')).toHaveLength(1);
  });

  it('passes when the diff has no mutants', () => {
    const result = mutate(['--min', '80', RUST], { mutants: [] });

    expect(result.code, result.output).toBe(0);
    expect(calls('cargo').some((args) => args[0] === 'mutants')).toBe(true);
  });

  it('fails when the result file is missing or the baseline failed', () => {
    const missing = mutate(['--min', '80', RUST], { noResult: true });
    expect(missing.code, missing.output).not.toBe(0);
    expect(runs()).toHaveLength(1);

    const broken = mutate(['--min', '80', RUST], { baseline: 'Failure' });
    expect(broken.code, broken.output).not.toBe(0);
    expect(runs()).toHaveLength(1);
  });

  it('mutates what changed since the merge base with origin/main', () => {
    const result = mutate(['--min', '80', RUST]);

    expect(result.code, result.output).toBe(0);
    const diff = readFileSync(path.join(base, 'in.diff'), 'utf8').split('\n');
    expect(diff).toContain('-pub fn f() {}');
    expect(diff).toContain('+pub fn f() { g(); }');
    expect(diff.join('\n')).not.toContain('only_on_main');
  });

  it('splits files by language', () => {
    const result = mutate(['--min', '80', RUST, TYPESCRIPT]);

    expect(result.code, result.output).toBe(0);
    const rust = runs().flat().join(' ');
    expect(rust).toContain('paths.rs');
    expect(rust).not.toContain('tree.ts');
    expect(rust).toContain('--in-diff');
    const typescript = calls('stryker').flat().join(' ');
    expect(typescript).toContain(TYPESCRIPT);
    expect(typescript).not.toContain('paths.rs');
  });

  it('runs only the tool of the given language', () => {
    expect(mutate(['--min', '80', TYPESCRIPT]).code).toBe(0);
    expect(runs()).toEqual([]);

    expect(mutate(['--min', '80', RUST]).code).toBe(0);
    expect(calls('stryker')).toEqual([]);
  });

  it('mutates the whole file when asked to', () => {
    const result = mutate(['--min', '80', '--whole-file', RUST]);

    expect(result.code, result.output).toBe(0);
    expect(runs()).toHaveLength(1);
    expect(runs()[0]!.join(' ')).not.toContain('--in-diff');
    expect(runs()[0]!.join(' ')).toContain('paths.rs');
  });

  it('refuses a minimum above the Stryker threshold', () => {
    const result = mutate(['--min', '90', TYPESCRIPT]);

    expect(result.code, result.output).not.toBe(0);
    expect(result.output).toContain('80');
    expect(calls('stryker')).toEqual([]);
  });
});
