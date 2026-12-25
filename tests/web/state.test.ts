import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileEntry, OpenFile, Project, ProjectState } from '../../src/web/types.js';

/** What the UI reads and calls in `src/web/state.ts`. */
interface StateModule {
  store: {
    projects: Project[];
    activeId: number | null;
    files: FileEntry[];
    /** The path of the file that is open or being read. */
    file: string | null;
    fileView: OpenFile | null;
    /** Shown instead of the panes. */
    fileError: string | null;
    /** Shown instead of the file tree. */
    treeError: string | null;
    /** The first list of the active project has not arrived yet. */
    loading: boolean;
    /** The dismissible error banner. */
    error: string | null;
    warning: string | null;
    fontScale: number;
  };
  activeProject: { value: Project | undefined };
  dismissWarning(): void;
  setFontScale(scale: number): void;
  init(): Promise<void>;
  openProject(id: number): unknown;
  addProject(): unknown;
  openFile(path: string): unknown;
  setShowIgnored(value: boolean): unknown;
}

const fake = vi.hoisted(() => ({
  api: {
    listProjects: vi.fn(),
    addProject: vi.fn(),
    openProject: vi.fn(),
    setShowIgnored: vi.fn(),
    listFiles: vi.fn(),
    readFile: vi.fn(),
    watchProject: vi.fn(),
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
/** The watches that were started, the newest last. */
let watches: Array<{ id: number; onChange: () => void }>;

function projectState(): ProjectState {
  return { projects: known, lastOpenedId, warning: null };
}

function entries(id: number): FileEntry[] {
  return (disk.get(id) ?? []).map((path) => ({ path, ignored: false }));
}

function file(id: number, path: string): OpenFile {
  return { path, content: `${id}:${path}`, tooLarge: false };
}

function deferred<T>(): { promise: Promise<T>; resolve(value: T): void; reject(reason: unknown): void } {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

/** Project b with its own tree and file, although both projects have an `a.md`. */
function expectShowsB(store: StateModule['store']): void {
  expect(store.activeId).toBe(2);
  expect(store.files).toEqual(entries(2));
  expect(store.fileView).toEqual(file(2, 'a.md'));
  expect(store.treeError).toBeNull();
}

/** What the fake browser keeps: its address, listeners, storage and document styles. */
let address: { hash: string; search: string };
let listeners: Map<string, () => void>;
let saved: Map<string, string>;
let styles: Map<string, string>;
/** The history of the fake browser, one address per entry, the newest last. */
let visited: string[];

/** The reviewer changes the address, for example with the back button. */
async function followTo(hash: string): Promise<void> {
  address.hash = hash;
  listeners.get('hashchange')!();
  await settle();
}

/** Lets every answer that is already available be processed. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 3; turn++) await new Promise((done) => setImmediate(done));
}

async function load(hash = ''): Promise<StateModule> {
  let current = hash;
  visited = [hash];
  // As in a browser: a new fragment adds an entry, the same one does not.
  const location = {
    get hash(): string {
      return current;
    },
    set hash(next: string) {
      if (next === current) return;
      current = next;
      visited.push(next);
    },
    search: '',
  };
  address = location;
  const storage = {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => void saved.set(key, value),
    removeItem: (key: string) => void saved.delete(key),
  };
  vi.stubGlobal('location', location);
  vi.stubGlobal('window', { location, addEventListener: (type: string, listener: () => void) => void listeners.set(type, listener), setTimeout, clearTimeout });
  // Vue creates an element when it is imported and finds a document.
  vi.stubGlobal('document', { documentElement: { style: { setProperty: (name: string, value: string) => void styles.set(name, value) } }, createElement: () => ({}) });
  vi.stubGlobal('history', {
    replaceState: (_state: unknown, _title: string, url: string) => {
      current = url.slice(url.indexOf('#'));
      visited[visited.length - 1] = current;
    },
  });
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('sessionStorage', storage);
  return (await import('../../src/web/state.js')) as unknown as StateModule;
}

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  listeners = new Map();
  saved = new Map();
  styles = new Map();
  known = [...projects];
  lastOpenedId = 1;
  disk = new Map([
    [1, ['a.md', 'other.md']],
    [2, ['a.md', 'z.md']],
  ]);
  fake.api.listProjects.mockImplementation(async () => projectState());
  fake.api.openProject.mockImplementation(async (id: number) => {
    lastOpenedId = id;
    return projectState();
  });
  fake.api.listFiles.mockImplementation(async (id: number) => entries(id));
  fake.api.readFile.mockImplementation(async (id: number, path: string) => file(id, path));
  watches = [];
  fake.api.watchProject.mockImplementation(async (id: number, onChange: () => void) => {
    watches.push({ id, onChange });
  });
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
    expect(store.files).toEqual([]);
    expect(store.loading).toBe(false);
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

    expectShowsB(store);
    expect(fake.api.readFile).not.toHaveBeenCalledWith(1, expect.anything());
  });

  it('drops the content of a file of the previous project', async () => {
    const slow = deferred<OpenFile>();
    fake.api.readFile.mockImplementationOnce(() => slow.promise);
    const { store, init, openProject } = await load();
    const started = init();
    await settle();

    await openProject(2);
    await settle();
    slow.resolve(file(1, 'a.md'));
    await started;
    await settle();

    expectShowsB(store);
  });

  it('drops a late answer to opening the previous project', async () => {
    const { store, init, openProject } = await load();
    await init();
    await settle();
    await openProject(2);
    await settle();
    const slow = deferred<ProjectState>();
    fake.api.openProject.mockImplementationOnce(() => slow.promise);

    const first = openProject(1);
    await settle();
    await openProject(2);
    await settle();
    slow.resolve({ projects: known, lastOpenedId: 1, warning: null });
    await first;
    await settle();

    expectShowsB(store);
  });

  it('drops a failure to list the files of the previous project', async () => {
    const slow = deferred<FileEntry[]>();
    fake.api.listFiles.mockImplementationOnce(() => slow.promise);
    const { store, init, openProject } = await load();
    const { ApiError } = (await import('../../src/web/api.js')) as unknown as typeof import('../../src/web/transport/index.js');
    const started = init();
    await settle();

    await openProject(2);
    await settle();
    slow.reject(new ApiError('not-found', 'Directory does not exist: /work/a'));
    await started;
    await settle();

    expectShowsB(store);
    expect(store.error).toBeNull();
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
    const { store, init } = await load('#project=2&file=z.md');

    await init();
    await settle();

    expect(store.activeId).toBe(2);
    expect(store.fileView).toEqual(file(2, 'z.md'));
  });

  it('falls back to the last opened project for an unknown project in the address', async () => {
    lastOpenedId = 2;
    const { store, init } = await load('#project=99&file=z.md');

    await init();
    await settle();

    expect(store.activeId).toBe(2);
    expect(store.files).toEqual(entries(2));
    // The file of the address belonged to the unknown project.
    expect(store.fileView).toEqual(file(2, 'a.md'));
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

  it('is loading until the files of a project arrive, also when they cannot be listed', async () => {
    const slow = deferred<FileEntry[]>();
    fake.api.listFiles.mockImplementationOnce(() => slow.promise);
    const { store, init, openProject } = await load();
    const started = init();
    await settle();

    expect(store.loading).toBe(true);

    slow.resolve([]);
    await started;
    await settle();

    expect(store.loading).toBe(false);

    fake.api.listFiles.mockRejectedValueOnce(new Error('gone'));
    await openProject(2);
    await settle();

    expect(store.loading).toBe(false);
  });

  it('keeps the newest list when "Show ignored" is switched again before the files arrive', async () => {
    const { store, init, setShowIgnored } = await load();
    await init();
    await settle();
    fake.api.setShowIgnored.mockImplementation(async () => projectState());
    const slow = deferred<FileEntry[]>();
    fake.api.listFiles.mockImplementationOnce(() => slow.promise);

    const first = setShowIgnored(true);
    await settle();
    await setShowIgnored(false);
    await settle();
    slow.resolve([...entries(1), { path: 'hidden.md', ignored: true }]);
    await first;
    await settle();

    expect(store.files).toEqual(entries(1));
  });

  it('ignores another "Add project" while the choice of a directory is open', async () => {
    const choice = deferred<ProjectState | null>();
    fake.api.addProject.mockImplementationOnce(() => choice.promise).mockResolvedValue(null);
    const { init, addProject } = await load();
    await init();
    await settle();

    const first = addProject();
    await addProject();

    expect(fake.api.addProject).toHaveBeenCalledTimes(1);
    choice.resolve(null);
    await first;
    await addProject();
    expect(fake.api.addProject).toHaveBeenCalledTimes(2);
  });

  it('can add a project again after adding has failed', async () => {
    fake.api.addProject.mockRejectedValueOnce(new Error('refused')).mockResolvedValue(null);
    const { init, addProject } = await load();
    await init();
    await settle();

    await addProject();
    await addProject();

    expect(fake.api.addProject).toHaveBeenCalledTimes(2);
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

/** The UI after its start, showing the first file of project a. */
async function started(hash = ''): Promise<StateModule> {
  const state = await load(hash);
  await state.init();
  await settle();
  return state;
}

/** The error class of the module instance that the state gets from its api. */
async function apiError(): Promise<typeof import('../../src/web/transport/index.js').ApiError> {
  return ((await import('../../src/web/api.js')) as unknown as typeof import('../../src/web/transport/index.js')).ApiError;
}

describe('the open file', () => {
  it('shows why a file cannot be read, with its own message for a missing one', async () => {
    const ApiError = await apiError();
    const { store, openFile } = await started();

    for (const [reason, shown] of [
      [new ApiError('not-found', 'no such file'), 'The file does not exist.'],
      [new ApiError('forbidden', 'Path not allowed'), 'Path not allowed'],
      [new Error('it broke'), 'it broke'],
      ['plain text', 'plain text'],
    ] as const) {
      fake.api.readFile.mockRejectedValueOnce(reason);
      await openFile('other.md');
      await settle();

      expect(store.fileError).toBe(shown);
      expect(store.fileView).toBeNull();
    }

    await openFile('a.md');
    await settle();
    expect(store.fileError).toBeNull();
    expect(store.fileView).toEqual(file(1, 'a.md'));
  });

  it('keeps the content on screen while the same file is read again, not for another one', async () => {
    const { store, openFile } = await started();
    fake.api.readFile.mockImplementation(() => deferred<OpenFile>().promise);

    void openFile('a.md');
    await settle();
    expect(store.fileView).toEqual(file(1, 'a.md'));

    void openFile('other.md');
    await settle();
    expect(store.fileView).toBeNull();
  });

  it('drops a failure to read the file that was open before', async () => {
    const { store, openFile } = await started();
    const slow = deferred<OpenFile>();
    fake.api.readFile.mockImplementationOnce(() => slow.promise);

    const first = openFile('other.md');
    await openFile('a.md');
    slow.reject(new Error('too late'));
    await first;
    await settle();

    expect(store.fileError).toBeNull();
    expect(store.fileView).toEqual(file(1, 'a.md'));
  });

  it('reads nothing without a project or without a file', async () => {
    const before = await load();
    await before.openFile('a.md');
    expect(fake.api.readFile).not.toHaveBeenCalled();

    const { store, openFile } = await started();
    fake.api.readFile.mockClear();
    await (openFile as (path: string | null) => unknown)(null);

    expect(store.fileView).toBeNull();
    expect(fake.api.readFile).not.toHaveBeenCalled();
  });

  it('reads nothing in a project whose files cannot be listed', async () => {
    fake.api.listFiles.mockRejectedValue(new Error('gone'));

    const { store } = await started('#project=2&file=z.md');

    expect(store.treeError).toBe('gone');
    expect(store.fileView).toBeNull();
    expect(fake.api.readFile).not.toHaveBeenCalled();
  });

  it('shows a project without files as it is, without an error', async () => {
    disk.set(1, []);

    const { store } = await started();

    expect(store.files).toEqual([]);
    expect(store.fileView).toBeNull();
    expect(store.treeError).toBeNull();
    expect(store.error).toBeNull();
  });
});

describe('answers about the previous project that arrive before the next one has opened', () => {
  it('drops its list and its file', async () => {
    for (const late of ['list', 'file'] as const) {
      vi.resetModules();
      const list = deferred<FileEntry[]>();
      const read = deferred<OpenFile>();
      if (late === 'list') fake.api.listFiles.mockImplementationOnce(() => list.promise);
      else fake.api.readFile.mockImplementationOnce(() => read.promise);
      // The start waits for the late answer, so it is not awaited here.
      const { store, init, openProject } = await load();
      void init();
      await settle();
      fake.api.openProject.mockImplementationOnce(() => deferred<ProjectState>().promise);

      void openProject(2);
      list.resolve(entries(1));
      read.resolve(file(1, 'a.md'));
      await settle();

      expect(store.activeId, late).toBe(2);
      expect(store.files, late).toEqual([]);
      expect(store.fileView, late).toBeNull();
    }
  });
});

describe('errors and warnings', () => {
  it('says that the list of projects cannot be read', async () => {
    fake.api.listProjects.mockRejectedValue(new Error('no list'));

    const { store } = await started();

    expect(store.error).toBe('no list');
    expect(store.projects).toEqual([]);
  });

  it('shows the files of a project even when opening it cannot be remembered, and forgets the error on the next one', async () => {
    const { store, openProject } = await started();
    fake.api.openProject.mockRejectedValueOnce(new Error('not saved'));

    await openProject(2);
    await settle();

    expect(store.error).toBe('not saved');
    expect(store.files).toEqual(entries(2));

    await openProject(1);
    await settle();
    expect(store.error).toBeNull();
  });

  it('drops a failure to open the previous project', async () => {
    const { store, openProject } = await started();
    const slow = deferred<ProjectState>();
    fake.api.openProject.mockImplementationOnce(() => slow.promise);

    const first = openProject(1);
    await openProject(2);
    await settle();
    slow.reject(new Error('too late'));
    await first;
    await settle();

    expect(store.error).toBeNull();
    expect(store.activeId).toBe(2);
  });

  it('shows the warning about a list that was set aside, when no project is left', async () => {
    fake.api.listProjects.mockResolvedValue({ projects: [], lastOpenedId: null, warning: 'list set aside' });

    const { store } = await started();

    expect(store.warning).toBe('list set aside');
  });

  it('keeps a dismissed warning away, but shows a different one', async () => {
    fake.api.listProjects.mockImplementation(async () => ({ ...projectState(), warning: 'list set aside' }));
    const { store, openProject, dismissWarning } = await started();
    fake.api.openProject.mockImplementation(async () => ({ ...projectState(), warning: 'list set aside' }));
    await openProject(1);
    expect(store.warning).toBe('list set aside');

    dismissWarning();
    expect(store.warning).toBeNull();
    await openProject(2);
    expect(store.warning).toBeNull();

    fake.api.openProject.mockImplementation(async () => ({ ...projectState(), warning: 'set aside again' }));
    await openProject(1);
    expect(store.warning).toBe('set aside again');
  });

  it('changes nothing when adding answers without an active project', async () => {
    const { store, addProject } = await started();
    fake.api.addProject.mockResolvedValue({ projects: [], lastOpenedId: null, warning: null });

    await addProject();
    await settle();

    expect(store.projects).toEqual(projects);
    expect(store.activeId).toBe(1);
    expect(store.files).toEqual(entries(1));
  });
});

describe('"Show ignored"', () => {
  const shown = (): ProjectState => ({ ...projectState(), projects: [{ ...projects[0]!, showIgnored: true }] });

  it('stores the setting of the active project and reads its files again, keeping the open file', async () => {
    const state = await started();
    const { store, openFile, setShowIgnored, activeProject } = state;
    await openFile('other.md');
    disk.set(1, ['a.md', 'ignored.md', 'other.md']);
    fake.api.setShowIgnored.mockImplementation(async () => shown());

    await setShowIgnored(true);
    await settle();

    expect(fake.api.setShowIgnored).toHaveBeenCalledWith(1, true);
    expect(activeProject.value?.showIgnored).toBe(true);
    expect(store.files).toEqual(entries(1));
    expect(store.fileView).toEqual(file(1, 'other.md'));
  });

  it('shows why the setting could not be changed and keeps the list', async () => {
    const { store, setShowIgnored } = await started();
    fake.api.setShowIgnored.mockRejectedValue(new Error('read-only'));
    fake.api.listFiles.mockClear();

    await setShowIgnored(true);

    expect(store.error).toBe('read-only');
    expect(fake.api.listFiles).not.toHaveBeenCalled();
  });

  it('does nothing without a project', async () => {
    const { setShowIgnored } = await load();

    await setShowIgnored(true);

    expect(fake.api.setShowIgnored).not.toHaveBeenCalled();
    expect(fake.api.listFiles).not.toHaveBeenCalled();
  });

  it('drops a late answer or failure after switching the project', async () => {
    for (const outcome of ['answer', 'failure'] as const) {
      vi.resetModules();
      const { store, openProject, setShowIgnored } = await started();
      const slow = deferred<ProjectState>();
      fake.api.setShowIgnored.mockImplementationOnce(() => slow.promise);

      const changing = setShowIgnored(true);
      await openProject(2);
      await settle();
      fake.api.listFiles.mockClear();
      if (outcome === 'answer') slow.resolve(shown());
      else slow.reject(new Error('too late'));
      await changing;
      await settle();

      expect(store.projects, outcome).toEqual(projects);
      expect(store.error, outcome).toBeNull();
      expect(fake.api.listFiles, outcome).not.toHaveBeenCalled();
    }
  });
});

describe('the address', () => {
  it('names the active project and its open file', async () => {
    const { openProject, openFile } = await started();
    expect(address.hash).toBe('#project=1&file=a.md');

    await openFile('other.md');
    expect(address.hash).toBe('#project=1&file=other.md');
    await openProject(2);
    await settle();
    expect(address.hash).toBe('#project=2&file=a.md');
  });

  it('names the new project at once, before it has opened', async () => {
    const { openProject } = await started();
    fake.api.openProject.mockImplementationOnce(() => deferred<ProjectState>().promise);

    void openProject(2);

    expect(address.hash).toBe('#project=2');
  });

  it('gets one history entry for each opened file and project, and none for completing the address', async () => {
    const added: Project = { id: 3, name: 'c', root: '/work/c', showIgnored: false };
    disk.set(3, ['c.md']);
    // Without an address, so that the start has to complete it.
    const { openProject, openFile, addProject } = await started();
    expect(visited).toEqual(['#project=1&file=a.md']);

    await openFile('other.md');
    await openProject(2);
    await settle();
    expect(visited).toEqual(['#project=1&file=a.md', '#project=1&file=other.md', '#project=2&file=a.md']);

    fake.api.addProject.mockImplementation(async () => {
      known = [...projects, added];
      lastOpenedId = 3;
      return projectState();
    });
    await addProject();
    await settle();
    expect(visited.slice(3)).toEqual(['#project=3&file=c.md']);
  });

  it('is followed when the reviewer changes it', async () => {
    const { store, activeProject } = await started();

    await followTo('#project=2&file=z.md');
    expect(store.activeId).toBe(2);
    expect(activeProject.value).toEqual(projects[1]);
    expect(store.fileView).toEqual(file(2, 'z.md'));

    await followTo('#project=2&file=a.md');
    expect(store.fileView).toEqual(file(2, 'a.md'));

    fake.api.openProject.mockClear();
    fake.api.readFile.mockClear();
    await followTo('#project=2&file=a.md');
    await followTo('#project=99&file=z.md');
    expect(store.activeId).toBe(2);
    expect(store.fileView).toEqual(file(2, 'a.md'));
    expect(fake.api.openProject).not.toHaveBeenCalled();
    expect(fake.api.readFile).not.toHaveBeenCalled();
  });
});

describe('font size', () => {
  it('scales the document and is restored at the next start', async () => {
    const first = await started();

    first.setFontScale(1.25);

    expect(first.store.fontScale).toBe(1.25);
    expect(styles.get('--font-scale')).toBe('1.25');

    vi.resetModules();
    styles.clear();
    const next = await started();
    expect(next.store.fontScale).toBe(1.25);
    expect(styles.get('--font-scale')).toBe('1.25');
  });

  it('is still the one stored by an earlier version of the UI', async () => {
    saved.set('docsreview-font-scale', '1.25');

    const { store } = await started();

    expect(store.fontScale).toBe(1.25);
  });

  it('still works where storage is not available', async () => {
    const { store, init, setFontScale } = await load();
    const refuse = (): never => {
      throw new Error('no storage');
    };
    vi.stubGlobal('localStorage', { getItem: refuse, setItem: refuse });

    await init();
    await settle();
    expect(store.fontScale).toBe(1);
    expect(store.error).toBeNull();
    expect(store.activeId).toBe(1);

    setFontScale(1.5);
    expect(store.fontScale).toBe(1.5);
    expect(styles.get('--font-scale')).toBe('1.5');
  });
});

/** The disk has changed: the newest watch, or an earlier one, says so. */
async function signal(watch = -1): Promise<void> {
  expect(watches, 'the project is watched').not.toHaveLength(0);
  watches.at(watch)!.onChange();
  await settle();
}

/** `readFile` over a disk on which files have content and can be gone. */
async function readsFromDisk(contents = new Map<string, string>()): Promise<Map<string, string>> {
  const ApiError = await apiError();
  fake.api.readFile.mockImplementation(async (id: number, path: string) => {
    if (!contents.has(path) && !disk.get(id)!.includes(path)) throw new ApiError('not-found', 'no such file');
    return { path, content: contents.get(path) ?? `${id}:${path}`, tooLarge: false };
  });
  return contents;
}

describe('a change on disk', () => {
  it('a signal reads the list and the open file again', async () => {
    const { store } = await started();
    const contents = await readsFromDisk();
    contents.set('a.md', 'changed');
    disk.set(1, ['a.md', 'new.md']);

    await signal();

    expect(store.files).toEqual(entries(1));
    expect(store.fileView).toEqual({ path: 'a.md', content: 'changed', tooLarge: false });
  });

  it('keeps the same view when the content has not changed', async () => {
    const { store } = await started();
    const before = store.fileView;
    disk.set(1, ['a.md', 'new.md', 'other.md']);
    // Equal content in a new object, as every read returns it.
    fake.api.readFile.mockImplementation(async (id: number, path: string) => file(id, path));

    await signal();

    expect(store.files).toEqual(entries(1));
    expect(fake.api.readFile).toHaveBeenCalledTimes(2);
    expect(store.fileView).toBe(before);

    fake.api.readFile.mockImplementation(async (id: number, path: string) => ({ ...file(id, path), tooLarge: true }));
    await signal();
    expect(store.fileView).toEqual({ ...file(1, 'a.md'), tooLarge: true });
  });

  it('keeps the old view until the new content arrives', async () => {
    const { store } = await started();
    const slow = deferred<OpenFile>();
    fake.api.readFile.mockImplementationOnce(() => slow.promise);

    await signal();

    expect(store.fileView).toEqual(file(1, 'a.md'));
    expect(store.fileError).toBeNull();
    expect(store.loading).toBe(false);

    slow.resolve({ path: 'a.md', content: 'changed', tooLarge: false });
    await settle();
    expect(store.fileView).toEqual({ path: 'a.md', content: 'changed', tooLarge: false });
  });

  it('a deleted open file shows the message and opens no other file', async () => {
    const { store } = await started();
    await readsFromDisk();
    fake.api.readFile.mockClear();
    disk.set(1, ['other.md']);

    await signal();

    expect(store.fileError).toBe('The file does not exist.');
    expect(store.fileView).toBeNull();
    expect(store.files).toEqual(entries(1));
    expect(store.file).toBe('a.md');
    expect(address.hash).toBe('#project=1&file=a.md');
    expect(fake.api.readFile).not.toHaveBeenCalledWith(1, 'other.md');
  });

  it('a file that comes back is shown again', async () => {
    const { store } = await started();
    await readsFromDisk();
    disk.set(1, ['other.md']);
    await signal();
    expect(store.fileError).toBe('The file does not exist.');
    disk.set(1, ['a.md', 'other.md']);

    await signal();

    expect(store.fileError).toBeNull();
    expect(store.fileView).toEqual(file(1, 'a.md'));
  });

  it('an open file that becomes ignored stays open', async () => {
    const { store } = await started();
    const before = store.fileView;
    // Gone from the list, still on the disk.
    disk.set(1, ['other.md']);

    await signal();

    expect(store.files).toEqual(entries(1));
    expect(store.fileView).toBe(before);
    expect(store.fileError).toBeNull();
    expect(store.file).toBe('a.md');
  });

  it('lists the first file of an empty project without opening it', async () => {
    disk.set(1, []);
    const { store } = await started();
    disk.set(1, ['plan.md']);

    await signal();

    expect(store.files).toEqual(entries(1));
    expect(store.file).toBeNull();
    expect(store.fileView).toBeNull();
    expect(store.fileError).toBeNull();
    expect(fake.api.readFile).not.toHaveBeenCalled();
    expect(address.hash).toBe('#project=1');
  });

  it('the only file, deleted and created again, is shown again', async () => {
    disk.set(1, ['a.md']);
    const { store } = await started();
    await readsFromDisk();

    disk.set(1, []);
    await signal();
    expect(store.files).toEqual([]);
    expect(store.fileError).toBe('The file does not exist.');

    disk.set(1, ['a.md']);
    await signal();
    expect(store.files).toEqual(entries(1));
    expect(store.fileError).toBeNull();
    expect(store.fileView).toEqual(file(1, 'a.md'));
  });

  it('a refresh leaves the address and the history alone', async () => {
    const { store } = await started();
    await readsFromDisk();
    const before = [...visited];

    for (const paths of [['a.md', 'new.md'], ['new.md'], ['a.md']]) {
      disk.set(1, paths);
      await signal();
      expect(store.files).toEqual(entries(1));
      expect(visited).toEqual(before);
    }
  });

  it('drops the refreshed content when another file was opened meanwhile', async () => {
    const { store, openFile } = await started();

    for (const outcome of ['content', 'failure'] as const) {
      await openFile('a.md');
      await settle();
      const slow = deferred<OpenFile>();
      fake.api.readFile.mockImplementationOnce(() => slow.promise);
      await signal();

      await openFile('other.md');
      if (outcome === 'content') slow.resolve({ path: 'a.md', content: 'late', tooLarge: false });
      else slow.reject(new Error('too late'));
      await settle();

      expect(store.fileView, outcome).toEqual(file(1, 'other.md'));
      expect(store.fileError, outcome).toBeNull();
    }
  });
});

const NOT_WATCHED = 'Changes on disk will not appear by themselves. Open the project again to read them.';

describe('watching the active project', () => {
  it('watches a project before reading its list', async () => {
    const added: Project = { id: 3, name: 'c', root: '/work/c', showIgnored: false };
    disk.set(3, ['c.md']);
    fake.api.addProject.mockImplementation(async () => {
      known = [...projects, added];
      return { ...projectState(), lastOpenedId: 3 };
    });
    const { store, init, openProject, addProject } = await load();

    for (const [id, open] of [
      [1, init],
      [2, () => openProject(2)],
      [3, addProject],
    ] as const) {
      const starting = deferred<void>();
      fake.api.watchProject.mockImplementationOnce(() => starting.promise);
      fake.api.listFiles.mockClear();

      const opening = open();
      await settle();
      expect(fake.api.watchProject, `${id}`).toHaveBeenLastCalledWith(id, expect.any(Function));
      expect(fake.api.listFiles, `${id}`).not.toHaveBeenCalled();

      starting.resolve();
      await opening;
      await settle();
      expect(store.files, `${id}`).toEqual(entries(id));
    }
    expect(fake.api.watchProject).toHaveBeenCalledTimes(3);
  });

  it('does not read a project whose watch starts after another was chosen', async () => {
    const starting = deferred<void>();
    fake.api.watchProject.mockImplementationOnce(() => starting.promise);
    const { store, init, openProject } = await load();
    const first = init();
    await settle();

    await openProject(2);
    await settle();
    starting.resolve();
    await first;
    await settle();

    expectShowsB(store);
    expect(fake.api.listFiles).not.toHaveBeenCalledWith(1);
  });

  it('says nothing about a watch of the previous project that fails late', async () => {
    const ApiError = await apiError();
    const starting = deferred<void>();
    fake.api.watchProject.mockImplementationOnce(() => starting.promise);
    const { store, init, openProject } = await load();
    const first = init();
    await settle();
    expect(fake.api.watchProject).toHaveBeenCalledWith(1, expect.any(Function));

    await openProject(2);
    await settle();
    // As the HTTP transport does with a request that the next watch aborts.
    starting.reject(new ApiError('internal', 'Cannot reach the server.'));
    await first;
    await settle();

    expect(store.error).toBeNull();
    expectShowsB(store);
    expect(fake.api.listFiles).not.toHaveBeenCalledWith(1);
  });

  it('a signal while a project is being opened still opens its first file', async () => {
    const slow = deferred<FileEntry[]>();
    fake.api.listFiles.mockImplementationOnce(() => slow.promise);
    const { store, init } = await load();
    const opening = init();
    await settle();
    disk.set(1, ['a.md', 'new.md', 'other.md']);

    await signal();
    expect(fake.api.listFiles, 'the refresh waits for the list').toHaveBeenCalledTimes(1);
    slow.resolve([{ path: 'a.md', ignored: false }]);
    await opening;
    await settle();

    expect(store.files).toEqual(entries(1));
    expect(store.fileView).toEqual(file(1, 'a.md'));
  });

  it('a signal while "Show ignored" is being switched still opens the first file', async () => {
    disk.set(1, []);
    const { store, setShowIgnored } = await started();
    fake.api.setShowIgnored.mockImplementation(async () => projectState());
    const slow = deferred<FileEntry[]>();
    fake.api.listFiles.mockImplementationOnce(() => slow.promise);
    fake.api.listFiles.mockClear();
    const switching = setShowIgnored(true);
    await settle();
    disk.set(1, ['hidden.md', 'new.md']);

    await signal();
    expect(fake.api.listFiles, 'the refresh waits for the list').toHaveBeenCalledTimes(1);
    slow.resolve([{ path: 'hidden.md', ignored: true }]);
    await switching;
    await settle();

    expect(store.files).toEqual(entries(1));
    expect(store.fileView).toEqual(file(1, 'hidden.md'));
  });

  it('ignores signals of the previous project', async () => {
    const { store, openProject } = await started();
    const opened = deferred<ProjectState>();
    fake.api.openProject.mockImplementationOnce(() => opened.promise);
    fake.api.listFiles.mockClear();
    fake.api.readFile.mockClear();

    const switching = openProject(2);
    await signal(0);
    expect(fake.api.listFiles).not.toHaveBeenCalled();
    expect(fake.api.readFile).not.toHaveBeenCalled();

    opened.resolve(projectState());
    await switching;
    await settle();
    fake.api.listFiles.mockClear();
    fake.api.readFile.mockClear();
    await signal(0);

    expect(fake.api.listFiles).not.toHaveBeenCalled();
    expect(fake.api.readFile).not.toHaveBeenCalled();
    expectShowsB(store);

    disk.set(2, ['a.md', 'new.md']);
    await signal();
    expect(store.files).toEqual(entries(2));
  });

  it('a slow refresh of the previous project does not delay the next one', async () => {
    const { store, openProject } = await started();
    const slow = deferred<FileEntry[]>();
    fake.api.listFiles.mockImplementationOnce(() => slow.promise);
    await signal();
    await openProject(2);
    await settle();
    disk.set(2, ['a.md', 'new.md']);

    await signal();
    expect(store.files).toEqual(entries(2));

    slow.resolve(entries(1));
    await settle();
    expect(store.activeId).toBe(2);
    expect(store.files).toEqual(entries(2));
    expect(store.fileView).toEqual(file(2, 'a.md'));
  });

  it('runs one refresh at a time and one more for the signals during it', async () => {
    const { store } = await started();
    const running = deferred<FileEntry[]>();
    const following = deferred<FileEntry[]>();
    fake.api.listFiles.mockClear();
    fake.api.listFiles.mockImplementationOnce(() => running.promise).mockImplementationOnce(() => following.promise);

    await signal();
    await signal();
    await signal();
    expect(fake.api.listFiles).toHaveBeenCalledTimes(1);

    const read = [{ path: 'a.md', ignored: false }, { path: 'first.md', ignored: false }];
    running.resolve(read);
    await settle();
    expect(store.files).toEqual(read);
    expect(fake.api.listFiles).toHaveBeenCalledTimes(2);

    following.resolve(entries(1));
    await settle();
    expect(store.files).toEqual(entries(1));
    expect(fake.api.listFiles).toHaveBeenCalledTimes(2);
  });

  it('drops the file that a refresh of the previous project reads late', async () => {
    for (const outcome of ['content', 'failure'] as const) {
      vi.resetModules();
      const { store, openProject } = await started();
      await openProject(1);
      await settle();
      const slow = deferred<OpenFile>();
      fake.api.readFile.mockImplementationOnce(() => slow.promise);
      await signal();

      // Project b has an open file of the same path.
      await openProject(2);
      await settle();
      if (outcome === 'content') slow.resolve({ path: 'a.md', content: 'of project a', tooLarge: false });
      else slow.reject(new Error('too late'));
      await settle();

      expectShowsB(store);
      expect(store.fileError, outcome).toBeNull();
    }
  });

  it('runs no queued refresh of the previous project after a switch', async () => {
    const { store, openProject } = await started();
    const slow = deferred<FileEntry[]>();
    fake.api.listFiles.mockImplementationOnce(() => slow.promise);
    await signal();
    await signal();
    await openProject(2);
    await settle();
    fake.api.listFiles.mockClear();
    fake.api.readFile.mockClear();

    slow.resolve([{ path: 'late.md', ignored: false }]);
    await settle();

    expect(fake.api.listFiles).not.toHaveBeenCalled();
    expect(fake.api.readFile).not.toHaveBeenCalled();
    expectShowsB(store);
  });

  it('drops the list of a refresh that "Show ignored" has overtaken', async () => {
    const { store, setShowIgnored } = await started();
    fake.api.setShowIgnored.mockImplementation(async () => projectState());
    const slow = deferred<FileEntry[]>();
    fake.api.listFiles.mockImplementationOnce(() => slow.promise);
    await signal();
    disk.set(1, ['a.md', 'hidden.md', 'other.md']);

    await setShowIgnored(true);
    await settle();
    slow.resolve([{ path: 'a.md', ignored: false }]);
    await settle();

    expect(store.files).toEqual(entries(1));
  });

  it('a tree error disappears when the directory is back', async () => {
    const ApiError = await apiError();
    const { store } = await started();
    fake.api.listFiles.mockRejectedValueOnce(new ApiError('invalid', 'Cannot read the directory /work/a'));

    await signal();
    expect(store.treeError).toContain('/work/a');

    await signal();
    expect(store.treeError).toBeNull();
    expect(store.files).toEqual(entries(1));
    expect(store.fileView).toEqual(file(1, 'a.md'));
  });

  it('says when changes cannot be watched and still shows the files', async () => {
    const ApiError = await apiError();
    fake.api.watchProject.mockRejectedValue(new ApiError('internal', 'no watches left'));

    const { store, openProject } = await started();

    expect(store.error).toBe(NOT_WATCHED);
    expect(store.treeError).toBeNull();
    expect(store.files).toEqual(entries(1));
    expect(store.fileView).toEqual(file(1, 'a.md'));

    fake.api.watchProject.mockResolvedValue(undefined);
    await openProject(2);
    await settle();
    expect(store.error).toBeNull();
  });

  it('a missing directory shows only its own error', async () => {
    const ApiError = await apiError();
    const missing = new ApiError('invalid', 'Cannot read the directory /work/a');
    fake.api.watchProject.mockRejectedValue(missing);
    fake.api.listFiles.mockRejectedValue(missing);

    const { store } = await started();

    expect(fake.api.watchProject).toHaveBeenCalled();
    expect(store.treeError).toBe('Cannot read the directory /work/a');
    expect(store.error).toBeNull();
  });
});
