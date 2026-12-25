/** The transport of the test mode. It is not part of the application. */
import { t } from '../strings.js';
import type { ErrorKind, FileEntry, OpenFile, ProjectState } from '../types.js';
import { ApiError, type Transport } from './index.js';

const TOKEN_KEY = 'docsreview-token';

/** The token of the address, kept for the tab so that a reload still has it. */
export function tokenFromAddress(): string {
  const fromUrl = new URLSearchParams(location.search).get('token');
  try {
    if (fromUrl !== null) sessionStorage.setItem(TOKEN_KEY, fromUrl);
    return fromUrl ?? sessionStorage.getItem(TOKEN_KEY) ?? '';
  } catch {
    return fromUrl ?? '';
  }
}

const KINDS: Record<number, ErrorKind> = { 400: 'invalid', 401: 'forbidden', 403: 'forbidden', 404: 'not-found' };

function refused(status: number, body: unknown): ApiError {
  const { error } = body as { error?: string };
  return new ApiError(KINDS[status] ?? 'internal', error ?? `HTTP ${status}`);
}

/** Calls `onChange` for each message of the stream, until its watch is replaced. */
async function follow(body: ReadableStream<Uint8Array>, signal: AbortSignal, onChange: () => void): Promise<void> {
  const reader = body.getReader();
  // A broken stream is a replaced watch, or a server that is gone: a reload watches again.
  const next = () => reader.read().catch(() => ({ done: true }));
  while (!(await next()).done && !signal.aborted) onChange();
}

export function createHttpTransport(token: string): Transport {
  const authorization = `Bearer ${token}`;
  let watching: AbortController | null = null;

  async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
    let response: Response;
    let data: unknown;
    try {
      response = await fetch(url, {
        method,
        headers: {
          authorization,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      data = await response.json();
    } catch {
      throw new ApiError('internal', t.serverUnreachable);
    }
    if (!response.ok) throw refused(response.status, data);
    return data as T;
  }

  const project = (id: number): string => `/api/projects/${id}`;

  return {
    listProjects: () => request<ProjectState>('GET', '/api/projects'),
    addProject: async () => {
      // Stands in for the directory picker of the application.
      const path = window.prompt(t.projectPathPrompt);
      return path === null ? null : request<ProjectState>('POST', '/api/projects', { path });
    },
    openProject: (id) => request<ProjectState>('POST', `${project(id)}/open`),
    setShowIgnored: (id, value) => request<ProjectState>('PATCH', project(id), { showIgnored: value }),
    listFiles: (id) => request<FileEntry[]>('GET', `${project(id)}/files`),
    readFile: (id, path) => request<OpenFile>('GET', `${project(id)}/file?path=${encodeURIComponent(path)}`),
    watchProject: async (id, onChange) => {
      watching?.abort();
      const { signal } = (watching = new AbortController());
      let response: Response;
      let refusal: unknown;
      try {
        response = await fetch(`${project(id)}/changes`, { headers: { authorization }, signal });
        if (!response.ok) refusal = await response.json();
      } catch {
        throw new ApiError('internal', t.serverUnreachable);
      }
      if (!response.ok) throw refused(response.status, refusal);
      void follow(response.body!, signal, onChange);
    },
  };
}
