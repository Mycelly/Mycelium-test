// App names and icons from Apple's public lookup (itunes.apple.com/lookup?bundleId=...). Sends only app IDs, only when
// the "Load app icons from Apple" setting is on. Answers are saved on this phone, so each app is asked for once.
import { deleteLocal, readLocal, writeLocal } from './localFile';

const FILE = 'app-info';
const BATCH = 50;
/** IDs asked for at the same moment go into one request: Apple limits how many requests a phone may send. */
const COLLECT_MS = 150;
const TIMEOUT_MS = 10_000;
/** After a failed request (no connection), an ID may be asked for again after this time. */
const RETRY_MS = 5 * 60_000;
const BUNDLE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,154}$/;

/** `found: false` = Apple does not know this app (system parts, removed apps). */
export interface AppInfo { found: boolean; name?: string; icon?: string }

let cache: Map<string, AppInfo> | null = null;
let loading: Promise<Map<string, AppInfo>> | null = null;
let generation = 0;
const waiting = new Set<string>();
const asked = new Map<string, number>();
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((f) => f());

/** "TikTok - Videos, Shop & LIVE" -> "TikTok" */
export function shortName(name: string): string {
  return name.split(/\s+[-–—|]\s+|:\s+/)[0].trim() || name.trim();
}

/** Answers for the IDs we asked about; an ID that is not in the reply was not found. Throws if it is not a lookup reply. */
export function parseLookup(json: unknown, ids: string[]): Map<string, AppInfo> {
  const results = (json as { results?: unknown } | null)?.results;
  if (!Array.isArray(results)) throw new Error('Not a lookup reply');
  const byId = new Map<string, AppInfo>();
  for (const r of results as { bundleId?: unknown; trackName?: unknown; artworkUrl100?: unknown }[]) {
    if (typeof r?.bundleId !== 'string' || typeof r.trackName !== 'string') continue;
    const icon = typeof r.artworkUrl100 === 'string' && /^https:\/\/[a-z0-9.-]+\.mzstatic\.com\//.test(r.artworkUrl100) ? r.artworkUrl100 : undefined;
    byId.set(r.bundleId.toLowerCase(), { found: true, name: shortName(r.trackName), ...(icon ? { icon } : {}) });
  }
  return new Map(ids.map((id) => [id, byId.get(id.toLowerCase()) ?? { found: false }]));
}

function load(): Promise<Map<string, AppInfo>> {
  if (cache) return Promise.resolve(cache);
  loading ??= (async () => {
    let saved: [string, AppInfo][] = [];
    try {
      const x: unknown = JSON.parse((await readLocal(FILE)) ?? '[]');
      if (Array.isArray(x)) saved = x.filter((e) => Array.isArray(e) && typeof e[0] === 'string' && typeof e[1]?.found === 'boolean');
    } catch { /* broken file: ask again */ }
    cache ??= new Map(saved);
    loading = null;
    changed();
    return cache;
  })();
  return loading;
}

export const getAppInfo = (id: string): AppInfo | null => cache?.get(id) ?? null;
export function onAppInfo(f: () => void): () => void {
  listeners.add(f);
  return () => void listeners.delete(f);
}
export const loadAppInfo = async (): Promise<void> => void (await load());

async function flush() {
  timer = null;
  const gen = generation;
  const ids = [...waiting].slice(0, BATCH);
  ids.forEach((id) => waiting.delete(id));
  if (waiting.size) timer = setTimeout(() => void flush(), COLLECT_MS);
  const abort = new AbortController();
  const stop = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`https://itunes.apple.com/lookup?limit=200&bundleId=${ids.map(encodeURIComponent).join(',')}`, { signal: abort.signal });
    if (!res.ok) return;
    const got = parseLookup(await res.json(), ids);
    if (gen !== generation || !cache) return; // deleted meanwhile
    for (const [id, info] of got) cache.set(id, info);
    changed();
    writeLocal(FILE, JSON.stringify([...cache]));
  } catch {
    // No connection or no answer: the letter avatar stays, asked again later.
  } finally {
    clearTimeout(stop);
  }
}

/** Asks Apple for this app unless it is already known. Call only when the user's setting allows it. */
export async function requestAppInfo(id: string): Promise<void> {
  if (!BUNDLE_ID.test(id)) return; // apps the user typed in by name
  const gen = generation;
  const known = await load();
  const at = asked.get(id);
  if (gen !== generation || known.has(id) || (at !== undefined && Date.now() - at < RETRY_MS)) return;
  asked.set(id, Date.now());
  waiting.add(id);
  timer ??= setTimeout(() => void flush(), COLLECT_MS);
}

/** Setting turned off: nothing that is still waiting is sent. */
export function cancelAppInfo() {
  for (const id of waiting) asked.delete(id);
  waiting.clear();
  if (timer) clearTimeout(timer);
  timer = null;
}

export async function deleteAppInfo(): Promise<void> {
  generation++;
  cancelAppInfo();
  asked.clear();
  await load();
  cache = new Map();
  deleteLocal(FILE);
  changed();
}
