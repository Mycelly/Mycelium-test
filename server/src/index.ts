// Mycelium DNS: DNS-over-HTTPS forwarder that remembers (time, domain) for 24 h per id. No IPs are read or stored.
import {
  addAllow, addBlock, ALLOW_MAX, BLOCK_MAX, clearShield, cleanDomain, covers, getShield, isBlocked, listBlocks, removeAllow, removeBlock, setShield,
} from './blocks.ts';
import { b64urlDecode, BLOCK_TTL, blockedAnswer, canAnswer, capTtls, flattenCname, parseQuestion, type Question, servfail, TRACKER_TTL } from './dns.ts';
import { type D1, deriveId, ID_RE, newSecret, PAGE_MAX, parseSince, purge, readPage, SECRET_RE, store } from './logs.ts';
import { installPage, mobileconfig } from './profile.ts';
import { isTracker } from './trackers.ts';

export interface Env {
  DB: D1;
  UPSTREAM: string;
}
interface Ctx {
  waitUntil(p: Promise<unknown>): void;
}

const DNS_TYPE = 'application/dns-message';
const SVCB = 64;
const HTTPS = 65;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const text = (body: string, status: number) => new Response(body, { status, headers: { 'content-type': 'text/plain' } });

/** Longest wait for the upstream resolver (both tries together). Changed only by tests. */
export const timing = { upstreamMs: 5_000 };

/**
 * Body up to `max` bytes, or null (too big, not readable, or `signal` aborted first). Stops reading as soon as it
 * is too big.
 */
async function readCapped(
  body: ReadableStream<Uint8Array> | null,
  length: string | null,
  max: number,
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer> | null> {
  if (Number(length ?? 0) > max) {
    void body?.cancel().catch(() => undefined);
    return null;
  }
  const reader = body?.getReader();
  if (!reader) return new Uint8Array(0);
  const aborted =
    signal &&
    new Promise<never>((_, reject) => {
      if (signal.aborted) reject(signal.reason);
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  aborted?.catch(() => undefined);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await (aborted ? Promise.race([reader.read(), aborted]) : reader.read());
      if (done) break;
      size += value.length;
      if (size > max) throw new RangeError('too big');
      chunks.push(value);
    }
  } catch {
    void reader.cancel().catch(() => undefined);
    return null;
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** Upstream answer, or null. Retries once on a network error or 5xx; 4xx (a bad query) is passed on. */
async function forward(url: string, init: RequestInit, signal: AbortSignal): Promise<Response | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, { ...init, signal });
      if (res.status < 500) return res;
      await res.body?.cancel().catch(() => undefined);
    } catch {
      if (signal.aborted) return null;
    }
  }
  return null;
}

