// Route A, own server (server/ in this repo): DNS-over-HTTPS on Cloudflare Workers, logs read with a secret.
// Never put the secret in an error message.
import type { CaptureConfig, Contact } from '../types';
import { toContact } from './nextdns';

/** Set after `wrangler deploy`. Public URL, not a secret. A test copy can be chosen with EXPO_PUBLIC_MYCELIUM_SERVER in mobile/.env. */
export const MYCELIUM_SERVER = (process.env.EXPO_PUBLIC_MYCELIUM_SERVER ?? '').replace(/\/+$/, '') || 'https://mycelium-dns.mycelium-server.workers.dev';

const ID_RE = /^[a-z2-7]{24}$/;
const SECRET_RE = /^[A-Za-z0-9_-]{43}$/;
const PAGE_SIZE = 1000;
const MAX_PAGES = 20;
const TIMEOUT_MS = 15_000;

/** A Mycelium config has the server id (24 chars) as profileId and the secret as apiKey. NextDNS IDs are 6 chars. */
export const isMyceliumConfig = (c: CaptureConfig) => ID_RE.test(c.profileId.trim());
export const myceliumProfileUrl = (id: string) => `${MYCELIUM_SERVER}/profile/${id}`;
/** Install page: Download profile button + the steps below. Open and share this one. */
export const myceliumInstallUrl = (id: string) => `${MYCELIUM_SERVER}/install/${id}`;

/** Same steps as the server's /install/<id> page (a test keeps them equal). */
export const INSTALL_STEPS = [
  'Tap Download profile, then Allow.',
  'Tap Close.',
  'Open the Settings app.',
  'Tap Profile Downloaded, near the top.',
  'Tap Install, enter your passcode, then tap Install again. "Not Signed" in red is expected: this profile is not signed.',
  'Return to Mycelium.',
];

type LogEntry = { timestamp: string; domain: string; status?: string };
type LogsResponse = { id?: string; data?: LogEntry[]; meta?: { cursor?: string | null }; error?: string };
type AuthResponse = { id?: string; data?: string[]; on?: unknown; allow?: unknown; error?: string; limit?: number };

/** Block known trackers: tracker domains on our list are refused from their first lookup; `allow` = exceptions. */
export interface Shield {
  on: boolean;
  allow: string[];
}

type Opts = { fetchImpl?: typeof fetch; base?: string };

function serverHost(base: string): string {
  try {
    return new URL(base).hostname;
  } catch {
    return '';
  }
}

async function call(path: string, init: RequestInit, { fetchImpl = fetch, base = MYCELIUM_SERVER }: Opts): Promise<Response> {
  if (!base) throw new Error('The Mycelium server is not set up in this version of the app. Use NextDNS for now.');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    return await fetchImpl(`${base}${path}`, { ...init, signal: ctrl.signal });
  } catch {
    throw new Error(ctrl.signal.aborted ? 'The Mycelium server did not answer in time.' : 'Could not reach the Mycelium server. Check the internet connection.');
  } finally {
    clearTimeout(timer);
  }
}

/** New secret + id. The server derives the id from the secret and keeps neither. */
export async function createMyceliumSecret(opts: Opts = {}): Promise<{ id: string; secret: string }> {
  const res = await call('/new', { method: 'POST' }, opts);
  const body = (await res.json().catch(() => ({}))) as { id?: string; secret?: string };
  if (!res.ok || !body.id || !body.secret || !ID_RE.test(body.id)) throw new Error(`The Mycelium server could not create a new ID (error ${res.status}).`);
  return { id: body.id, secret: body.secret };
}

