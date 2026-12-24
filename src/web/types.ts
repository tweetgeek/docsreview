export interface Project {
  id: number;
  name: string;
  root: string;
  showIgnored: boolean;
}

export interface ProjectState {
  projects: Project[];
  lastOpenedId: number | null;
  warning: string | null;
}

export interface FileEntry {
  path: string;
  ignored: boolean;
}

export interface OpenFile {
  path: string;
  content: string;
  tooLarge: boolean;
}

export type ErrorKind = 'invalid' | 'forbidden' | 'not-found' | 'internal';
