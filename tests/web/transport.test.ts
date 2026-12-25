import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHttpTransport, tokenFromAddress } from '../../src/web/transport/http.js';
import { ApiError, type Transport } from '../../src/web/transport/index.js';
import { createTauriTransport } from '../../src/web/transport/tauri.js';

const { invoke, FakeChannel } = vi.hoisted(() => {
  let created = 0;
  /** As the channel of Tauri: a command gets its name, the messages come to `onmessage`. */
  class FakeChannel {
    readonly id = ++created;
    onmessage: (message: unknown) => void;
    constructor(onmessage?: (message: unknown) => void) {
      this.onmessage = onmessage ?? (() => {});
    }
    toJSON(): string {
      return `__CHANNEL__:${this.id}`;
    }
  }
  return { invoke: vi.fn(), FakeChannel };
});
vi.mock('@tauri-apps/api/core', () => ({ invoke, Channel: FakeChannel }));

/** The channel given to a call of `watch_project`. */
function channelOf(call: number): InstanceType<typeof FakeChannel> {
  return (invoke.mock.calls[call]![1] as { onChange: InstanceType<typeof FakeChannel> }).onChange;
}

async function settle(): Promise<void> {
  for (let turn = 0; turn < 3; turn++) await new Promise((done) => setImmediate(done));
}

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
      ['addProject', 'listFiles', 'listProjects', 'openProject', 'readFile', 'setShowIgnored', 'watchProject'],
    );

    for (const entry of contract) {
      invoke.mockReset();
      invoke.mockResolvedValue(entry.response);

      // The channel of a watch stands for the callback of the caller.
      const onChange = vi.fn();
      const watching = entry.method === 'watchProject';
      const values = watching ? [entry.args.id, onChange] : Object.values(entry.args);

      const result = await call(transport, entry.method, values);

      expect(invoke, entry.command).toHaveBeenCalledTimes(1);
      expect(invoke.mock.calls[0]![0]).toBe(entry.command);
      const sent = JSON.parse(JSON.stringify(invoke.mock.calls[0]![1] ?? {})) as Record<string, unknown>;
      if (watching) {
        expect(sent).toEqual({ ...entry.args, onChange: expect.stringMatching(/^__CHANNEL__:\d+$/) });
        expect(result).toBeUndefined();
        expect(onChange).not.toHaveBeenCalled();
        channelOf(0).onmessage(null);
        expect(onChange).toHaveBeenCalledTimes(1);
      } else {
        expect(sent, entry.command).toEqual(entry.args);
        expect(result, entry.command).toEqual(entry.response);
      }
    }
  });

  it('tauri transport starts watches one after another', async () => {
    const transport = createTauriTransport();
    let finishFirst!: (value: null) => void;
    invoke.mockImplementationOnce(() => new Promise((done) => (finishFirst = done))).mockResolvedValue(null);
    const first = vi.fn();
    const second = vi.fn();

    const watchingFirst = transport.watchProject(1, first);
    const watchingSecond = transport.watchProject(2, second);
    await settle();
    expect(invoke, 'the second waits for the first').toHaveBeenCalledTimes(1);

    finishFirst(null);
    await watchingFirst;
    await watchingSecond;

    expect(invoke.mock.calls.map(([command, args]) => [command, (args as { id: number }).id])).toEqual([
      ['watch_project', 1],
      ['watch_project', 2],
    ]);
    channelOf(0).onmessage(null);
    channelOf(1).onmessage(null);
    expect(first, 'the replaced watch is silent').not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('a failed watch does not block the next one', async () => {
    const transport = createTauriTransport();
    invoke.mockRejectedValueOnce({ kind: 'internal', message: 'cannot watch' }).mockResolvedValue(null);

    const first = transport.watchProject(1, () => {});
    const second = transport.watchProject(2, () => {});

    await expect(first).rejects.toBeInstanceOf(ApiError);
    await expect(second).resolves.toBeUndefined();
    expect(invoke).toHaveBeenCalledTimes(2);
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
      expect(new Headers(init?.headers).get('content-type'), method).toBe(body === undefined ? null : 'application/json');
      expect(init?.body === undefined ? undefined : JSON.parse(String(init.body)), method).toEqual(body);
    }
  });
});

/** A response of the changes route: open until the request is aborted, as with `fetch`. */
function openStream() {
  const streams: Array<{ send(text: string): void; signal: AbortSignal | undefined }> = [];
  fetchMock.mockImplementation(async (_url, init) => {
    const signal = init?.signal ?? undefined;
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start: (created) => void (controller = created) });
    signal?.addEventListener('abort', () => controller.error(new DOMException('aborted', 'AbortError')));
    streams.push({
      send: (text) => {
        // Nothing can be sent on a stream that the client has given up.
        if (signal?.aborted !== true) controller.enqueue(new TextEncoder().encode(text));
      },
      signal,
    });
    return new Response(body, { status: 200 });
  });
  return streams;
}

