import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHttpTransport } from '../../src/web/transport/http.js';
import { ApiError, type Transport } from '../../src/web/transport/index.js';
import { createTauriTransport } from '../../src/web/transport/tauri.js';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

interface Command {
  method: keyof Transport;
  command: string;
  args: Record<string, unknown>;
  response: unknown;
}

const contract = (
  JSON.parse(readFileSync(new URL('../fixtures/ipc-contract.json', import.meta.url), 'utf8')) as {
    commands: Command[];
  }
).commands;

function call(transport: Transport, method: keyof Transport, args: unknown[] = []): Promise<unknown> {
  return (transport[method] as (...values: unknown[]) => Promise<unknown>).apply(transport, args);
}

const fetchMock = vi.fn<(url: string | URL, init?: RequestInit) => Promise<Response>>();
const prompt = vi.fn<(message?: string) => string | null>();

function answer(status: number, body: unknown): void {
  fetchMock.mockImplementation(async () => new Response(JSON.stringify(body), { status }));
}

beforeEach(() => {
  invoke.mockReset();
  fetchMock.mockReset();
  prompt.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('prompt', prompt);
  vi.stubGlobal('window', { prompt });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('tauri transport', () => {
  it('tauri transport sends exactly the contract calls', async () => {
    const transport = createTauriTransport();
    expect(contract.map((entry) => entry.method).sort()).toEqual(
      ['addProject', 'listFiles', 'listProjects', 'openProject', 'readFile', 'setShowIgnored'],
    );

    for (const entry of contract) {
      invoke.mockReset();
      invoke.mockResolvedValue(entry.response);

      const result = await call(transport, entry.method, Object.values(entry.args));

      expect(invoke, entry.command).toHaveBeenCalledTimes(1);
      expect(invoke.mock.calls[0]![0]).toBe(entry.command);
      expect(invoke.mock.calls[0]![1] ?? {}, entry.command).toEqual(entry.args);
      expect(result, entry.command).toEqual(entry.response);
    }
  });
});

describe('http transport', () => {
  it('http transport sends token, method and address of every operation', async () => {
    const transport = createHttpTransport('secret-token');
    prompt.mockReturnValue('/work/app');
    const path = 'docs/Rollout plan café #2 & more.md';
    const operations: Array<[keyof Transport, unknown[], string, string, Record<string, string>, unknown]> = [
      ['listProjects', [], 'GET', '/api/projects', {}, undefined],
      ['addProject', [], 'POST', '/api/projects', {}, { path: '/work/app' }],
      ['openProject', [7], 'POST', '/api/projects/7/open', {}, undefined],
      ['setShowIgnored', [7, true], 'PATCH', '/api/projects/7', {}, { showIgnored: true }],
      ['listFiles', [7], 'GET', '/api/projects/7/files', {}, undefined],
      ['readFile', [7, path], 'GET', '/api/projects/7/file', { path }, undefined],
    ];

    for (const [method, args, verb, pathname, query, body] of operations) {
      fetchMock.mockReset();
      const sample = contract.find((entry) => entry.method === method)!.response;
      answer(200, sample);

      const result = await call(transport, method, args);

      expect(result, method).toEqual(sample);
      expect(fetchMock, method).toHaveBeenCalledTimes(1);
      const [address, init] = fetchMock.mock.calls[0]!;
      const url = new URL(String(address), 'http://server.test');
      expect(url.host, `${method} stays on its own server`).toBe('server.test');
      expect(init?.method ?? 'GET', method).toBe(verb);
      expect(url.pathname, method).toBe(pathname);
      expect(Object.fromEntries(url.searchParams), method).toEqual(query);
      expect(new Headers(init?.headers).get('authorization'), method).toBe('Bearer secret-token');
      expect(init?.body === undefined ? undefined : JSON.parse(String(init.body)), method).toEqual(body);
    }
  });
});

describe('errors and cancelling', () => {
  it('maps error kinds to ApiError', async () => {
    const statuses = [
      [400, 'invalid'],
      [403, 'forbidden'],
      [404, 'not-found'],
      [500, 'internal'],
    ] as const;

    for (const [status, kind] of statuses) {
      invoke.mockRejectedValueOnce({ kind, message: `refused: ${kind}` });
      answer(status, { error: `refused: ${kind}` });

      for (const transport of [createTauriTransport(), createHttpTransport('t')]) {
        const error = await transport.readFile(7, 'a.md').then(
          () => null,
          (reason: unknown) => reason,
        );
        expect(error, `${status}`).toBeInstanceOf(ApiError);
        expect(error).toMatchObject({ kind, message: `refused: ${kind}` });
      }
    }
  });

  it('a cancelled choice returns null in the tauri transport', async () => {
    invoke.mockResolvedValue(null);

    await expect(createTauriTransport().addProject()).resolves.toBeNull();
  });

  it('a cancelled choice returns null in the http transport', async () => {
    prompt.mockReturnValue(null);

    await expect(createHttpTransport('t').addProject()).resolves.toBeNull();
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