async function dnsQuery(req: Request, env: Env, ctx: Ctx, id: string): Promise<Response> {
  let wire: Uint8Array | null;
  let upstreamInit: RequestInit;
  let upstreamUrl = env.UPSTREAM;
  if (req.method === 'GET') {
    // RFC 8484 says no "=" padding; some clients add it and the upstream refuses it.
    const dns = new URL(req.url).searchParams.get('dns')?.replace(/=+$/, '');
    if (!dns) return text('missing dns parameter', 400);
    upstreamUrl += `?dns=${encodeURIComponent(dns)}`;
    upstreamInit = { method: 'GET', headers: { accept: DNS_TYPE } };
    wire = b64urlDecode(dns);
  } else if (req.method === 'POST') {
    const body = await readCapped(req.body, req.headers.get('content-length'), 65535);
    if (!body || body.length === 0) return text('bad body', 400);
    upstreamInit = { method: 'POST', headers: { accept: DNS_TYPE, 'content-type': DNS_TYPE }, body };
    wire = body;
  } else {
    return text('method not allowed', 405);
  }

  let q: Question | null = null;
  try {
    q = wire ? parseQuestion(wire) : null;
  } catch {
    // forward undecodable queries as they are
  }
  // Upstream starts at once; the block check runs alongside it and never fails the answer.
  const signal = AbortSignal.timeout(timing.upstreamMs);
  const upstream = forward(upstreamUrl, upstreamInit, signal);
  const answerable = !!wire && !!q && canAnswer(wire, q);
  let blocked = false;
  if (wire && q && answerable && !covers(new URL(req.url).hostname, q.name)) {
    try {
      blocked = await isBlocked(env.DB, id, q.name, (p) => ctx.waitUntil(p), isTracker(q.name));
    } catch {
      blocked = false;
    }
  }

  // Logging must never block or break DNS.
  try {
    if (q) ctx.waitUntil(store(env.DB, id, Math.floor(Date.now() / 1000), q.name, blocked).catch(() => undefined));
  } catch {
    // ignore
  }

  // Tracker HTTPS/SVCB records name a target (graph.facebook.com -> star.fallback.c10r.facebook.com) that Safari
  // then looks up instead of this name, past Block and Undo. "No records" makes it ask for this name's A/AAAA.
  const svcb = !!q && answerable && (q.type === HTTPS || q.type === SVCB) && isTracker(q.name);
  if ((blocked || svcb) && wire && q) {
    ctx.waitUntil(upstream.then((r) => r?.body?.cancel()).catch(() => undefined));
    return new Response(blockedAnswer(wire, q), { headers: { 'content-type': DNS_TYPE, 'cache-control': `max-age=${BLOCK_TTL}` } });
  }

  const up = await upstream;
  const fail = () =>
    wire && q && answerable ? new Response(servfail(wire, q), { headers: { 'content-type': DNS_TYPE, 'cache-control': 'no-store' } }) : text('upstream unreachable', 502);
  if (!up) return fail();
  const headers = new Headers({ 'content-type': up.headers.get('content-type') ?? DNS_TYPE });
  const cc = up.headers.get('cache-control');
  if (cc) headers.set('cache-control', cc);

  // Tracker names: TTLs cut to TRACKER_TTL, so the phone asks again soon and a block or unblock reaches it.
  if (answerable && q && up.status === 200 && isTracker(q.name)) {
    const body = await readCapped(up.body, up.headers.get('content-length'), 65535, signal);
    if (!body) return fail();
    // No CNAME chain for tracker names: the phone must ask for this name again, not for the target behind it.
    const capped = capTtls(flattenCname(body) ?? body, TRACKER_TTL);
    if (!capped) return new Response(body, { status: up.status, headers });
    const upAge = /max-age=(\d+)/i.exec(cc ?? '')?.[1];
    headers.set('cache-control', `max-age=${Math.min(TRACKER_TTL, capped.minTtl ?? TRACKER_TTL, upAge === undefined ? TRACKER_TTL : Number(upAge))}`);
    return new Response(capped.msg, { status: up.status, headers });
  }
  return new Response(up.body, { status: up.status, headers });
}

/** The id the secret in `Authorization: Bearer` belongs to, or null. */
async function authId(req: Request): Promise<string | null> {
  const secret = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  return SECRET_RE.test(secret) ? deriveId(secret) : null;
}

