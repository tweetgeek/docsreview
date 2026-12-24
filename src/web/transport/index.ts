import type { ErrorKind, FileEntry, OpenFile, ProjectState } from '../types.js';

export interface Transport {
  listProjects(): Promise<ProjectState>;
  /** Resolves to null when the reviewer cancels the choice of a directory. */
  addProject(): Promise<ProjectState | null>;
  openProject(id: number): Promise<ProjectState>;
  setShowIgnored(id: number, value: boolean): Promise<ProjectState>;
  listFiles(id: number): Promise<FileEntry[]>;
  readFile(id: number, path: string): Promise<OpenFile>;
  /** Resolves when watching has started; it ends the previous watch. */
  watchProject(id: number, onChange: () => void): Promise<void>;
}

export class ApiError extends Error {
  constructor(
    public readonly kind: ErrorKind,
    message: string,
  ) {
    super(message);
  }
}
