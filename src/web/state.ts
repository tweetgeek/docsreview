import { computed, reactive } from 'vue';
import { api, ApiError } from './api.js';
import { coalesce } from './lib/coalesce.js';
import { DEFAULT_FONT_SCALE, parseFontScale } from './lib/fontScale.js';
import { formatRoute, parseRoute } from './lib/route.js';
import { t } from './strings.js';
import type { FileEntry, OpenFile, Project, ProjectState } from './types.js';

interface Store {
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
  error: string | null;
  warning: string | null;
  fontScale: number;
}

const FONT_SCALE_KEY = 'docsreview-font-scale';

export const store = reactive<Store>({
  projects: [],
  activeId: null,
  files: [],
  file: null,
  fileView: null,
  fileError: null,
  treeError: null,
  loading: false,
  error: null,
  warning: null,
  fontScale: DEFAULT_FONT_SCALE,
});

export const activeProject = computed(() => store.projects.find((project) => project.id === store.activeId));

// Answers that arrive for a project or a file that is no longer open are dropped.
let projectTurn = 0;
let listTurn = 0;
let fileTurn = 0;
/** The reading of the files that an action of the reviewer asked for last; a refresh waits for it. */
let requested: Promise<void> = Promise.resolve();
let dismissedWarning: string | null = null;
/** True from "Add project" until the directory is chosen or the choice is cancelled. */
let adding = false;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function apply(state: ProjectState): void {
  store.projects = state.projects;
  store.warning = state.warning === dismissedWarning ? null : state.warning;
}

export function dismissWarning(): void {
  dismissedWarning = store.warning;
  store.warning = null;
}

/** `replace` rewrites the current history entry instead of adding one. */
function setAddress(replace = false): void {
  const hash = formatRoute({ project: store.activeId, file: store.file });
  if (hash === location.hash) return;
  if (replace) history.replaceState(null, '', hash);
  else location.hash = hash;
}

function fileMessage(error: unknown): string {
  return error instanceof ApiError && error.kind === 'not-found' ? t.fileMissing : messageOf(error);
}

export async function openFile(path: string | null, replace = false): Promise<void> {
  const turn = ++fileTurn;
  const id = store.activeId;
  store.file = path;
  store.fileError = null;
  if (store.fileView?.path !== path) store.fileView = null;
  setAddress(replace);
  if (id === null || path === null) return;
  try {
    const view = await api.readFile(id, path);
    if (turn === fileTurn) store.fileView = view;
  } catch (error) {
    if (turn !== fileTurn) return;
    store.fileView = null;
    store.fileError = fileMessage(error);
  }
}

/** Reads the open file again. What is on screen stays until something else has arrived. */
async function rereadFile(id: number): Promise<void> {
  const path = store.file;
  if (path === null) return;
  const turn = ++fileTurn;
  try {
    const view = await api.readFile(id, path);
    if (turn !== fileTurn) return;
    store.fileError = null;
    // The same view is kept, so that a selection in the panes survives.
    const shown = store.fileView;
    if (shown?.content !== view.content || shown.tooLarge !== view.tooLarge) store.fileView = view;
  } catch (error) {
    if (turn !== fileTurn) return;
    store.fileView = null;
    store.fileError = fileMessage(error);
  }
}

/** Forgets what belongs to the previous project and returns the turn of the new one. */
function switchTo(id: number, file: string | null, replace = false): number {
  fileTurn++;
  listTurn++;
  requested = Promise.resolve();
  store.loading = true;
  store.activeId = id;
  store.files = [];
  store.file = file;
  store.fileView = null;
  store.fileError = null;
  store.treeError = null;
  store.error = null;
  setAddress(replace);
  return ++projectTurn;
}

/** Reads the list of files from disk. False when a newer reading has taken its place. */
async function loadFiles(id: number): Promise<boolean> {
  const turn = ++listTurn;
  try {
    const files = await api.listFiles(id);
    if (turn !== listTurn) return false;
    store.files = files;
    store.treeError = null;
  } catch (error) {
    if (turn !== listTurn) return false;
    store.treeError = messageOf(error);
  }
  store.loading = false;
  return true;
}

