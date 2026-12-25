import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build } from 'vite';
import { afterEach, describe, expect, it, vi } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '../..');
const TAURI = path.join(ROOT, 'src-tauri');

function json(file: string): Record<string, any> {
  return JSON.parse(readFileSync(path.join(TAURI, file), 'utf8')) as Record<string, any>;
}

function filesBelow(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? filesBelow(full) : [full];
  });
}

describe('the built application', () => {
  let out: string | null = null;

  afterEach(() => {
    vi.unstubAllEnvs();
    if (out !== null) rmSync(out, { recursive: true, force: true });
  });

  it('application bundle contains no HTTP, token or path prompt code', { timeout: 120_000 }, async () => {
    out = mkdtempSync(path.join(os.tmpdir(), 'docsreview-bundle-'));
    vi.stubEnv('NODE_ENV', 'production');

    await build({
      configFile: path.join(ROOT, 'vite.config.ts'),
      root: path.join(ROOT, 'src/web'),
      mode: 'production',
      logLevel: 'silent',
      build: { outDir: out, emptyOutDir: true },
    });

    const bundle = filesBelow(out)
      .filter((file) => /\.(html|js|css)$/.test(file))
      .map((file) => readFileSync(file, 'utf8'))
      .join('\n');
    expect(bundle.includes('list_projects'), 'the bundle talks to the backend through commands').toBe(true);
    for (const trace of ['/api/', 'Bearer', 'authorization', 'docsreview-token', 'prompt(']) {
      expect(bundle.includes(trace), trace).toBe(false);
    }
  });

  it('application depends on neither the test server nor axum', { timeout: 120_000 }, () => {
    const tree = execFileSync(
      'cargo',
      ['tree', '--locked', '--offline', '-p', 'docsreview', '-e', 'normal,build', '--prefix', 'none'],
      { cwd: ROOT, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
    );
    const crates = new Set(tree.split('\n').map((line) => line.split(' ')[0]));

    expect(crates).toContain('docsreview-core');
    expect(crates).not.toContain('docsreview-test-server');
    expect(crates).not.toContain('axum');
  });

  it('capability grants only DocsReview commands and http, https and mailto links', () => {
    const files = readdirSync(path.join(TAURI, 'capabilities'));
    expect(files).toHaveLength(1);
    const capability = json(`capabilities/${files[0]}`);

    expect(capability.windows).toEqual(['main']);
    expect(capability.webviews).toBeUndefined();
    expect(capability.remote).toBeUndefined();
    const permissions = capability.permissions as Array<string | { identifier: string; allow?: unknown }>;
    expect(permissions.filter((item) => typeof item === 'string').sort()).toEqual([
      'allow-add-project',
      'allow-list-files',
      'allow-list-projects',
      'allow-open-project',
      'allow-read-file',
      'allow-set-show-ignored',
      'allow-watch-project',
    ]);
    expect(permissions.filter((item) => typeof item !== 'string')).toEqual([
      {
        identifier: 'opener:allow-open-url',
        allow: [{ url: 'http://*' }, { url: 'https://*' }, { url: 'mailto:*' }],
      },
    ]);
    const app = json('tauri.conf.json').app;
    expect(app.security?.capabilities).toBeUndefined();
    expect(app.withGlobalTauri ?? false).toBe(false);
  });

  it('policy allows no inline code and no remote sources', () => {
    const csp = json('tauri.conf.json').app.security?.csp as unknown;
    expect(typeof csp, 'the application has a content security policy').toBe('string');

    const directives = Object.fromEntries(
      (csp as string)
        .split(';')
        .map((directive) => directive.trim().split(/\s+/))
        .filter(([name]) => name !== '')
        .map(([name, ...sources]) => [name, sources]),
    );
    expect(directives).toEqual({
      'default-src': ["'none'"],
      'script-src': ["'self'"],
      'style-src': ["'self'"],
      'img-src': ["'self'"],
      'font-src': ["'self'"],
      'connect-src': ['ipc:', 'http://ipc.localhost'],
      'base-uri': ["'none'"],
      'form-action': ["'none'"],
    });
  });

  it('identifier is pl.tweetgeek.docsreview', () => {
    expect(json('tauri.conf.json').identifier).toBe('pl.tweetgeek.docsreview');
  });
});
