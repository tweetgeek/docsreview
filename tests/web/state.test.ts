import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileEntry, OpenFile, Project, ProjectState } from '../../src/web/types.js';

/** What the UI reads and calls in `src/web/state.ts`. */
interface StateModule {
  store: {
    projects: Project[];
    activeId: number | null;
    files: FileEntry[];
    fileView: OpenFile | null;
    /** Shown instead of the panes. */
    fileError: string | null;
    /** Shown instead of the file tree. */
    treeError: string | null;
    /** The dismissible error banner. */
    error: string | null;
  };
  init(): Promise<void>;
  openProject(id: number): unknown;
  addProject(): unknown;
  openFile(path: string): unknown;
}

const fake = vi.hoisted(() => ({
  api: {
    listProjects: vi.fn(),
    addProject: vi.fn(),
    openProject: vi.fn(),
    setShowIgnored: vi.fn(),
    listFiles: vi.fn(),
    readFile: vi.fn(),
  },
}));

vi.mock('../../src/web/api.js', async () => {
  const { ApiError } = await import('../../src/web/transport/index.js');
  return { api: fake.api, ApiError, initToken: () => {}, openEvents: () => {} };
});

const projects: Project[] = [
  { id: 1, name: 'a', root: '/work/a', showIgnored: false },
  { id: 2, name: 'b', root: '/work/b', showIgnored: false },
];
let disk: Map<number, string[]>;
let lastOpenedId: number | null;
let known: Project[];

function projectState(): ProjectState {
  return { projects: known, lastOpenedId, warning: null };
}

function entries(id: number): FileEntry[] {
  return (disk.get(id) ?? []).map((path) => ({ path, ignored: false }));
}

function file(id: number, path: string): OpenFile {
  return { path, content: `${id}:${path}`, tooLarge: false };
}