/** Raw log pages for this ID, newest first. */
async function readLogs(config: CaptureConfig, since: string, opts: Opts, maxPages = MAX_PAGES): Promise<LogEntry[]> {
  const id = config.profileId.trim();
  const secret = config.apiKey.trim();
  if (!id || !secret) throw new Error('Create your Mycelium ID in Setup first.');
  const out: LogEntry[] = [];
  let cursor: string | null | undefined;
  for (let page = 0; page < maxPages; page++) {
    const q = new URLSearchParams({ since, limit: String(PAGE_SIZE), ...(cursor ? { cursor } : {}) });
    const res = await call(`/logs?${q}`, { headers: { Authorization: `Bearer ${secret}` } }, opts);
    if (res.status === 401) throw new Error('The Mycelium server rejected the saved secret. Open Setup and reset.');
    const body = (await res.json().catch(() => ({}))) as LogsResponse;
    if (!res.ok) throw new Error(res.status === 503 ? 'The Mycelium server cannot read its storage right now. Try again later.' : `Mycelium server error ${res.status}.`);
    if (body.id !== id) throw new Error('The saved secret does not match the saved ID. Open Setup and reset.');
    for (const e of body.data ?? []) if (e?.domain && e.timestamp) out.push(e);
    cursor = body.meta?.cursor;
    if (!cursor) break;
  }
  return out;
}

/**
 * Newest first. `since`: ISO date or relative like "-24h" (default). Same shape as NextDNS contacts. Profile checks
 * (names under the server's own host) are left out.
 */
export async function fetchMyceliumContacts(config: CaptureConfig, since = '-24h', opts: Opts = {}): Promise<Contact[]> {
  const probe = `.${serverHost(opts.base ?? MYCELIUM_SERVER)}`;
  return (await readLogs(config, since, opts)).filter((e) => !e.domain.toLowerCase().endsWith(probe)).map(toContact);
}

/** Call with the secret (block list, Shield). Plain errors, never the secret. */
async function authCall(config: CaptureConfig, method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, opts: Opts, body?: unknown): Promise<AuthResponse> {
  const secret = config.apiKey.trim();
  if (!config.profileId.trim() || !secret) throw new Error('Create your Mycelium ID in Setup first.');
  const headers: Record<string, string> = { Authorization: `Bearer ${secret}` };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await call(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }, opts);
  if (res.status === 401) throw new Error('The Mycelium server rejected the saved secret. Open Setup and reset.');
  const out = (await res.json().catch(() => ({}))) as AuthResponse;
  if (res.ok) {
    if (out.id !== config.profileId.trim()) throw new Error('The saved secret does not match the saved ID. Open Setup and reset.');
    return out;
  }
  if (out.error === 'own server') throw new Error('This domain runs the Mycelium server, so it cannot be blocked.');
  if (out.error === 'list full') throw new Error(`Your block list is full (${out.limit ?? 500} domains). Unblock some first.`);
  if (out.error === 'allow list full') throw new Error(`You allow the most domains possible (${out.limit ?? 500}). Remove some first.`);
  if (out.error === 'bad domain') throw new Error('This is not a domain that can be blocked.');
  if (res.status === 503) throw new Error('The Mycelium server cannot read its storage right now. Try again later.');
  if (res.status === 404) throw new Error('This Mycelium server does not offer Block known trackers yet.');
  throw new Error(`Mycelium server error ${res.status}.`);
}

/** Domains on this ID's block list. Each covers its subdomains. */
export async function fetchMyceliumBlocked(config: CaptureConfig, opts: Opts = {}): Promise<string[]> {
  return (await authCall(config, 'GET', '/blocks', opts)).data ?? [];
}

export async function blockMyceliumDomain(config: CaptureConfig, domain: string, opts: Opts = {}): Promise<void> {
  await authCall(config, 'POST', '/blocks', opts, { domain });
}

export async function unblockMyceliumDomain(config: CaptureConfig, domain: string, opts: Opts = {}): Promise<void> {
  await authCall(config, 'DELETE', `/blocks/${encodeURIComponent(domain)}`, opts);
}

const toShield = (b: AuthResponse): Shield => ({
  on: b.on === true,
  allow: Array.isArray(b.allow) ? b.allow.filter((d): d is string => typeof d === 'string') : [],
});

/** Block known trackers for this ID. Shared with the website when both use the same recovery key. */
export async function fetchShield(config: CaptureConfig, opts: Opts = {}): Promise<Shield> {
  return toShield(await authCall(config, 'GET', '/shield', opts));
}

export async function setShield(config: CaptureConfig, on: boolean, opts: Opts = {}): Promise<void> {
  await authCall(config, 'PUT', '/shield', opts, { on });
}

