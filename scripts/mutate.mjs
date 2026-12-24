// Mutation testing of the given files: cargo-mutants for Rust, StrykerJS for TypeScript.
// Each language has to reach the minimum score on its own.
//
//   node scripts/mutate.mjs --min <n> [--whole-file] <files>
//
// Run it from the repository root. Rust mutants are limited to the lines changed
// since the merge base with origin/main, unless --whole-file is given. Stryker
// always mutates the whole of each file.

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

const BASE = 'origin/main';
const CARGO = process.env.CARGO || 'cargo';
// Opens the window of the operating system, which no test can answer.
const UNTESTABLE = '\\bpick_directory\\b';

function fail(message) {
  console.error(`mutate: ${message}`);
  process.exit(1);
}

/** The output of a command that has to succeed. */
function read(command, args) {
  return execFileSync(command, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
}

/** The changes of the files since the branch started, including what is not committed. */
function diffOf(files) {
  const git = ['-c', 'core.quotePath=off', 'diff', '--no-color', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/'];
  const base = read('git', ['merge-base', BASE, 'HEAD']).trim();
  let diff = read('git', [...git, base, '--', ...files]);
  const untracked = read('git', ['ls-files', '--others', '--exclude-standard', '-z', '--', ...files]);
  for (const file of untracked.split('\0').filter(Boolean)) {
    // Exit code 1 means that the two differ.
    const result = spawnSync('git', [...git, '--no-index', '--', os.devNull, file], { encoding: 'utf8' });
    if (result.status !== 1) fail(`cannot compare the new file ${file}`);
    diff += result.stdout;
  }
  return diff;
}

/** The options that limit cargo-mutants to the files and to the packages they belong to. */
function selection(files) {
  const metadata = JSON.parse(read(CARGO, ['metadata', '--no-deps', '--format-version', '1']));
  const packages = new Set();
  const options = [];
  for (const file of files) {
    const absolute = path.resolve(file);
    const owner = metadata.packages.find((p) => absolute.startsWith(path.dirname(p.manifest_path) + path.sep));
    if (owner === undefined) fail(`${file} belongs to no package of the workspace`);
    packages.add(owner.name);
    options.push('--file', path.relative(metadata.workspace_root, absolute));
  }
  for (const name of packages) options.push('--package', name);
  return [...options, '--exclude-re', UNTESTABLE];
}

/** Whether the Rust files reach the minimum score. */
function mutateRust(files, min, wholeFile) {
  const work = mkdtempSync(path.join(os.tmpdir(), 'docsreview-mutants-'));
  const options = selection(files);
  if (!wholeFile) {
    const diff = path.join(work, 'changes.diff');
    writeFileSync(diff, diffOf(files));
    options.push('--in-diff', diff);
  }

  // Asked first, because a run without mutants writes no result.
  const listed = read(CARGO, ['mutants', '--list', '--json', ...options]).trim();
  if (listed === '' || JSON.parse(listed).length === 0) {
    console.log('mutate: no Rust mutants');
    rmSync(work, { recursive: true, force: true });
    return true;
  }

  const run = spawnSync(CARGO, ['mutants', ...options, '--output', work], { stdio: 'inherit' });
  // 2 and 3 report missed and timed out mutants, which the score covers.
  if (![0, 2, 3].includes(run.status)) fail(`cargo mutants failed (exit ${run.status}), see ${work}`);
  const result = path.join(work, 'mutants.out', 'outcomes.json');
  if (!existsSync(result)) fail(`cargo mutants wrote no result: ${result}`);
  const { outcomes } = JSON.parse(readFileSync(result, 'utf8'));
  if (!outcomes.some((o) => o.scenario === 'Baseline' && o.summary === 'Success')) {
    fail(`the tests fail without any mutant, see ${work}`);
  }

  const count = (summary) => outcomes.filter((o) => o.summary === summary).length;
  const detected = count('CaughtMutant') + count('Timeout');
  const total = detected + count('MissedMutant');
  for (const outcome of outcomes.filter((o) => o.summary === 'MissedMutant')) {
    console.log(`survivor: ${outcome.scenario.Mutant.name}`);
  }
  const score = total === 0 ? 100 : (100 * detected) / total;
  console.log(`mutate: Rust score ${score.toFixed(2)}% (${detected} of ${total}), minimum ${min}%`);
  rmSync(work, { recursive: true, force: true });
  return score >= min;
}

/** Whether the TypeScript files reach the threshold of Stryker. */
function mutateTypeScript(files) {
  return spawnSync('npx', ['stryker', 'run', '--mutate', files.join(',')], { stdio: 'inherit' }).status === 0;
}

const { values, positionals } = parseArgs({
  options: { min: { type: 'string' }, 'whole-file': { type: 'boolean', default: false } },
  allowPositionals: true,
});
const min = Number(values.min);
if (!values.min || !(min >= 0 && min <= 100)) fail('--min <0..100> is required');

const rust = positionals.filter((file) => file.endsWith('.rs'));
const typescript = positionals.filter((file) => file.endsWith('.ts'));
const other = positionals.filter((file) => !rust.includes(file) && !typescript.includes(file));
if (other.length > 0) fail(`neither Rust nor TypeScript: ${other.join(', ')}`);
const absent = positionals.filter((file) => !existsSync(file));
if (absent.length > 0) fail(`no such file: ${absent.join(', ')}`);

if (typescript.length > 0) {
  const threshold = JSON.parse(readFileSync('stryker.config.json', 'utf8')).thresholds?.break;
  if (typeof threshold !== 'number' || min > threshold) {
    fail(`--min ${min} is above the break threshold of stryker.config.json (${threshold})`);
  }
}

const passed = [
  rust.length === 0 || mutateRust(rust, min, values['whole-file']),
  typescript.length === 0 || mutateTypeScript(typescript),
];
process.exit(passed.every(Boolean) ? 0 : 1);