function deferred<T>(): { promise: Promise<T>; resolve(value: T): void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

/** Lets every answer that is already available be processed. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 3; turn++) await new Promise((done) => setImmediate(done));
}

async function load(hash = ''): Promise<StateModule> {
  const location = { hash, search: '' };
  const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  vi.stubGlobal('location', location);
  vi.stubGlobal('window', { location, addEventListener: () => {}, setTimeout, clearTimeout });
  // Vue creates an element when it is imported and finds a document.
  vi.stubGlobal('document', { documentElement: { style: { setProperty: () => {} } }, createElement: () => ({}) });
  vi.stubGlobal('history', {
    replaceState: (_state: unknown, _title: string, url: string) => (location.hash = url.slice(url.indexOf('#'))),
  });
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('sessionStorage', storage);
  return (await import('../../src/web/state.js')) as unknown as StateModule;
}

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  known = [...projects];
  lastOpenedId = 1;
  disk = new Map([
    [1, ['a.md', 'other.md']],
    [2, ['b.md']],
  ]);
  fake.api.listProjects.mockImplementation(async () => projectState());
  fake.api.openProject.mockImplementation(async (id: number) => {
    lastOpenedId = id;
    return projectState();
  });
  fake.api.listFiles.mockImplementation(async (id: number) => entries(id));
  fake.api.readFile.mockImplementation(async (id: number, path: string) => file(id, path));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('projects in the UI', () => {
  it('opens the last opened project and its first file at start', async () => {
    const { store, init } = await load();

    await init();
    await settle();

    expect(store.projects).toEqual(projects);
    expect(store.activeId).toBe(1);
    expect(store.files).toEqual(entries(1));
    expect(store.fileView).toEqual(file(1, 'a.md'));
  });

  it('asks for no files when there is no project', async () => {
    known = [];
    lastOpenedId = null;
    const { store, init } = await load();

    await init();
    await settle();

    expect(store.projects).toEqual([]);
    expect(store.activeId).toBeNull();
    expect(fake.api.listFiles).not.toHaveBeenCalled();
  });

  it('drops files that arrive after switching the project', async () => {
    const slow = deferred<FileEntry[]>();
    fake.api.listFiles.mockImplementationOnce(() => slow.promise);
    const { store, init, openProject } = await load();
    const started = init();
    await settle();

    await openProject(2);
    await settle();
    slow.resolve(entries(1));
    await started;
    await settle();

    expect(store.activeId).toBe(2);
    expect(store.files).toEqual(entries(2));
    expect(store.fileView).toEqual(file(2, 'b.md'));
  });

  it('drops a file that arrives after opening another one', async () => {
    const { store, init, openFile } = await load();
    const slow = deferred<OpenFile>();
    fake.api.readFile.mockImplementationOnce(() => slow.promise);
    const started = init();
    await settle();

    await openFile('other.md');
    await settle();
    slow.resolve(file(1, 'a.md'));
    await started;
    await settle();

    expect(store.fileView).toEqual(file(1, 'other.md'));
  });

  it('adding a project opens it and its first file', async () => {
    const added: Project = { id: 3, name: 'c', root: '/work/c', showIgnored: false };
    disk.set(3, ['c.md']);
    fake.api.addProject.mockImplementation(async () => {
      known = [...projects, added];
      lastOpenedId = 3;
      return projectState();
    });
    const { store, init, addProject } = await load();
    await init();
    await settle();

    await addProject();
    await settle();

    expect(store.projects).toEqual([...projects, added]);
    expect(store.activeId).toBe(3);
    expect(store.fileView).toEqual(file(3, 'c.md'));
  });

  it('cancelled adding changes nothing and shows no error', async () => {
    fake.api.addProject.mockResolvedValue(null);
    const { store, init, addProject } = await load();
    await init();
    await settle();

    await addProject();
    await settle();

    expect(fake.api.addProject).toHaveBeenCalledTimes(1);
    expect(store.projects).toEqual(projects);
    expect(store.activeId).toBe(1);
    expect(store.fileView).toEqual(file(1, 'a.md'));
    expect(store.error).toBeNull();
  });

  it('shows why a directory could not be added and keeps the active project', async () => {
    const { ApiError } = await import('../../src/web/transport/index.js');
    fake.api.addProject.mockRejectedValue(new ApiError('invalid', 'Cannot read /work/nope'));
    const { store, init, addProject } = await load();
    await init();
    await settle();

    await addProject();
    await settle();

    expect(store.error).toContain('/work/nope');
    expect(store.activeId).toBe(1);
    expect(store.files).toEqual(entries(1));
  });

  it('opens the project and the file named in the address', async () => {
    const { store, init } = await load('#project=2&file=b.md');

    await init();
    await settle();

    expect(store.activeId).toBe(2);
    expect(store.fileView).toEqual(file(2, 'b.md'));
  });

  it('falls back to the last opened project for an unknown project in the address', async () => {
    lastOpenedId = 2;
    const { store, init } = await load('#project=99&file=a.md');

    await init();
    await settle();

    expect(store.activeId).toBe(2);
    expect(store.files).toEqual(entries(2));
    expect(store.fileView).toEqual(file(2, 'b.md'));
    expect(fake.api.listFiles).not.toHaveBeenCalledWith(99);
  });

  it('a missing directory shows its error instead of the tree', async () => {
    // The same module instance as the one the state gets from its api.
    const { ApiError } = (await import('../../src/web/api.js')) as unknown as typeof import('../../src/web/transport/index.js');
    fake.api.listFiles.mockImplementation(async (id: number) => {
      if (id === 2) throw new ApiError('not-found', 'Directory does not exist: /work/b');
      return entries(id);
    });
    const { store, init, openProject } = await load();
    await init();
    await settle();

    await openProject(2);
    await settle();

    expect(store.activeId).toBe(2);
    expect(store.projects).toEqual(projects);
    expect(store.treeError).toContain('/work/b');
    expect(store.files).toEqual([]);
    expect(store.fileView).toBeNull();

    await openProject(1);
    await settle();

    expect(store.treeError).toBeNull();
    expect(store.files).toEqual(entries(1));
  });

  it('switching the project reads its files again', async () => {
    const { store, init, openProject } = await load();
    await init();
    await settle();
    await openProject(2);
    await settle();
    disk.set(1, ['a.md', 'new.md', 'other.md']);

    await openProject(1);
    await settle();

    expect(store.files).toEqual(entries(1));
    disk.set(1, ['a.md']);

    await openProject(1);
    await settle();

    expect(store.files).toEqual(entries(1));
    expect(store.fileView).toEqual(file(1, 'a.md'));
  });
});