/** Shield off and every Allow exception removed. The block list is not touched. */
export async function clearShield(config: CaptureConfig, opts: Opts = {}): Promise<void> {
  await authCall(config, 'DELETE', '/shield', opts);
}

/** Allow exception: Shield lets `domain` and its subdomains through. */
export async function allowDomain(config: CaptureConfig, domain: string, opts: Opts = {}): Promise<void> {
  await authCall(config, 'POST', '/shield/allow', opts, { domain });
}

export async function unallowDomain(config: CaptureConfig, domain: string, opts: Opts = {}): Promise<void> {
  await authCall(config, 'DELETE', `/shield/allow/${encodeURIComponent(domain)}`, opts);
}

/** A pasted website recovery key without spaces or line breaks, or null. Same rule as the website. */
export function parseRecoveryKey(text: string): string | null {
  const key = String(text ?? '').replace(/\s+/g, '');
  return SECRET_RE.test(key) ? key : null;
}

/** The ID a recovery key belongs to. The server derives it from the key. Plain errors, never the key. */
export async function idForRecoveryKey(secret: string, opts: Opts = {}): Promise<string> {
  const res = await call('/logs?since=-1s&limit=1', { headers: { Authorization: `Bearer ${secret}` } }, opts);
  if (res.status === 401) throw new Error('The Mycelium server did not accept this recovery key. Copy it again on the website.');
  const body = (await res.json().catch(() => ({}))) as LogsResponse;
  if (!res.ok || !body.id || !ID_RE.test(body.id)) throw new Error(`The Mycelium server could not check the key (error ${res.status}).`);
  return body.id;
}

/**
 * Whether the server has anything for this ID: a lookup in the last 24 hours, Block known trackers, an Allow exception
 * or a block list. The server accepts every well-formed key, so a mistyped or wrong key looks like an empty ID.
 */
export async function keyHasData(config: CaptureConfig, opts: Opts = {}): Promise<boolean> {
  const res = await call('/logs?since=-24h&limit=1', { headers: { Authorization: `Bearer ${config.apiKey.trim()}` } }, opts);
  if (res.status === 401) throw new Error('The Mycelium server did not accept this recovery key. Copy it again on the website.');
  const body = (await res.json().catch(() => ({}))) as LogsResponse;
  if (!res.ok) throw new Error(`The Mycelium server could not check the key (error ${res.status}).`);
  if ((body.data?.length ?? 0) > 0) return true;
  const shield = await fetchShield(config, opts);
  if (shield.on || shield.allow.length > 0) return true;
  return (await fetchMyceliumBlocked(config, opts)).length > 0;
}

/** 'active': this device sends its lookups to this ID. 'inactive': it uses another DNS profile or none. 'unknown': no answer. */
export type ProfileCheck = 'active' | 'inactive' | 'unknown';

const PROBE_TRIES = 4;
const PROBE_GAP_MS = 1_500;
const PROBE_MS = 5_000;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Which DNS profile this device uses: looks up a new random name under the server's host (it does not exist, so the
 * request fails on purpose) and checks whether that lookup reached this ID's log. Takes up to about 10 s.
 */
export async function checkMyceliumProfile(config: CaptureConfig, opts: Opts & { gapMs?: number } = {}): Promise<ProfileCheck> {
  const { fetchImpl = fetch, base = MYCELIUM_SERVER, gapMs = PROBE_GAP_MS } = opts;
  const host = serverHost(base);
  if (!host) return 'unknown';
  const name = `p-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}.${host}`;
  const since = new Date(Date.now() - 5_000).toISOString();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), PROBE_MS);
  try {
    await fetchImpl(`https://${name}/`, { method: 'HEAD', signal: ctrl.signal });
  } catch {
    // expected: the name does not exist; only its lookup counts
  } finally {
    clearTimeout(timer);
  }
  for (let i = 0; i < PROBE_TRIES; i++) {
    try {
      if ((await readLogs(config, since, { fetchImpl, base }, 2)).some((e) => e.domain.toLowerCase() === name)) return 'active';
    } catch {
      return 'unknown';
    }
    if (i < PROBE_TRIES - 1) await sleep(gapMs);
  }
  return 'inactive';
}