describe('watching over http', () => {
  it('http transport reads changes from a stream with the token in the header only', async () => {
    const streams = openStream();
    const onChange = vi.fn();

    await createHttpTransport('secret-token').watchProject(7, onChange);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [address, init] = fetchMock.mock.calls[0]!;
    const url = new URL(String(address), 'http://server.test');
    expect(url.host).toBe('server.test');
    expect(url.pathname).toBe('/api/projects/7/changes');
    expect(url.search).toBe('');
    expect(init?.method ?? 'GET').toBe('GET');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer secret-token');
    expect(onChange).not.toHaveBeenCalled();

    for (const count of [1, 2]) {
      streams[0]!.send('\n');
      await settle();
      expect(onChange).toHaveBeenCalledTimes(count);
    }
  });

  it('a new watch ends the previous stream and silences its callback', async () => {
    const streams = openStream();
    const transport = createHttpTransport('t');
    const first = vi.fn();
    const second = vi.fn();
    await transport.watchProject(1, first);

    await transport.watchProject(2, second);
    streams[0]!.send('\n');
    streams[1]!.send('\n');
    await settle();

    expect(streams[0]!.signal?.aborted).toBe(true);
    expect(streams[1]!.signal?.aborted).toBe(false);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('a new watch also ends one whose stream has not opened yet', async () => {
    const pending: Array<{ open(): void; send(text: string): void; signal: AbortSignal | undefined }> = [];
    fetchMock.mockImplementation((_url, init) => {
      const signal = init?.signal ?? undefined;
      let controller!: ReadableStreamDefaultController<Uint8Array>;
      const body = new ReadableStream<Uint8Array>({ start: (created) => void (controller = created) });
      return new Promise<Response>((resolve, reject) => {
        signal?.addEventListener('abort', () => {
          const aborted = new DOMException('aborted', 'AbortError');
          // Before the response this rejects the request, afterwards it breaks the body.
          reject(aborted);
          controller.error(aborted);
        });
        pending.push({
          open: () => resolve(new Response(body, { status: 200 })),
          send: (text) => {
            if (signal?.aborted !== true) controller.enqueue(new TextEncoder().encode(text));
          },
          signal,
        });
      });
    });
    const transport = createHttpTransport('t');
    const first = vi.fn();
    const second = vi.fn();

    // The first may resolve or reject: nobody waits for it any more.
    const watchingFirst = transport.watchProject(1, first).catch(() => {});
    const watchingSecond = transport.watchProject(2, second);
    await settle();
    for (const request of pending) request.open();
    await watchingFirst;
    await watchingSecond;
    for (const request of pending) request.send('\n');
    await settle();

    expect(pending).toHaveLength(2);
    expect(pending[0]!.signal?.aborted).toBe(true);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('a refused watch is an ApiError', async () => {
    const transport = createHttpTransport('t');
    const onChange = vi.fn();
    for (const [status, kind] of [
      [400, 'invalid'],
      [401, 'forbidden'],
      [404, 'not-found'],
      [500, 'internal'],
    ] as const) {
      answer(status, { error: `refused: ${kind}` });

      const error = await transport.watchProject(7, onChange).then(
        () => null,
        (reason: unknown) => reason,
      );

      expect(error, `${status}`).toBeInstanceOf(ApiError);
      expect(error).toMatchObject({ kind, message: `refused: ${kind}` });
    }

    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    await expect(transport.watchProject(7, onChange)).rejects.toMatchObject({
      kind: 'internal',
      message: 'Cannot reach the server.',
    });
    await settle();
    expect(onChange).not.toHaveBeenCalled();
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

describe('failures without an error of the backend', () => {
  const failure = (call: Promise<unknown>): Promise<unknown> =>
    call.then(
      () => null,
      (reason: unknown) => reason,
    );

  it('reports what Tauri itself refused as an internal error with its text', async () => {
    for (const rejection of [
      'command not allowed',
      null,
      { kind: 'forbidden' },
      { message: 'half an error' },
    ]) {
      invoke.mockRejectedValueOnce(rejection);

      const error = await failure(createTauriTransport().listProjects());

      expect(error).toBeInstanceOf(ApiError);
      expect(error).toMatchObject({ kind: 'internal', message: String(rejection) });
    }
  });

  it('says that the server cannot be reached when there is no answer or no JSON', async () => {
    for (const broken of [
      async () => {
        throw new TypeError('fetch failed');
      },
      async () => new Response('<html>', { status: 200 }),
    ]) {
      fetchMock.mockImplementation(broken);

      const error = await failure(createHttpTransport('t').listProjects());

      expect(error).toBeInstanceOf(ApiError);
      expect(error).toMatchObject({ kind: 'internal', message: 'Cannot reach the server.' });
    }
  });

  it('takes a refused token as forbidden and names the status when there is no message', async () => {
    answer(401, { error: 'Unauthorized' });
    expect(await failure(createHttpTransport('t').listProjects())).toMatchObject({
      kind: 'forbidden',
      message: 'Unauthorized',
    });

    answer(503, {});
    expect(await failure(createHttpTransport('t').listProjects())).toMatchObject({
      kind: 'internal',
      message: 'HTTP 503',
    });
  });
});

describe('the token of the test mode', () => {
  const saved = new Map<string, string>();
  const storage = {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => void saved.set(key, value),
  };

  function at(search: string, sessionStorage: typeof storage = storage): string {
    vi.stubGlobal('location', { search });
    vi.stubGlobal('sessionStorage', sessionStorage);
    return tokenFromAddress();
  }

  beforeEach(() => saved.clear());

  it('comes from the address and is kept for a reload without it', () => {
    expect(at('')).toBe('');
    expect(at('?token=abc')).toBe('abc');
    expect(at('')).toBe('abc');
    expect(at('?token=next')).toBe('next');
    expect(at('')).toBe('next');
  });

  it('is taken from the address alone where storage is not available', () => {
    const refuse = (): never => {
      throw new Error('no storage');
    };
    const broken = { getItem: refuse, setItem: refuse };

    expect(at('?token=abc', broken)).toBe('abc');
    expect(at('', broken)).toBe('');
  });
});
