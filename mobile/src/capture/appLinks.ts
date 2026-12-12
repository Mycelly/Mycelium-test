// Domain -> app links. DNS never says which app made a lookup, so links come from three places:
// the App Privacy Report and the user (confirmed), or lookups that keep happening together (probable, a guess).
// Pure functions: they return new objects and never store or send anything (see appLinkStore.ts).
import type { Contact } from '../types';
import { matchTracker, normalizeDomain, TRACKER_CATEGORIES } from './trackers';

/** "Together" = within this time of a lookup that belongs to one known app. */
export const WINDOW_MS = 5_000;
/** Lookups of one domain within this time count as one moment (an app asks for the same name several times). */
export const MOMENT_MS = 60_000;
/** A guess is shown only after this many separate moments together with the app... */
export const MIN_TOGETHER = 4;
/** ...that are at least this share of all moments the domain was looked up. */
export const MIN_CONFIDENCE = 0.6;
const MAX_EVIDENCE = 2_000;

/** `seen` = all moments of the domain, `apps` = moments together with each app, `last` = last moment (ms). */
export interface Evidence { seen: number; last: number; apps: Record<string, number> }

export interface AppLinks {
  v: 1;
  /** domain -> app -> last time in a report (ISO). */
  report: Record<string, Record<string, string>>;
  /** domain -> app picked by the user. */
  user: Record<string, string>;
  evidence: Record<string, Evidence>;
  /** Lookups up to this time (ms) are already counted in `evidence`. */
  learnedUntil: number;
}

export const NO_LINKS: AppLinks = { v: 1, report: {}, user: {}, evidence: {}, learnedUntil: 0 };

export interface AppLink {
  app: string;
  from: 'user' | 'report' | 'timing';
  confirmed: boolean;
  /** Timing only: moments together / all moments of the domain. */
  together?: number;
  seen?: number;
}

const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

/** Every app linked to a domain. A guess appears only if there is no confirmed link at all. */
export function linksFor(links: AppLinks, domain: string): AppLink[] {
  const d = normalizeDomain(domain);
  const picked = has(links.user, d) ? links.user[d] : null;
  const out: AppLink[] = picked ? [{ app: picked, from: 'user', confirmed: true }] : [];
  if (has(links.report, d)) for (const app of Object.keys(links.report[d]).sort()) if (app !== picked) out.push({ app, from: 'report', confirmed: true });
  if (out.length) return out;
  const guess = has(links.evidence, d) ? bestGuess(links.evidence[d]) : null;
  return guess ? [guess] : [];
}

function bestGuess(e: Evidence): AppLink | null {
  const ranked = Object.entries(e.apps).sort((a, b) => b[1] - a[1]);
  const [top, second] = ranked;
  if (!top || top[1] < MIN_TOGETHER || top[1] / e.seen < MIN_CONFIDENCE) return null;
  if (second && second[1] === top[1]) return null; // two apps fit equally well: no guess
  return { app: top[0], from: 'timing', confirmed: false, together: top[1], seen: e.seen };
}

/** The one app a live lookup of this domain can be credited to: your pick, or the only linked app. */
function ownerOf(list: AppLink[]): AppLink | null {
  return list[0]?.from === 'user' ? list[0] : list.length === 1 ? list[0] : null;
}

/** Guesses rest on confirmed links. When those change, count again from the lookups still available. */
const relearn = (l: AppLinks): AppLinks => ({ ...l, evidence: {}, learnedUntil: 0 });

/** Adds every (app, domain) pair of an App Privacy Report. Never removes earlier pairs. */
export function addReport(links: AppLinks, contacts: Contact[]): { links: AppLinks; added: number } {
  const report = { ...links.report };
  const copied = new Set<string>();
  let added = 0;
  for (const c of contacts) {
    const d = normalizeDomain(c.domain);
    if (!c.app || !d) continue;
    if (!copied.has(d)) {
      report[d] = has(report, d) ? { ...report[d] } : {};
      copied.add(d);
    }
    const apps = report[d];
    if (!has(apps, c.app)) added++;
    if (!has(apps, c.app) || c.timestamp > apps[c.app]) apps[c.app] = c.timestamp;
  }
  return { links: added ? relearn({ ...links, report }) : { ...links, report }, added };
}

/** "This is from...": the user's choice, or null to remove it. */
export function setUserApp(links: AppLinks, domain: string, app: string | null): AppLinks {
  const d = normalizeDomain(domain);
  if (!d) return links;
  const user = { ...links.user };
  const before = has(user, d) ? user[d] : null;
  if (before === app) return links;
  if (app === null) delete user[d];
  else user[d] = app;
  const next = { ...links, user };
  if (before !== null) return relearn(next);
  const evidence = { ...links.evidence };
  delete evidence[d];
  return { ...next, evidence };
}

/**
 * Counts how often domains without a confirmed link are looked up together with a domain that belongs to exactly
 * one app. Domains shared by several apps prove nothing and are ignored. Each lookup is counted once, also when
 * the same 24 hours are loaded again. Give it only lookups of the phone the links belong to.
 */