/** For an action of the reviewer: reads the list and reopens the file, or opens the first one. */
function showFiles(id: number): Promise<void> {
  requested = (async () => {
    // The history entry is already the one of this project; the file completes it.
    if ((await loadFiles(id)) && store.treeError === null) await openFile(store.file ?? store.files[0]?.path ?? null, true);
  })();
  return requested;
}

/** Reads the list and the open file again after a change on disk. It opens no other file. */
async function refresh(id: number, project: number): Promise<void> {
  let awaited: Promise<void>;
  do {
    awaited = requested;
    await awaited;
  } while (awaited !== requested);
  if (project !== projectTurn) return;
  if ((await loadFiles(id)) && store.treeError === null) await rereadFile(id);
}

/** Starts to follow the disk and then reads the files, so that no change is missed. */
async function watchAndShowFiles(id: number, project: number): Promise<void> {
  const changed = coalesce(() => refresh(id, project));
  let watched = true;
  try {
    await api.watchProject(id, () => {
      if (project === projectTurn) changed();
    });
  } catch {
    watched = false;
  }
  if (project !== projectTurn) return;
  await showFiles(id);
  // A directory that cannot be read has its own message.
  if (!watched && project === projectTurn && store.treeError === null) store.error = t.notWatched;
}

export async function openProject(id: number, file: string | null = null, replace = false): Promise<void> {
  const turn = switchTo(id, file, replace);
  try {
    const state = await api.openProject(id);
    if (turn !== projectTurn) return;
    apply(state);
  } catch (error) {
    if (turn !== projectTurn) return;
    store.error = messageOf(error);
  }
  await watchAndShowFiles(id, turn);
}

export async function addProject(): Promise<void> {
  // A second click must not open a second picker.
  if (adding) return;
  adding = true;
  let state: ProjectState | null;
  try {
    state = await api.addProject();
  } catch (error) {
    store.error = messageOf(error);
    return;
  } finally {
    adding = false;
  }
  if (state === null || state.lastOpenedId === null) return;
  apply(state);
  const turn = switchTo(state.lastOpenedId, null);
  await watchAndShowFiles(state.lastOpenedId, turn);
}

export async function setShowIgnored(value: boolean): Promise<void> {
  const id = store.activeId;
  if (id === null) return;
  const turn = projectTurn;
  try {
    const state = await api.setShowIgnored(id, value);
    if (turn !== projectTurn) return;
    apply(state);
  } catch (error) {
    if (turn === projectTurn) store.error = messageOf(error);
    return;
  }
  await showFiles(id);
}

export function setFontScale(scale: number): void {
  store.fontScale = scale;
  document.documentElement.style.setProperty('--font-scale', String(scale));
  try {
    localStorage.setItem(FONT_SCALE_KEY, String(scale));
  } catch {
    // the size still applies to this page view without storage
  }
}

function restoreFontScale(): void {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(FONT_SCALE_KEY);
  } catch {
    // fall back to the default size
  }
  setFontScale(parseFontScale(stored));
}

/** Follows an address that the reviewer changed, for example with the back button. */
function followAddress(): void {
  const { project, file } = parseRoute(location.hash);
  if (project !== store.activeId) {
    const known = store.projects.find((item) => item.id === project);
    if (known !== undefined) void openProject(known.id, file);
  } else if (file !== store.file) {
    void openFile(file);
  }
}

export async function init(): Promise<void> {
  restoreFontScale();
  window.addEventListener('hashchange', followAddress);
  const address = parseRoute(location.hash);
  try {
    const state = await api.listProjects();
    apply(state);
    const named = state.projects.find((project) => project.id === address.project);
    const id = named?.id ?? state.lastOpenedId;
    // The file of the address belongs to its project only.
    if (id !== null) await openProject(id, named === undefined ? null : address.file, true);
  } catch (error) {
    store.error = messageOf(error);
  }
}