/** Small JSON request body, or null. */
async function jsonBody(req: Request): Promise<Record<string, unknown> | null> {
  const raw = await readCapped(req.body, req.headers.get('content-length'), 4096);
  try {
    const v: unknown = raw ? JSON.parse(new TextDecoder().decode(raw)) : null;
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** A domain from a URL path segment, or null. */
function pathDomain(path: string): string | null {
  try {
    return cleanDomain(decodeURIComponent(path));
  } catch {
    return null;
  }
}

/** GET /blocks, POST /blocks {domain}, DELETE /blocks/<domain>. Subdomains are covered. */
async function blocks(req: Request, env: Env, path: string | undefined): Promise<Response> {
  const id = await authId(req);
  if (!id) return json({ error: 'unauthorized' }, 401);
  try {
    if (req.method === 'GET' && path === undefined) return json({ id, data: await listBlocks(env.DB, id) });
    if (req.method === 'POST' && path === undefined) {
      const domain = cleanDomain((await jsonBody(req))?.domain);
      if (!domain) return json({ error: 'bad domain' }, 400);
      // Blocking our own host (or a parent like workers.dev) would cut the phone off from this server.
      if (covers(domain, new URL(req.url).hostname)) return json({ error: 'own server' }, 409);
      if ((await addBlock(env.DB, id, domain)) === 'full') return json({ error: 'list full', limit: BLOCK_MAX }, 409);
      return json({ id, domain });
    }
    if (req.method === 'DELETE' && path !== undefined) {
      const domain = pathDomain(path);
      if (!domain) return json({ error: 'bad domain' }, 400);
      await removeBlock(env.DB, id, domain);
      return json({ id, domain });
    }
  } catch {
    return json({ error: 'storage unavailable' }, 503);
  }
  return json({ error: 'method not allowed' }, 405);
}

/**
 * Shield: refuse every tracker name from its first lookup. GET /shield, PUT /shield {on}, DELETE /shield (off + no
 * exceptions), POST /shield/allow {domain}, DELETE /shield/allow/<domain>.
 */
async function shield(req: Request, env: Env, parts: string[]): Promise<Response> {
  const id = await authId(req);
  if (!id) return json({ error: 'unauthorized' }, 401);
  const [sub, path, extra] = parts;
  try {
    if (sub === undefined) {
      if (req.method === 'GET') return json({ id, ...(await getShield(env.DB, id)) });
      if (req.method === 'PUT') {
        const on = (await jsonBody(req))?.on;
        if (typeof on !== 'boolean') return json({ error: 'bad body' }, 400);
        await setShield(env.DB, id, on);
        return json({ id, on });
      }
      if (req.method === 'DELETE') {
        await clearShield(env.DB, id);
        return json({ id, on: false, allow: [] });
      }
    }
    if (sub === 'allow' && extra === undefined) {
      if (req.method === 'POST' && path === undefined) {
        const domain = cleanDomain((await jsonBody(req))?.domain);
        if (!domain) return json({ error: 'bad domain' }, 400);
        if ((await addAllow(env.DB, id, domain)) === 'full') return json({ error: 'allow list full', limit: ALLOW_MAX }, 409);
        return json({ id, domain });
      }
      if (req.method === 'DELETE' && path !== undefined) {
        const domain = pathDomain(path);
        if (!domain) return json({ error: 'bad domain' }, 400);
        await removeAllow(env.DB, id, domain);
        return json({ id, domain });
      }
    }
  } catch {
    return json({ error: 'storage unavailable' }, 503);
  }
  return sub === undefined || sub === 'allow' ? json({ error: 'method not allowed' }, 405) : text('not found', 404);
}

async function logs(req: Request, env: Env): Promise<Response> {
  const id = await authId(req);
  if (!id) return json({ error: 'unauthorized' }, 401);
  const q = new URL(req.url).searchParams;
  const since = parseSince(q.get('since'), Math.floor(Date.now() / 1000));
  if (since === null) return json({ error: 'bad since' }, 400);
  try {
    const page = await readPage(env.DB, id, since, q.get('cursor'), Number(q.get('limit') ?? PAGE_MAX));
    return json({ id, ...page });
  } catch (e) {
    if (e instanceof RangeError) return json({ error: 'bad cursor' }, 400);
    return json({ error: 'storage unavailable' }, 503);
  }
}

export default {
  async fetch(req: Request, env: Env, ctx: Ctx): Promise<Response> {
    const url = new URL(req.url);
    const [, head, id, extra] = url.pathname.split('/');
    if (head === 'dns-query' && id && ID_RE.test(id) && extra === undefined) return dnsQuery(req, env, ctx, id);
    if (head === 'profile' && id && ID_RE.test(id) && extra === undefined && req.method === 'GET') {
      return new Response(await mobileconfig(url.origin, id), {
        headers: { 'content-type': 'application/x-apple-aspen-config', 'content-disposition': 'attachment; filename="mycelium-dns.mobileconfig"' },
      });
    }
    if (head === 'install' && id && ID_RE.test(id) && extra === undefined && req.method === 'GET') {
      return new Response(installPage(id), {
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
          'referrer-policy': 'no-referrer',
          'x-content-type-options': 'nosniff',
        },
      });
    }
    if (url.pathname === '/new' && req.method === 'POST') return json(await newSecret());
    if (url.pathname === '/logs' && req.method === 'GET') return logs(req, env);
    if (head === 'blocks' && extra === undefined) return blocks(req, env, id || undefined);
    if (head === 'shield') return shield(req, env, url.pathname.split('/').slice(2));
    if (url.pathname === '/') return text('Mycelium DNS. See the Mycelium app.', 200);
    return text('not found', 404);
  },

  async scheduled(_controller: unknown, env: Env): Promise<void> {
    await purge(env.DB, Math.floor(Date.now() / 1000));
  },
};
