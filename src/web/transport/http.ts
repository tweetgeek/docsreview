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

export function createHttpTransport(token: string): Transport {
  async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
    let response: Response;
    let data: unknown;
    try {
      response = await fetch(url, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      data = await response.json();
    } catch {
      throw new ApiError('internal', t.serverUnreachable);
    }
    if (!response.ok) {
      const { error } = data as { error?: string };
      throw new ApiError(KINDS[response.status] ?? 'internal', error ?? `HTTP ${response.status}`);
    }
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
    watchProject: () => {
      throw new Error('not implemented');
    },
  };
}