export function learnFromTiming(links: AppLinks, contacts: Contact[]): AppLinks {
  const confirmed = new Map<string, string | null>(); // domain -> its app, '' = several apps, null = unknown
  const anchors: { ms: number; app: string }[] = [];
  const open: { ms: number; domain: string }[] = [];
  let newest = 0;
  for (const c of contacts) {
    const ms = Date.parse(c.timestamp);
    const domain = normalizeDomain(c.domain);
    if (Number.isNaN(ms) || !domain) continue;
    newest = Math.max(newest, ms);
    let app = confirmed.get(domain);
    if (app === undefined) {
      const list = linksFor(links, domain).filter((l) => l.confirmed);
      app = list.length ? ownerOf(list)?.app ?? '' : null;
      confirmed.set(domain, app);
    }
    if (app) anchors.push({ ms, app });
    else if (app === null) open.push({ ms, domain });
  }
  // The newest seconds wait for the next load: a lookup of the app may still follow.
  const until = newest - WINDOW_MS;
  if (!anchors.length || until <= links.learnedUntil) return links;
  anchors.sort((a, b) => a.ms - b.ms);
  open.sort((a, b) => a.ms - b.ms);

  const evidence = { ...links.evidence };
  let from = 0;
  for (const { ms, domain } of open) {
    if (ms <= links.learnedUntil || ms > until) continue;
    const old = has(evidence, domain) ? evidence[domain] : null;
    if (old && ms - old.last < MOMENT_MS) continue;
    while (from < anchors.length && anchors[from].ms < ms - WINDOW_MS) from++;
    const near = new Set<string>();
    for (let i = from; i < anchors.length && anchors[i].ms <= ms + WINDOW_MS; i++) near.add(anchors[i].app);
    const apps = { ...old?.apps };
    for (const app of near) apps[app] = (has(apps, app) ? apps[app] : 0) + 1;
    evidence[domain] = { seen: (old?.seen ?? 0) + 1, last: ms, apps };
  }
  const all = Object.entries(evidence);
  const kept = all.length > MAX_EVIDENCE ? Object.fromEntries(all.sort((a, b) => b[1].last - a[1].last).slice(0, MAX_EVIDENCE)) : evidence;
  return { ...links, evidence: kept, learnedUntil: until };
}

export interface AppDomain {
  domain: string;
  company: string;
  category: string;
  link: AppLink;
  /** Report time, or a live lookup when only this app is linked to the domain. null = not seen yet. */
  lastSeen: string | null;
  /** Other apps with a confirmed link to the same domain. */
  alsoUsedBy: number;
}
export interface AppEntry {
  app: string;
  /** Tracker companies with at least one confirmed domain. */
  confirmed: string[];
  /** Tracker companies known only from guesses. */
  probable: string[];
  domains: AppDomain[];
  /** Linked domains that are not on the tracker list. */
  otherDomains: number;
  lastSeen: string | null;
}
export interface UnknownDomain { domain: string; company: string; category: string; hits: number; lastSeen: string }
export interface AppsView { apps: AppEntry[]; unknown: UnknownDomain[]; unknownLookups: number }

const trackerOf = (domain: string) => {
  const m = matchTracker(domain);
  return m && TRACKER_CATEGORIES.has(m.category) ? m : null;
};
const later = (a: string | null, b: string | null) => (!a ? b : !b ? a : a > b ? a : b);

/** The Apps tab: apps with most tracker companies first, and tracker lookups no app is known for. */
export function appsView(links: AppLinks, contacts: Contact[]): AppsView {
  const live = new Map<string, { hits: number; last: string; company: string | null; category: string | null }>();
  for (const c of contacts) {
    const d = normalizeDomain(c.domain);
    const l = live.get(d);
    if (!l) live.set(d, { hits: 1, last: c.timestamp, company: c.company, category: c.category });
    else {
      l.hits++;
      if (c.timestamp > l.last) l.last = c.timestamp;
    }
  }

  const apps = new Map<string, AppEntry>();
  const linked = new Set<string>();
  for (const domain of new Set([...Object.keys(links.user), ...Object.keys(links.report), ...Object.keys(links.evidence)])) {
    const list = linksFor(links, domain);
    if (!list.length) continue;
    linked.add(domain);
    const tracker = trackerOf(domain);
    const owner = ownerOf(list);
    for (const link of list) {
      const e = apps.get(link.app) ?? { app: link.app, confirmed: [], probable: [], domains: [], otherDomains: 0, lastSeen: null };
      apps.set(link.app, e);
      const inReport = has(links.report, domain) && has(links.report[domain], link.app) ? links.report[domain][link.app] : null;
      const lastSeen = later(inReport, owner === link ? live.get(domain)?.last ?? null : null);
      e.lastSeen = later(e.lastSeen, lastSeen);
      if (!tracker) { e.otherDomains++; continue; }
      e.domains.push({ domain, company: tracker.company, category: tracker.category, link, lastSeen, alsoUsedBy: list.length - 1 });
    }
  }
  for (const e of apps.values()) {
    e.domains.sort((a, b) => a.company.localeCompare(b.company) || Number(b.link.confirmed) - Number(a.link.confirmed) || a.domain.localeCompare(b.domain));
    e.confirmed = [...new Set(e.domains.filter((d) => d.link.confirmed).map((d) => d.company))];
    e.probable = [...new Set(e.domains.map((d) => d.company))].filter((c) => !e.confirmed.includes(c));
  }

  const unknown: UnknownDomain[] = [];
  for (const [domain, l] of live) if (l.company && l.category && !linked.has(domain)) unknown.push({ domain, company: l.company, category: l.category, hits: l.hits, lastSeen: l.last });
  unknown.sort((a, b) => b.hits - a.hits || a.domain.localeCompare(b.domain));

  const total = (e: AppEntry) => e.confirmed.length + e.probable.length;
  return {
    apps: [...apps.values()].sort((a, b) => total(b) - total(a) || b.confirmed.length - a.confirmed.length || (b.lastSeen ?? '').localeCompare(a.lastSeen ?? '') || a.app.localeCompare(b.app)),
    unknown,
    unknownLookups: unknown.reduce((n, u) => n + u.hits, 0),
  };
}
