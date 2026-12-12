// Saved app links: one JSON file on this phone (app-links.json). Never uploaded.
import { deleteAppInfo } from './appInfo';
import { type AppLinks, NO_LINKS } from './appLinks';
import { deleteLocal, readLocal, writeLocal } from './localFile';

const FILE = 'app-links';
const isObject = (x: unknown) => typeof x === 'object' && x !== null && !Array.isArray(x);

let current: AppLinks | null = null;
let loading: Promise<AppLinks> | null = null;
const listeners = new Set<() => void>();
const set = (l: AppLinks) => {
  current = l;
  listeners.forEach((f) => f());
};

/** A missing or broken file counts as no links. */
async function read(): Promise<AppLinks> {
  try {
    const l = JSON.parse((await readLocal(FILE)) ?? 'null') as AppLinks | null;
    if (l && l.v === 1 && isObject(l.report) && isObject(l.user) && isObject(l.evidence) && Number.isFinite(l.learnedUntil)) return l;
  } catch { /* broken file */ }
  return NO_LINKS;
}

export function loadAppLinks(): Promise<AppLinks> {
  if (current) return Promise.resolve(current);
  loading ??= read().then((l) => {
    loading = null;
    if (!current) set(l);
    return current!;
  });
  return loading;
}

/** Links in memory; null until the file was read. */
export const getAppLinks = (): AppLinks | null => current;
export function onAppLinks(f: () => void): () => void {
  listeners.add(f);
  return () => void listeners.delete(f);
}

/** Applies a change and saves it. Throws if the file can't be written; then nothing changes. */
export async function updateAppLinks(change: (l: AppLinks) => AppLinks): Promise<AppLinks> {
  const before = await loadAppLinks();
  const next = change(before);
  if (next === before) return before;
  writeLocal(FILE, JSON.stringify(next));
  set(next);
  return next;
}

/** Deletes all app links and the saved app names and icon addresses from this phone. */
export async function deleteAppLinks(): Promise<void> {
  await loadAppLinks();
  deleteLocal(FILE);
  set(NO_LINKS);
  await deleteAppInfo();
}
