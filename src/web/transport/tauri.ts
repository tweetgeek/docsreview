import { Channel, invoke } from '@tauri-apps/api/core';
import type { ErrorKind, FileEntry, OpenFile, ProjectState } from '../types.js';
import { ApiError, type Transport } from './index.js';

/** Commands fail with `{kind, message}`; Tauri itself fails with a text. */
function toApiError(error: unknown): ApiError {
  if (typeof error === 'object' && error !== null && 'kind' in error && 'message' in error) {
    return new ApiError(error.kind as ErrorKind, String(error.message));
  }
  return new ApiError('internal', String(error));
}

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    throw toApiError(error);
  }
}

export function createTauriTransport(): Transport {
  // Commands run at the same time could finish in the wrong order and keep the watch
  // of the previous project, so each watch waits for the one before it.
  let settled: Promise<unknown> = Promise.resolve();
  let current: Channel<null> | null = null;

  return {
    listProjects: () => call<ProjectState>('list_projects'),
    addProject: () => call<ProjectState | null>('add_project'),
    openProject: (id) => call<ProjectState>('open_project', { id }),
    setShowIgnored: (id, value) => call<ProjectState>('set_show_ignored', { id, value }),
    listFiles: (id) => call<FileEntry[]>('list_files', { id }),
    readFile: (id, path) => call<OpenFile>('read_file', { id, path }),
    watchProject: (id, onChange) => {
      const channel = new Channel<null>();
      current = channel;
      channel.onmessage = () => {
        if (channel === current) onChange();
      };
      const started = settled.then(async () => {
        await call('watch_project', { id, onChange: channel });
      });
      settled = started.catch(() => {});
      return started;
    },
  };
}
