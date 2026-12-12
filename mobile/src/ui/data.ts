import { type CaptureSource, captureNotice, sourceName } from '../capture';
import type { CaptureConfig, CompanySummary, Contact, Summary } from '../types';

/** `error` on ready = a refresh failed; the older data is still shown. */
export type DataState =
  | { kind: 'ready'; demo: boolean; summary: Summary; contacts: Contact[]; error?: string; /** Whose lookups these are (live, one device). */ config?: CaptureConfig }
  | { kind: 'loading' }
  | { kind: 'empty' }
  | { kind: 'error'; message: string }
  | { kind: 'needs-setup' };

export interface DomainRow { domain: string; hits: number; lastSeen: string | null; blocked: boolean }

export function domainRows(company: CompanySummary, contacts: Contact[]): DomainRow[] {
  return company.domains.map((domain) => {
    const own = contacts.filter((c) => c.domain === domain);
    const last = own.reduce<Contact | null>((a, c) => (!a || c.timestamp > a.timestamp ? c : a), null);
    return { domain, hits: own.length, lastSeen: last?.timestamp ?? null, blocked: last?.status === 'blocked' };
  });
}

/** Tracker lookups grouped by each lookup's own category. */
export function byCategory(contacts: Contact[]): { category: string; hits: number }[] {
  const m = new Map<string, number>();
  for (const c of contacts) if (c.company && c.category) m.set(c.category, (m.get(c.category) ?? 0) + 1);
  return [...m].map(([category, hits]) => ({ category, hits })).sort((a, b) => b.hits - a.hits);
}

export function categoryLabel(c: string): string {
  return c ? c[0].toUpperCase() + c.slice(1) : 'Unknown';
}

const blurbs: Record<string, string> = {
  analytics: 'Measures how you use apps: screens opened, taps, crashes and how long you stay.',
  ads: 'Serves and measures ads, and builds a profile of you to target them.',
  social: 'Social network code inside apps. It can tell the network which apps you use.',
  fingerprinting: 'Tries to recognise your device across apps without asking.',
};
export const categoryBlurb = (c: string) => blurbs[c] ?? 'Known tracking company.';

export function timeAgo(iso: string, now = Date.now()): string {
  const min = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

export function shortAgo(iso: string, now = Date.now()): string {
  const min = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (min < 60) return `${min}m`;
  const h = Math.round(min / 60);
  return h < 24 ? `${h}h` : `${Math.round(h / 24)}d`;
}

/** Who receives the lookups for this source; a general line before live capture is set up. */
export function noticeFor(src: CaptureSource | null): string {
  return src ? captureNotice(src) : 'Monitoring sends your domain lookups to the Mycelium server or to NextDNS. Nothing is sent until you start monitoring.';
}

/** "the Mycelium server" -> "The Mycelium server" */
export const sourceTitle = (src: CaptureSource) => {
  const n = sourceName(src);
  return n[0].toUpperCase() + n.slice(1);
};

/** Tracker lookups per hour for the 24 hours before `endMs`, oldest first (index 23 = the last hour). */
export function trackerHours(contacts: Contact[], endMs: number): number[] {
  const out = new Array<number>(24).fill(0);
  for (const c of contacts) {
    if (!c.company) continue;
    const h = Math.floor((endMs - Date.parse(c.timestamp)) / 3_600_000);
    if (h >= 0 && h < 24) out[23 - h]++;
  }
  return out;
}

export function greeting(d = new Date()): string {
  const h = d.getHours();
  return h >= 5 && h < 12 ? 'Good morning' : h >= 12 && h < 18 ? 'Good afternoon' : 'Good evening';
}

/** Quiet reload on focus / foreground: only live data, only if the last load started at least `minMs` ago. */
export const RELOAD_MIN_MS = 30_000;
export function shouldReload(lastLoadMs: number | null, nowMs: number, demo: boolean, minMs = RELOAD_MIN_MS): boolean {
  if (demo) return false;
  return lastLoadMs === null || nowMs - lastLoadMs >= minMs;
}
