import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

const state = { projects: [], lastOpenedId: null, warning: null };
const fetchMock = vi.fn<(url: string | URL, init?: RequestInit) => Promise<Response>>();

beforeEach(() => {
  vi.resetModules();
  invoke.mockReset().mockResolvedValue(state);
  fetchMock.mockReset().mockImplementation(async () => new Response(JSON.stringify(state)));
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('location', { search: '?token=from-address' });
  vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => {} });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('the transport of a build', () => {
  it('is the Tauri one in the application', async () => {
    const { api } = await import('../../src/web/api.js');

    await expect(api.listProjects()).resolves.toEqual(state);

    expect(invoke).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('is the HTTP one, with the token of the address, in the test mode', async () => {
    vi.stubEnv('MODE', 'http');
    const { api } = await import('../../src/web/api.js');

    await expect(api.listProjects()).resolves.toEqual(state);

    expect(invoke).not.toHaveBeenCalled();
    expect(new Headers(fetchMock.mock.calls[0]![1]?.headers).get('authorization')).toBe('Bearer from-address');
  });
});
