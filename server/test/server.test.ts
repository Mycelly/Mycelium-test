// Real SQLite (node:sqlite) behind a D1-shaped wrapper, fake upstream. No network.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

import { CACHE_MS, CHECK_MS } from '../src/blocks.ts';
import { b64urlDecode, BLOCK_TTL, capTtls, flattenCname, questionName, TRACKER_TTL } from '../src/dns.ts';
import worker, { type Env, timing } from '../src/index.ts';
import { type D1, deriveId, parseSince, readPage, store } from '../src/logs.ts';
import { INSTALL_STEPS } from '../src/profile.ts';
import { isTracker } from '../src/trackers.ts';
// The website's block list code (no DOM), tested against the real Worker at the end of this file.
import * as web from '../public/lib.js';

function fakeD1(): D1 & { sql: DatabaseSync } {
  const sql = new DatabaseSync(':memory:');
  sql.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  return {
    sql,
    prepare(q: string) {
      let vals: unknown[] = [];
      const s = {
        bind(...v: unknown[]) {
          vals = v;
          return s;
        },
        async run() {
          return sql.prepare(q).run(...(vals as never[]));
        },
        async all<T>() {
          return { results: sql.prepare(q).all(...(vals as never[])) as T[] };
        },
      };
      return s;
    },
  };
}

const brokenD1: D1 = {
  prepare() {
    throw new Error('D1 down');
  },
};

function query(name: string, type = 1, opt = false): Uint8Array {
  const parts = name.split('.').flatMap((l) => [l.length, ...[...l].map((c) => c.charCodeAt(0))]);
  const edns = opt ? [0, 0, 41, 0x10, 0, 0, 0, 0, 0, 0, 0] : [];
  return new Uint8Array([0x12, 0x34, 1, 0, 0, 1, 0, 0, 0, 0, 0, opt ? 1 : 0, ...parts, 0, type >> 8, type & 255, 0, 1, ...edns]);
}
const b64url = (b: Uint8Array) => Buffer.from(b).toString('base64url');

type Upstream = (url: string, init: RequestInit) => Promise<Response>;
const okUpstream: Upstream = async () =>
  new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'application/dns-message', 'cache-control': 'max-age=60' } });

function harness(db: D1, upstream: Upstream = okUpstream) {
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => void pending.push(p) };
  const env: Env = { DB: db, UPSTREAM: 'https://upstream.test/dns-query' };
  const upstreamCalls: string[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    upstreamCalls.push(url);
    return upstream(url, init);
  }) as typeof fetch;
  const call = async (path: string, init?: RequestInit) => {
    const res = await worker.fetch(new Request(`https://dns.test${path}`, init), env, ctx);
    await Promise.allSettled(pending);
    return res;
  };
  return { call, upstreamCalls };
}

test('questionName reads the first question, lowercase', () => {
  assert.equal(questionName(query('WWW.Example.COM')), 'www.example.com');
  assert.equal(questionName(new Uint8Array([1, 2, 3])), null);
  assert.equal(b64urlDecode('***'), null);
});

test('parseSince: ISO, relative, never older than 24 h', () => {
  const now = 1_800_000_000;
  assert.equal(parseSince('-10m', now), now - 600);
  assert.equal(parseSince('-48h', now), now - 86400);
  assert.equal(parseSince(null, now), now - 86400);
  assert.equal(parseSince(new Date((now - 30) * 1000).toISOString(), now), now - 30);
  assert.equal(parseSince('yesterday', now), null);
});

test('GET and POST are answered and stored as time + domain only', async () => {
  const db = fakeD1();
  const { secret, id } = (await (await harness(db).call('/new', { method: 'POST' })).json()) as { secret: string; id: string };
  assert.equal(id, await deriveId(secret));
  const h = harness(db);
  const get = await h.call(`/dns-query/${id}?dns=${b64url(query('ads.tracker.test'))}`);
  assert.equal(get.status, 200);
  assert.equal(get.headers.get('content-type'), 'application/dns-message');
  assert.deepEqual([...new Uint8Array(await get.arrayBuffer())], [1, 2, 3]);
  const post = await h.call(`/dns-query/${id}`, { method: 'POST', headers: { 'content-type': 'application/dns-message' }, body: query('cdn.example.test') });
  assert.equal(post.status, 200);
  // Same name again in the same second (A + AAAA + HTTPS): still one row.
  await h.call(`/dns-query/${id}?dns=${b64url(query('ads.tracker.test'))}`);

  const rows = db.sql.prepare('SELECT * FROM lookups').all() as Record<string, unknown>[];
  assert.equal(rows.length, 2);
  assert.deepEqual(Object.keys(rows[0]).sort(), ['blocked', 'domain', 'id', 'ts']);

  const logs = await h.call('/logs?since=-1h', { headers: { authorization: `Bearer ${secret}` } });
  const body = (await logs.json()) as { id: string; data: { domain: string }[] };
  assert.equal(body.id, id);
  assert.deepEqual(body.data.map((d) => d.domain).sort(), ['ads.tracker.test', 'cdn.example.test']);
});

test('DNS still answers when storing or decoding fails', async () => {
  const h = harness(brokenD1);
  const id = await deriveId('x'.repeat(43));
  const ok = await h.call(`/dns-query/${id}?dns=${b64url(query('example.test'))}`);
  assert.equal(ok.status, 200);
  const garbage = await h.call(`/dns-query/${id}?dns=AAAA`);
  assert.equal(garbage.status, 200);
  const post = await h.call(`/dns-query/${id}`, { method: 'POST', body: new Uint8Array([9, 9, 9]) });
  assert.equal(post.status, 200);
  assert.equal(h.upstreamCalls.length, 3);
});

test('upstream down, failing or hanging: one retry, then a DNS SERVFAIL the phone understands', async () => {
  const id = await deriveId('u'.repeat(43));
  const db = fakeD1();
  const servfail = async (res: Response, label: string) => {
    assert.equal(res.status, 200, label);
    assert.equal(res.headers.get('content-type'), 'application/dns-message', label);
    const m = new Uint8Array(await res.arrayBuffer());
    assert.deepEqual([m[0], m[1]], [0x12, 0x34], label); // same query id
    assert.equal(m[2] & 0x80, 0x80, label); // QR
    assert.equal(m[3] & 15, 2, label); // SERVFAIL
    assert.equal((m[6] << 8) | m[7], 0, label);
  };
  const fails = harness(db, async () => {
    throw new TypeError('network');
  });
  await servfail(await fails.call(`/dns-query/${id}?dns=${b64url(query('a.test'))}`), 'throws');
  assert.equal(fails.upstreamCalls.length, 2);
  const post = await fails.call(`/dns-query/${id}`, { method: 'POST', body: query('b.test', 28, true) });
  await servfail(post, 'POST');
  // Not a DNS query we can read: nothing to put a SERVFAIL around.
  assert.equal((await fails.call(`/dns-query/${id}?dns=AAAA`)).status, 502);

  const five = harness(db, async () => new Response('busy', { status: 503 }));
  await servfail(await five.call(`/dns-query/${id}?dns=${b64url(query('a.test'))}`), '503');
  assert.equal(five.upstreamCalls.length, 2);

  let n = 0;
  const flaky = harness(db, async (url, init) => (n++ === 0 ? Promise.reject(new TypeError('reset')) : okUpstream(url, init)));
  assert.deepEqual([...new Uint8Array(await (await flaky.call(`/dns-query/${id}?dns=${b64url(query('a.test'))}`)).arrayBuffer())], [1, 2, 3]);

  // A 4xx from upstream (bad query) is passed on as before.
  const bad = harness(db, async () => new Response('bad', { status: 400 }));
  assert.equal((await bad.call(`/dns-query/${id}?dns=${b64url(query('a.test'))}`)).status, 400);

  const before = timing.upstreamMs;
  timing.upstreamMs = 100;
  try {
    const hang = harness(db, (_url, init) => new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(init.signal?.reason))));
    const t0 = performance.now();
    await servfail(await hang.call(`/dns-query/${id}?dns=${b64url(query('a.test'))}`), 'hangs');
    assert.ok(performance.now() - t0 < 1000);
    assert.equal(hang.upstreamCalls.length, 1); // no retry after the time is up
  } finally {
    timing.upstreamMs = before;
  }
  // Lookups are still stored while upstream is down.
  assert.ok((db.sql.prepare('SELECT count(*) AS n FROM lookups').get() as { n: number }).n >= 2);
});

test('odd queries: padded GET, oversized or empty POST, bad method, wrong paths', async () => {
  const db = fakeD1();
  const h = harness(db);
  const id = await deriveId('p'.repeat(43));
  const padded = Buffer.from(query('pad.test')).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
  assert.ok(padded.endsWith('='));
  assert.equal((await h.call(`/dns-query/${id}?dns=${padded}`)).status, 200);
  assert.ok(db.sql.prepare('SELECT 1 FROM lookups WHERE domain = ?').get('pad.test'));
  assert.ok(!h.upstreamCalls[0].includes('%3D'), 'padding is not forwarded');

  const big = new Uint8Array(70_000);
  assert.equal((await h.call(`/dns-query/${id}`, { method: 'POST', body: big })).status, 400);
  const stream = new ReadableStream({
    start(c) {
      for (let i = 0; i < 20; i++) c.enqueue(new Uint8Array(10_000));
      c.close();
    },
  });
  const chunked = await h.call(`/dns-query/${id}`, { method: 'POST', body: stream, duplex: 'half' } as RequestInit);
  assert.equal(chunked.status, 400);
  assert.equal((await h.call(`/dns-query/${id}`, { method: 'POST', body: new Uint8Array(0) })).status, 400);
  assert.equal((await h.call(`/dns-query/${id}`, { method: 'PUT', body: query('a.test') })).status, 405);
  assert.equal((await h.call(`/dns-query/${id}`)).status, 400);
  for (const p of [`/dns-query/${id}/`, `/dns-query/${id.toUpperCase()}`, '/dns-query/', `/dns-query/${id}x`]) assert.equal((await h.call(p)).status, 404, p);
  assert.equal(h.upstreamCalls.length, 1);

  const { secret } = await newId(h);
  const huge = JSON.stringify({ domain: 'a.test', pad: 'x'.repeat(10_000) });
  assert.equal((await h.call('/blocks', { method: 'POST', headers: auth(secret), body: huge })).status, 400);
  assert.equal((await h.call('/blocks', { method: 'POST', headers: auth(secret), body: '{not json' })).status, 400);
});

test('hourly purge deletes lookups older than 24 h only, and never the block list', async () => {
  const db = fakeD1();
  const now = Math.floor(Date.now() / 1000);
  const id = await deriveId('c'.repeat(43));
  for (const [age, d] of [[86_400 + 5, 'old.test'], [86_400 - 60, 'young.test'], [10, 'new.test']] as const) await store(db, id, now - age, d);
  db.sql.prepare('INSERT INTO blocks (id, domain) VALUES (?, ?)').run(id, 'kept.test');
  await worker.scheduled({}, { DB: db, UPSTREAM: '' });
  assert.deepEqual(db.sql.prepare('SELECT domain FROM lookups ORDER BY ts').all().map((r) => r.domain), ['young.test', 'new.test']);
  assert.deepEqual(db.sql.prepare('SELECT domain FROM blocks').all().map((r) => r.domain), ['kept.test']);
});

test('logs parameters: bad since or cursor is 400, limit is clamped, cursor pages on', async () => {
  const db = fakeD1();
  const h = harness(db);
  const { secret, id } = await newId(h);
  const now = Math.floor(Date.now() / 1000);
  for (let i = 0; i < 7; i++) await store(db, id, now - i, `d${i}.test`);
  const get = (q: string) => h.call(`/logs${q}`, { headers: auth(secret) });
  assert.equal((await get('?since=yesterday')).status, 400);
  for (const c of ['abc', '~x', '12x~a.test']) assert.equal((await get(`?cursor=${c}`)).status, 400, c);
  const first = (await (await get('?limit=5')).json()) as { data: { domain: string }[]; meta: { cursor: string } };
  assert.equal(first.data.length, 5);
  const rest = (await (await get(`?limit=5&cursor=${encodeURIComponent(first.meta.cursor)}`)).json()) as { data: unknown[]; meta: { cursor: null } };
  assert.equal(rest.data.length, 2);
  assert.equal(rest.meta.cursor, null);
  assert.equal(((await (await get('?limit=-3')).json()) as { data: unknown[] }).data.length, 1);
  assert.equal(((await (await get('?limit=0')).json()) as { data: unknown[] }).data.length, 7); // 0 = default
  assert.equal(((await (await get('?limit=junk')).json()) as { data: unknown[] }).data.length, 7);
  assert.equal(((await (await get(`?since=${new Date((now + 60) * 1000).toISOString()}`)).json()) as { data: unknown[] }).data.length, 0);
});

test('logs need the secret; the profile contains only the id', async () => {
  const h = harness(fakeD1());
  assert.equal((await h.call('/logs')).status, 401);
  const { secret, id } = (await (await h.call('/new', { method: 'POST' })).json()) as { secret: string; id: string };
  assert.equal((await h.call('/logs', { headers: { authorization: `Bearer ${id}` } })).status, 401);
  const p = await h.call(`/profile/${id}`);
  assert.equal(p.headers.get('content-type'), 'application/x-apple-aspen-config');
  const xml = await p.text();
  assert.ok(xml.includes(`https://dns.test/dns-query/${id}</string>`));
  assert.ok(xml.includes('com.apple.dnsSettings.managed'));
  assert.ok(!xml.includes(secret));
  assert.equal((await h.call('/profile/not-an-id')).status, 404);
});

const bytes = async (r: Response) => new Uint8Array(await r.arrayBuffer());
const rcode = (m: Uint8Array) => m[3] & 15;
const ancount = (m: Uint8Array) => (m[6] << 8) | m[7];
const auth = (secret: string) => ({ authorization: `Bearer ${secret}` });

async function newId(h: ReturnType<typeof harness>) {
  return (await (await h.call('/new', { method: 'POST' })).json()) as { secret: string; id: string };
}
const block = (h: ReturnType<typeof harness>, secret: string, domain: string) =>
  h.call('/blocks', { method: 'POST', headers: auth(secret), body: JSON.stringify({ domain }) });

test('blocked domain and subdomains: A 0.0.0.0, AAAA ::, HTTPS no records; others forwarded', async () => {
  const db = fakeD1();
  const h = harness(db);
  const { secret, id } = await newId(h);
  assert.equal((await block(h, secret, 'Tracker.Test.')).status, 200);
  const dns = (name: string, type = 1, opt = false) => h.call(`/dns-query/${id}?dns=${b64url(query(name, type, opt))}`);

  assert.equal(BLOCK_TTL, 2);
  const res = await dns('ads.tracker.test');
  assert.equal(res.headers.get('cache-control'), 'max-age=2');
  const a = await bytes(res);
  assert.deepEqual([a[0], a[1]], [0x12, 0x34]);
  assert.equal(a[2] & 0x80, 0x80); // QR
  assert.equal(rcode(a), 0);
  assert.equal(ancount(a), 1);
  assert.deepEqual([...a.slice(-4)], [0, 0, 0, 0]);
  const ttlAt = a.length - 4 - 2 - 4;
  assert.equal(new DataView(a.buffer).getUint32(ttlAt), 2);

  const aaaa = await bytes(await dns('tracker.test', 28, true));
  assert.equal(ancount(aaaa), 1);
  assert.equal((aaaa[10] << 8) | aaaa[11], 1); // OPT echoed
  assert.deepEqual([...aaaa.slice(-11 - 16, -11)], new Array(16).fill(0));

  const https = await bytes(await dns('x.ads.tracker.test', 65));
  assert.equal(rcode(https), 0);
  assert.equal(ancount(https), 0);
  // "No records" with an SOA (TTL and minimum 2 s), so the phone does not keep the negative answer longer.
  assert.equal((https[8] << 8) | https[9], 1);
  const soa = new DataView(https.buffer);
  const soaAt = https.length - 34; // ptr 2, type 2, class 2, ttl 4, rdlength 2, rdata 22 (no OPT here)
  assert.deepEqual([https[soaAt], https[soaAt + 1], soa.getUint16(soaAt + 2), soa.getUint32(soaAt + 6), soa.getUint16(soaAt + 10)], [0xc0, 0x0c, 6, 2, 22]);
  assert.equal(soa.getUint32(https.length - 4), 2, 'SOA minimum');
  assert.deepEqual(capTtls(https, 100)?.minTtl, 2, 'a valid DNS message');

  assert.equal(h.upstreamCalls.length, 3); // started in parallel, answer not used
  for (const name of ['nottracker.test', 'test', 'tracker.test.evil']) {
    assert.deepEqual([...(await bytes(await dns(name)))], [1, 2, 3], name);
  }
  // Another id is not affected.
  const other = await deriveId('z'.repeat(43));
  assert.deepEqual([...(await bytes(await h.call(`/dns-query/${other}?dns=${b64url(query('ads.tracker.test'))}`)))], [1, 2, 3]);

  const logs = (await (await h.call('/logs?since=-1h', { headers: auth(secret) })).json()) as { data: { domain: string; status: string }[] };
  const status = Object.fromEntries(logs.data.map((d) => [d.domain, d.status]));
  assert.equal(status['ads.tracker.test'], 'blocked');
  assert.equal(status['x.ads.tracker.test'], 'blocked');
  assert.equal(status['nottracker.test'], 'default');
});

test('a lookup blocked later in the same second marks the row blocked', async () => {
  const db = fakeD1();
  const id = await deriveId('w'.repeat(43));
  await store(db, id, 100, 'a.test');
  await store(db, id, 100, 'a.test', true);
  await store(db, id, 100, 'a.test');
  await store(db, id, 101, 'b.test', true);
  assert.deepEqual(db.sql.prepare('SELECT ts, domain, blocked FROM lookups ORDER BY ts').all().map((r) => ({ ...r })), [
    { ts: 100, domain: 'a.test', blocked: 1 },
    { ts: 101, domain: 'b.test', blocked: 1 },
  ]);
});

test('block list needs the secret; add, list, remove; unblock applies at once', async () => {
  const db = fakeD1();
  const h = harness(db);
  const { secret, id } = await newId(h);
  assert.equal((await h.call('/blocks')).status, 401);
  assert.equal((await h.call('/blocks', { method: 'POST', headers: auth(id), body: '{"domain":"a.test"}' })).status, 401);
  assert.equal((await h.call('/blocks/a.test', { method: 'DELETE' })).status, 401);

  await block(h, secret, 'b.test');
  await block(h, secret, 'a.test');
  await block(h, secret, 'a.test');
  const list = (await (await h.call('/blocks', { headers: auth(secret) })).json()) as { id: string; data: string[] };
  assert.deepEqual(list, { id, data: ['a.test', 'b.test'] });

  const dns = () => h.call(`/dns-query/${id}?dns=${b64url(query('www.a.test'))}`);
  assert.equal(ancount(await bytes(await dns())), 1);
  assert.equal((await h.call('/blocks/a.test', { method: 'DELETE', headers: auth(secret) })).status, 200);
  assert.deepEqual([...(await bytes(await dns()))], [1, 2, 3]);
  assert.deepEqual(((await (await h.call('/blocks', { headers: auth(secret) })).json()) as { data: string[] }).data, ['b.test']);

  for (const bad of ['', 'com', 'a..test', 'a test.com', 'x'.repeat(64) + '.test', 42]) {
    const r = await h.call('/blocks', { method: 'POST', headers: auth(secret), body: JSON.stringify({ domain: bad }) });
    assert.equal(r.status, 400, String(bad));
  }
  assert.equal((await h.call('/blocks/%E0%A4%A', { method: 'DELETE', headers: auth(secret) })).status, 400);
});

test('block list limit: 500 domains, then 409 list full; re-adding one already listed is fine', async () => {
  const db = fakeD1();
  const h = harness(db);
  const { secret, id } = await newId(h);
  const ins = db.sql.prepare('INSERT INTO blocks (id, domain) VALUES (?, ?)');
  for (let i = 0; i < 499; i++) ins.run(id, `d${i}.test`);
  assert.equal((await block(h, secret, 'last.test')).status, 200);
  const full = await block(h, secret, 'one-more.test');
  assert.equal(full.status, 409);
  assert.deepEqual(await full.json(), { error: 'list full', limit: 500 });
  // Unblocking makes room again; other ids are not limited by this one.
  assert.equal((await h.call('/blocks/d0.test', { method: 'DELETE', headers: auth(secret) })).status, 200);
  assert.equal((await block(h, secret, 'one-more.test')).status, 200);
  const other = await newId(h);
  assert.equal((await block(h, other.secret, 'a.test')).status, 200);
});

test('the server never blocks its own domain', async () => {
  const db = fakeD1();
  const h = harness(db);
  const { secret, id } = await newId(h);
  for (const d of ['dns.test', 'DNS.test.']) assert.equal((await block(h, secret, d)).status, 409, d);
  assert.equal((await harness(db).call('/blocks', { method: 'POST', headers: auth(secret), body: '{"domain":"workers.dev"}' })).status, 200);
  const own = await worker.fetch(
    new Request('https://mycelium-dns.example.workers.dev/blocks', { method: 'POST', headers: auth(secret), body: '{"domain":"workers.dev"}' }),
    { DB: db, UPSTREAM: 'https://upstream.test/dns-query' },
    { waitUntil() {} },
  );
  assert.equal(own.status, 409); // a parent of the server's host
  // Even if such a row got in somehow, lookups of the server's own name are forwarded.
  db.sql.prepare('INSERT INTO blocks (id, domain) VALUES (?, ?)').run(id, 'dns.test');
  const res = await h.call(`/dns-query/${id}?dns=${b64url(query('dns.test'))}`);
  assert.deepEqual([...(await bytes(res))], [1, 2, 3]);
  // A subdomain of something else is still blockable.
  assert.equal((await block(h, secret, 'other.test')).status, 200);
});

test('database down or slow: DNS answered normally, little added delay, block list errors are 503', async () => {
  const h = harness(brokenD1);
  const { secret, id } = await newId(h);
  const ok = await h.call(`/dns-query/${id}?dns=${b64url(query('ads.tracker.test'))}`);
  assert.deepEqual([...(await bytes(ok))], [1, 2, 3]);
  assert.equal((await h.call('/blocks', { headers: auth(secret) })).status, 503);
  assert.equal((await block(h, secret, 'a.test')).status, 503);

  const hang: D1 = {
    prepare: () => {
      const s = { bind: () => s, run: () => new Promise(() => undefined), all: () => new Promise(() => undefined) };
      return s as never;
    },
  };
  const slowId = await deriveId('s'.repeat(43));
  const env: Env = { DB: hang, UPSTREAM: 'https://upstream.test/dns-query' };
  const t0 = performance.now();
  const res = await worker.fetch(new Request(`https://dns.test/dns-query/${slowId}?dns=${b64url(query('a.test'))}`), env, { waitUntil() {} });
  const first = performance.now() - t0;
  assert.deepEqual([...(await bytes(res))], [1, 2, 3]);
  assert.ok(first < 600, `first ${first} ms`);
  // While that read still hangs, the next lookups do not wait again.
  const t1 = performance.now();
  await worker.fetch(new Request(`https://dns.test/dns-query/${slowId}?dns=${b64url(query('b.test'))}`), env, { waitUntil() {} });
  assert.ok(performance.now() - t1 < 100);
});

test('slow D1 with no cached list: a blocked tracker waits up to 1500 ms and is blocked; other names wait 250 ms', async () => {
  const db = fakeD1();
  const slowBy = (ms: number): D1 => ({
    prepare(q: string) {
      const inner = db.prepare(q);
      if (!q.startsWith('SELECT domain FROM blocks')) return inner;
      const s = { bind: (...v: unknown[]) => (inner.bind(...v), s), run: () => inner.run(), all: async <T,>() => {
        const r = await inner.all<T>();
        await new Promise((ok) => setTimeout(ok, ms));
        return r;
      } };
      return s as never;
    },
  });
  const h = harness(db);
  const ask = async (d: D1, id: string, name: string) => {
    const env: Env = { DB: d, UPSTREAM: 'https://upstream.test/dns-query' };
    const t0 = performance.now();
    const res = await worker.fetch(new Request(`https://dns.test/dns-query/${id}?dns=${b64url(query(name))}`), env, { waitUntil() {} });
    return { n: ancount(await bytes(res)), ms: performance.now() - t0 };
  };
  // Tracker, read takes 800 ms: waited for and blocked.
  const a = await newId(h);
  await block(h, a.secret, 'doubleclick.net');
  const t = await ask(slowBy(800), a.id, 'ad.doubleclick.net');
  assert.equal(t.n, 1, 'blocked answer');
  assert.ok(t.ms >= 700 && t.ms < 1400, `tracker ${t.ms} ms`);
  // Once a list is cached, tracker lookups do not wait (within CHECK_MS)...
  const cached = await ask(slowBy(3000), a.id, 'ad.doubleclick.net');
  assert.equal(cached.n, 1);
  assert.ok(cached.ms < 300, `cached ${cached.ms} ms`);
  // Not a tracker, same slow read: answered after ~250 ms as before.
  const b = await newId(h);
  await block(h, b.secret, 'other.test');
  const o = await ask(slowBy(800), b.id, 'x.other.test');
  assert.deepEqual(o.n, 0);
  assert.ok(o.ms < 600, `other ${o.ms} ms`);
  // Tracker, read takes 3 s: gives up after ~1500 ms (DNS still answers).
  const c = await newId(h);
  await block(h, c.secret, 'doubleclick.net');
  const late = await ask(slowBy(3000), c.id, 'ad.doubleclick.net');
  assert.equal(late.n, 0);
  assert.ok(late.ms >= 1400 && late.ms < 2000, `hung tracker ${late.ms} ms`);
  // ...and after CHECK_MS a slow check waits only WAIT_MS, then answers from the cached list.
  const later = await ask(slowBy(3000), a.id, 'ad.doubleclick.net');
  assert.equal(later.n, 1);
  assert.ok(later.ms >= 200 && later.ms < 600, `cached, slow check ${later.ms} ms`);
});

test('block list read once per check window, not per lookup', async () => {
  const db = fakeD1();
  let reads = 0;
  const counting: D1 = {
    prepare(q: string) {
      if (q.startsWith('SELECT domain FROM blocks')) reads++;
      return db.prepare(q);
    },
  };
  const h = harness(counting);
  const { secret, id } = await newId(h);
  await block(h, secret, 'tracker.test');
  for (let i = 0; i < 20; i++) await h.call(`/dns-query/${id}?dns=${b64url(query(`n${i}.example.test`))}`);
  assert.equal(reads, 1);
});

test('a block list read that never finishes is retried later, not trusted forever', async (t) => {
  const db = fakeD1();
  let reads = 0;
  const firstHangs: D1 = {
    prepare(q: string) {
      if (q.startsWith('SELECT domain FROM blocks') && reads++ === 0) {
        const s = { bind: () => s, run: () => new Promise(() => undefined), all: () => new Promise(() => undefined) };
        return s as never;
      }
      return db.prepare(q);
    },
  };
  const h = harness(firstHangs);
  const { secret, id } = await newId(harness(db));
  await block(harness(db), secret, 'stuck.test');
  const ask = async () => ancount(await bytes(await h.call(`/dns-query/${id}?dns=${b64url(query('x.stuck.test'))}`)));
  // The hanging read: answered normally after at most WAIT_MS. Pending promises are not awaited here.
  const env: Env = { DB: firstHangs, UPSTREAM: 'https://upstream.test/dns-query' };
  const first = await worker.fetch(new Request(`https://dns.test/dns-query/${id}?dns=${b64url(query('x.stuck.test'))}`), env, { waitUntil() {} });
  assert.deepEqual([...(await bytes(first))], [1, 2, 3]);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  t.mock.timers.tick(11_000);
  assert.equal(await ask(), 1); // a new read was started and it blocks
  assert.equal(reads, 2);
});

test('a change made while a read is in flight is not overwritten by that older read', async () => {
  const db = fakeD1();
  let release: () => void = () => undefined;
  let slow = true;
  const gated: D1 = {
    prepare(q: string) {
      const inner = db.prepare(q);
      if (!q.startsWith('SELECT domain FROM blocks') || !slow) return inner;
      slow = false;
      // Reads the list now (empty), hands it over only when released.
      const s = { bind: (...v: unknown[]) => (inner.bind(...v), s), run: () => inner.run(), all: async <T,>() => {
        const r = await inner.all<T>();
        await new Promise<void>((ok) => (release = ok));
        return r;
      } };
      return s as never;
    },
  };
  const env: Env = { DB: gated, UPSTREAM: 'https://upstream.test/dns-query' };
  const h = harness(gated);
  const { secret, id } = await newId(h);
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => void pending.push(p) };
  // Lookup starts a read of the (still empty) list, which stays in flight.
  await worker.fetch(new Request(`https://dns.test/dns-query/${id}?dns=${b64url(query('a.late.test'))}`), env, ctx);
  assert.equal((await block(h, secret, 'late.test')).status, 200);
  release();
  await Promise.allSettled(pending);
  assert.equal(ancount(await bytes(await h.call(`/dns-query/${id}?dns=${b64url(query('a.late.test'))}`))), 1);
});

test('migration: a database from before blocking keeps its rows and works', async () => {
  const sql = new DatabaseSync(':memory:');
  sql.exec('CREATE TABLE lookups (id TEXT NOT NULL, ts INTEGER NOT NULL, domain TEXT NOT NULL, PRIMARY KEY (id, ts, domain)) WITHOUT ROWID;');
  const now = Math.floor(Date.now() / 1000);
  const id = await deriveId('m'.repeat(43));
  sql.prepare('INSERT INTO lookups (id, ts, domain) VALUES (?, ?, ?)').run(id, now - 5, 'old.example.test');
  sql.exec(readFileSync(new URL('../migrations/0001_blocking.sql', import.meta.url), 'utf8'));
  // The old Worker's insert still works after the migration (rollback is safe).
  sql.prepare('INSERT OR IGNORE INTO lookups (id, ts, domain) VALUES (?, ?, ?)').run(id, now - 4, 'older-worker.test');
  const page = await readPage({ prepare: (q) => wrap(sql, q) }, id, now - 60, null, 10);
  assert.deepEqual(page.data.map((d) => [d.domain, d.status]), [['older-worker.test', 'default'], ['old.example.test', 'default']]);
});

function wrap(sql: DatabaseSync, q: string) {
  let vals: unknown[] = [];
  const s = {
    bind(...v: unknown[]) {
      vals = v;
      return s;
    },
    run: async () => sql.prepare(q).run(...(vals as never[])),
    all: async <T>() => ({ results: sql.prepare(q).all(...(vals as never[])) as T[] }),
  };
  return s;
}

test('10,000 rows: paginated newest first, complete, fast pages', async () => {
  const db = fakeD1();
  const now = Math.floor(Date.now() / 1000);
  const id = await deriveId('y'.repeat(43));
  const ins = db.sql.prepare('INSERT INTO lookups (id, ts, domain) VALUES (?, ?, ?)');
  db.sql.exec('BEGIN');
  // 5 domains per second (ties) over 2,000 seconds, plus another id and expired rows that must not appear.
  for (let i = 0; i < 10_000; i++) ins.run(id, now - Math.floor(i / 5), `d${i % 5}.s${Math.floor(i / 5)}.test`);
  for (let i = 0; i < 500; i++) ins.run('other' + 'a'.repeat(19), now - i, `x${i}.test`);
  for (let i = 0; i < 500; i++) ins.run(id, now - 90_000 - i, `old${i}.test`);
  db.sql.exec('COMMIT');

  const seen: { timestamp: string; domain: string }[] = [];
  let cursor: string | null = null;
  let pages = 0;
  let slowest = 0;
  do {
    const t0 = performance.now();
    const page = await readPage(db, id, now - 86400, cursor, 1000);
    JSON.stringify(page);
    slowest = Math.max(slowest, performance.now() - t0);
    seen.push(...page.data);
    cursor = page.meta.cursor;
    pages++;
  } while (cursor);

  assert.equal(seen.length, 10_000);
  assert.equal(pages, 10);
  assert.equal(new Set(seen.map((r) => r.timestamp + r.domain)).size, 10_000);
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i - 1].timestamp >= seen[i].timestamp);
  assert.ok(!seen.some((r) => r.domain.startsWith('old') || r.domain.startsWith('x')));
  console.log(`slowest page: ${slowest.toFixed(1)} ms (node:sqlite, includes JSON)`);
});

// --- Short TTLs for tracker names ---

const DNS = 'application/dns-message';
const labels = (n: string) => n.split('.').flatMap((l) => [l.length, ...[...l].map((c) => c.charCodeAt(0))]);
const fqdn = (n: string) => [...labels(n), 0];
const ptr = (at: number) => [0xc0 | (at >> 8), at & 255];
const u32 = (v: number) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
type RR = { name: number[]; type: number; ttl: number; data: number[]; cls?: number };
const rr = ({ name, type, ttl, data, cls = 1 }: RR) => [...name, type >> 8, type & 255, cls >> 8, cls & 255, ...u32(ttl), data.length >> 8, data.length & 255, ...data];
/** Upstream-style answer to query(qname, qtype): question at offset 12. */
const answer = (qname: string, qtype: number, an: RR[], ns: RR[] = [], ar: RR[] = [], rcode = 0) =>
  new Uint8Array([0x12, 0x34, 0x81, 0x80 | rcode, 0, 1, 0, an.length, 0, ns.length, 0, ar.length, ...fqdn(qname), qtype >> 8, qtype & 255, 0, 1, ...[...an, ...ns, ...ar].flatMap(rr)]);
/** OPT: class = UDP size, "TTL" = extended rcode, version and the DO flag (0x8000). Must never change. */
const OPT_RR: RR = { name: [0], type: 41, cls: 1232, ttl: 0x8000, data: [] };

// www.doubleclick.net -> CNAME cname1.doubleclick.net (compressed) -> CNAME edge.cdn.test -> A, plus OPT.
// Offsets: question name at 12 ("doubleclick" at 16), first CNAME's data at 49, second's at 70.
const chain = (cap = Infinity) =>
  answer(
    'www.doubleclick.net',
    1,
    [
      { name: ptr(12), type: 5, ttl: Math.min(300, cap), data: [...labels('cname1'), ...ptr(16)] },
      { name: ptr(49), type: 5, ttl: Math.min(600, cap), data: fqdn('edge.cdn.test') },
      { name: ptr(70), type: 1, ttl: Math.min(30, cap), data: [192, 0, 2, 1] },
    ],
    [],
    [OPT_RR],
  );

test('capTtls: A, AAAA, CNAME chain, HTTPS, SOA and SOA minimum capped; OPT untouched; names kept', () => {
  assert.deepEqual(capTtls(chain(), 10), { msg: chain(10), minTtl: 10 });
  const aaaa = (cap = Infinity) => answer('doubleclick.net', 28, [{ name: ptr(12), type: 28, ttl: Math.min(3600, cap), data: [0x20, 1, 0x0d, 0xb8, ...new Array(12).fill(0)] }], [], [OPT_RR]);
  assert.deepEqual(capTtls(aaaa(), 10), { msg: aaaa(10), minTtl: 10 });
  // HTTPS: priority 1, target ".", alpn h2, ipv4hint. The record data is not touched.
  const httpsData = [0, 1, 0, 0, 1, 0, 3, 2, 104, 50, 0, 4, 0, 4, 192, 0, 2, 1];
  const https = (cap = Infinity) => answer('www.doubleclick.net', 65, [{ name: ptr(12), type: 65, ttl: Math.min(300, cap), data: httpsData }]);
  assert.deepEqual(capTtls(https(), 10), { msg: https(10), minTtl: 10 });
  // NXDOMAIN: SOA in authority; its TTL and its MINIMUM field (the negative-answer TTL) are both capped.
  const soaData = (cap = Infinity) => [...labels('ns1'), ...ptr(17), ...labels('admin'), ...ptr(17), ...u32(1), ...u32(7200), ...u32(3600), ...u32(1209600), ...u32(Math.min(900, cap))];
  const nx = (cap = Infinity) => answer('nope.doubleclick.net', 1, [], [{ name: ptr(17), type: 6, ttl: Math.min(1800, cap), data: soaData(cap) }], [OPT_RR], 3);
  assert.deepEqual(capTtls(nx(), 10), { msg: nx(10), minTtl: 10 });
  assert.deepEqual(capTtls(nx(), 2), { msg: nx(2), minTtl: 2 });
  // Already short TTLs stay; the lowest one is reported.
  const low = answer('doubleclick.net', 1, [{ name: ptr(12), type: 1, ttl: 4, data: [192, 0, 2, 9] }]);
  assert.deepEqual(capTtls(low, 10), { msg: low, minTtl: 4 });
  // Only OPT: no record TTL.
  assert.equal(capTtls(answer('doubleclick.net', 65, [], [], [OPT_RR]), 10)?.minTtl, null);
  // The input is never changed.
  const input = chain();
  capTtls(input, 10);
  assert.deepEqual(input, chain());
});

/** chain() as the phone gets it: one A record under the asked name, TTL = lowest in the chain, OPT kept. */
const flat = (ttl: number) => answer('www.doubleclick.net', 1, [{ name: ptr(12), type: 1, ttl, data: [192, 0, 2, 1] }], [], [OPT_RR]);

test('flattenCname: the CNAME chain is removed, the target name never reaches the phone', () => {
  assert.deepEqual(flattenCname(chain()), flat(30));
  assert.ok(!Buffer.from(flattenCname(chain())!).includes(Buffer.from('cdn')), 'target name gone');
  // graph.facebook.com HTTPS: CNAME + two HTTPS records; both kept, renamed, lowest TTL.
  const httpsData = [0, 1, 0, 0, 1, 0, 3, 2, 104, 50];
  const https = answer('graph.facebook.com', 65, [
    { name: ptr(12), type: 5, ttl: 962, data: fqdn('star.fallback.c10r.facebook.com') },
    { name: ptr(44), type: 65, ttl: 4562, data: httpsData },
    { name: ptr(44), type: 65, ttl: 4562, data: [0, 2, ...httpsData.slice(2)] },
  ]);
  assert.deepEqual(flattenCname(https), answer('graph.facebook.com', 65, [
    { name: ptr(12), type: 65, ttl: 962, data: httpsData },
    { name: ptr(12), type: 65, ttl: 962, data: [0, 2, ...httpsData.slice(2)] },
  ]));
  // Left alone: no CNAME, CNAME with nothing of the asked type, NXDOMAIN, an unknown record type, damaged input.
  assert.equal(flattenCname(answer('doubleclick.net', 1, [{ name: ptr(12), type: 1, ttl: 9, data: [192, 0, 2, 9] }])), null);
  assert.equal(flattenCname(answer('x.doubleclick.net', 1, [{ name: ptr(12), type: 5, ttl: 9, data: fqdn('edge.cdn.test') }])), null);
  assert.equal(flattenCname(answer('x.doubleclick.net', 1, [{ name: ptr(12), type: 5, ttl: 9, data: fqdn('edge.cdn.test') }], [], [], 3)), null);
  assert.equal(flattenCname(answer('x.doubleclick.net', 1, [{ name: ptr(12), type: 5, ttl: 9, data: fqdn('a.test') }, { name: ptr(12), type: 46, ttl: 9, data: [1, 2] }])), null);
  const full = chain();
  for (let n = 0; n < full.length; n++) assert.equal(flattenCname(full.subarray(0, n)), null, `first ${n} bytes`);
  // The result is a valid message capTtls can read.
  assert.deepEqual(capTtls(flat(30), 2), { msg: flat(2), minTtl: 2 });
});

test('capTtls: truncated, padded or odd input is refused (null), never half rewritten', () => {
  const full = chain();
  for (let n = 0; n < full.length; n++) assert.equal(capTtls(full.subarray(0, n), 10), null, `first ${n} bytes`);
  assert.equal(capTtls(new Uint8Array([...full, 0]), 10), null, 'trailing byte');
  const asQuery = full.slice();
  asQuery[2] &= 0x7f;
  assert.equal(capTtls(asQuery, 10), null, 'a query, not a response');
  const badLabel = full.slice();
  badLabel[37] = 0x40; // first answer name: reserved label type
  assert.equal(capTtls(badLabel, 10), null, 'reserved label type');
  const moreRecords = full.slice();
  moreRecords[7] = 9; // says 9 answers, has 3
  assert.equal(capTtls(moreRecords, 10), null, 'counts do not match');
});

test('tracker names: upstream TTLs cut to 2 s with max-age to match; other names passed on exactly', async () => {
  assert.equal(TRACKER_TTL, 2);
  const id = await deriveId('t'.repeat(43));
  const up = (body: Uint8Array, cc = 'max-age=300') => async () => new Response(body.slice(), { headers: { 'content-type': DNS, 'cache-control': cc } });
  const h = harness(fakeD1(), up(chain()));
  for (const how of ['GET', 'POST']) {
    const r =
      how === 'GET'
        ? await h.call(`/dns-query/${id}?dns=${b64url(query('WWW.DoubleClick.net'))}`)
        : await h.call(`/dns-query/${id}`, { method: 'POST', headers: { 'content-type': DNS }, body: query('www.doubleclick.net') });
    assert.equal(r.status, 200, how);
    assert.equal(r.headers.get('content-type'), DNS, how);
    assert.equal(r.headers.get('cache-control'), 'max-age=2', how);
    assert.deepEqual(await bytes(r), flat(2), how);
  }
  const other = await h.call(`/dns-query/${id}?dns=${b64url(query('www.example.test'))}`);
  assert.equal(other.headers.get('cache-control'), 'max-age=300');
  assert.deepEqual(await bytes(other), chain());

  const low = answer('app-measurement.com', 1, [{ name: ptr(12), type: 1, ttl: 1, data: [192, 0, 2, 9] }]);
  const r1 = await harness(fakeD1(), up(low)).call(`/dns-query/${id}?dns=${b64url(query('app-measurement.com'))}`);
  assert.equal(r1.headers.get('cache-control'), 'max-age=1');
  // Upstream max-age lower than every TTL wins.
  const r0 = await harness(fakeD1(), up(chain(), 'max-age=0')).call(`/dns-query/${id}?dns=${b64url(query('www.doubleclick.net'))}`);
  assert.equal(r0.headers.get('cache-control'), 'max-age=0');

  // Not parseable for a tracker name: upstream bytes and cache-control unchanged. A 4xx is passed on as before.
  const odd = await harness(fakeD1(), up(new Uint8Array([1, 2, 3]), 'max-age=60')).call(`/dns-query/${id}?dns=${b64url(query('doubleclick.net'))}`);
  assert.equal(odd.headers.get('cache-control'), 'max-age=60');
  assert.deepEqual([...(await bytes(odd))], [1, 2, 3]);
  const bad = harness(fakeD1(), async () => new Response('bad', { status: 400 }));
  assert.equal((await bad.call(`/dns-query/${id}?dns=${b64url(query('doubleclick.net'))}`)).status, 400);
});

test('tracker HTTPS/SVCB lookups get "no records" even when allowed, so Safari never learns the target name', async () => {
  const id = await deriveId('h'.repeat(43));
  const target = answer('graph.facebook.com', 65, [{ name: ptr(12), type: 65, ttl: 300, data: [0, 1, ...fqdn('star.fallback.c10r.facebook.com'), 0, 1, 0, 3, 2, 104, 50] }]);
  const h = harness(fakeD1(), async () => new Response(target.slice(), { headers: { 'content-type': DNS, 'cache-control': 'max-age=300' } }));
  for (const type of [64, 65]) {
    const r = await h.call(`/dns-query/${id}?dns=${b64url(query('graph.facebook.com', type))}`);
    assert.equal(r.headers.get('cache-control'), 'max-age=2');
    const m = await bytes(r);
    assert.equal(rcode(m), 0);
    assert.equal(ancount(m), 0);
    assert.ok(!Buffer.from(m).includes(Buffer.from('fallback')), `type ${type}: target name not passed on`);
  }
  // Not a tracker: passed on as is.
  const other = await bytes(await h.call(`/dns-query/${id}?dns=${b64url(query('www.example.test', 65))}`));
  assert.deepEqual(other, target);
});

test('non-tracker answers are streamed; tracker answers are read whole first', async () => {
  const id = await deriveId('v'.repeat(43));
  const full = chain();
  let release = () => undefined as void;
  const h = harness(fakeD1(), async () => {
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(full.slice(0, 20));
        release = () => {
          c.enqueue(full.slice(20));
          c.close();
        };
      },
    });
    return new Response(body, { headers: { 'content-type': DNS } });
  });
  const streamed = await h.call(`/dns-query/${id}?dns=${b64url(query('www.example.test'))}`); // returns while the body is open
  release();
  assert.deepEqual(await bytes(streamed), full);

  let done = false;
  const tracker = h.call(`/dns-query/${id}?dns=${b64url(query('www.doubleclick.net'))}`).then((r) => ((done = true), r));
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(done, false);
  release();
  assert.deepEqual(await bytes(await tracker), flat(2));
});

test('tracker answer body fails, is too big or never ends: DNS SERVFAIL, no hang', async () => {
  const id = await deriveId('f'.repeat(43));
  const db = fakeD1();
  const servfail = async (h: ReturnType<typeof harness>, label: string) => {
    const t0 = performance.now();
    const res = await h.call(`/dns-query/${id}?dns=${b64url(query('www.doubleclick.net'))}`);
    assert.equal(res.status, 200, label);
    assert.equal(res.headers.get('content-type'), DNS, label);
    assert.equal(res.headers.get('cache-control'), 'no-store', label);
    const m = await bytes(res);
    assert.deepEqual([m[0], m[1], m[3] & 15, ancount(m)], [0x12, 0x34, 2, 0], label);
    return performance.now() - t0;
  };
  const streamOf = (start: (c: ReadableStreamDefaultController<Uint8Array>) => void) => async () =>
    new Response(new ReadableStream<Uint8Array>({ start }), { headers: { 'content-type': DNS } });

  await servfail(harness(db, streamOf((c) => (c.enqueue(new Uint8Array([0x12])), c.error(new Error('reset'))))), 'body error');
  await servfail(
    harness(db, streamOf((c) => {
      for (let i = 0; i < 7; i++) c.enqueue(new Uint8Array(10_000));
      c.close();
    })),
    '70,000 bytes streamed',
  );
  await servfail(harness(db, async () => new Response(new Uint8Array(12), { headers: { 'content-type': DNS, 'content-length': '70000' } })), 'content-length too big');
  const before = timing.upstreamMs;
  timing.upstreamMs = 100;
  try {
    const ms = await servfail(harness(db, streamOf((c) => c.enqueue(new Uint8Array([0x12, 0x34])))), 'body never ends');
    assert.ok(ms < 1000, `${ms} ms`);
  } finally {
    timing.upstreamMs = before;
  }
});

test('tracker list: same file and matching as the app', () => {
  const read = (p: string) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8')) as Record<string, unknown>;
  const list = read('../public/trackers.json');
  assert.deepEqual(list, read('../../mobile/src/capture/trackers.json'), 'run: cp mobile/src/capture/trackers.json server/public/trackers.json');
  for (const d of Object.keys(list)) assert.ok(isTracker(d) && isTracker(`x.y.${d}`) && isTracker(`${d.toUpperCase()}.`), d);
  for (const d of ['example.test', 'doubleclick.net.example.test', 'notdoubleclick.net', 'net', '']) assert.equal(isTracker(d), false, d);
});

// --- Block list: stale copy when a read fails or is slow ---

function flakyD1() {
  const db = fakeD1();
  const state = { mode: 'ok' as 'ok' | 'fail' | 'hang', reads: 0 };
  const d1: D1 = {
    prepare(q: string) {
      if (!q.startsWith('SELECT domain FROM blocks')) return db.prepare(q);
      state.reads++;
      if (state.mode === 'fail') throw new Error('D1 down');
      if (state.mode === 'hang') {
        const s = { bind: () => s, run: () => new Promise(() => undefined), all: () => new Promise(() => undefined) };
        return s as never;
      }
      return db.prepare(q);
    },
  };
  return { db, d1, state };
}

test('stale list: a failed or slow refresh answers from the last good list; a change elsewhere applies after the next read', async (t) => {
  const { db, d1, state } = flakyD1();
  const h = harness(d1);
  const { secret, id } = await newId(h);
  await block(h, secret, 'stale.test');
  const env: Env = { DB: d1, UPSTREAM: 'https://upstream.test/dns-query' };
  // Pending promises are not awaited: a hanging read would never settle.
  const ask = async (name: string) => {
    const t0 = performance.now();
    const res = await worker.fetch(new Request(`https://dns.test/dns-query/${id}?dns=${b64url(query(name))}`), env, { waitUntil() {} });
    return { blocked: ancount(await bytes(res)) === 1, ms: performance.now() - t0 };
  };
  assert.equal((await ask('x.stale.test')).blocked, true);
  assert.equal(state.reads, 1);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });

  t.mock.timers.tick(6_000); // older than CACHE_MS (5 s)
  state.mode = 'fail';
  assert.equal((await ask('x.stale.test')).blocked, true, 'failed read: last good list, not an empty one');
  assert.equal(state.reads, 2);

  t.mock.timers.tick(11_000); // after the retry pause
  state.mode = 'hang';
  const slow = await ask('x.stale.test');
  assert.equal(slow.blocked, true, 'slow read: last good list after WAIT_MS');
  assert.ok(slow.ms < 600, `${slow.ms} ms`);
  assert.equal(state.reads, 3);
  t.mock.timers.tick(1_000);
  const next = await ask('x.stale.test');
  assert.ok(next.blocked && next.ms < 100, `no second wait while that read hangs (${next.ms} ms)`);

  // Changed through another isolate (rows changed directly): applies once the next read finishes.
  db.sql.prepare('DELETE FROM blocks WHERE id = ?').run(id);
  db.sql.prepare('INSERT INTO blocks (id, domain) VALUES (?, ?)').run(id, 'other.test');
  state.mode = 'ok';
  t.mock.timers.tick(10_000); // the hanging read is replaced
  assert.equal((await ask('x.stale.test')).blocked, false);
  assert.equal((await ask('a.other.test')).blocked, true);
  assert.equal(state.reads, 4);
});

test('a block or unblock made here applies at once, even when the next read fails', async () => {
  const { d1, state } = flakyD1();
  const h = harness(d1);
  const { secret, id } = await newId(h);
  await block(h, secret, 'gone.test');
  await block(h, secret, 'kept.test');
  const blocked = async (name: string) => ancount(await bytes(await h.call(`/dns-query/${id}?dns=${b64url(query(name))}`))) === 1;
  assert.equal(await blocked('x.gone.test'), true);
  state.mode = 'fail';
  assert.equal((await h.call('/blocks/gone.test', { method: 'DELETE', headers: auth(secret) })).status, 200);
  assert.equal(await blocked('x.gone.test'), false);
  assert.equal(await blocked('x.kept.test'), true);
  assert.equal((await block(h, secret, 'new.test')).status, 200);
  assert.equal(await blocked('x.new.test'), true);
  assert.equal(await blocked('x.kept.test'), true);
  assert.ok(state.reads >= 3);
});

test('a change made in another isolate applies within CHECK_MS: one version row is read, the whole list only when it changed', async (t) => {
  assert.equal(CHECK_MS, 1_000);
  const db = fakeD1();
  const reads = { version: 0, full: 0 };
  const d1: D1 = {
    prepare(q: string) {
      if (q === 'SELECT domain FROM blocks WHERE id = ?1') reads.full++;
      else if (q.startsWith('SELECT domain FROM blocks') && q.includes("'~v:'")) reads.version++;
      return db.prepare(q);
    },
  };
  const h = harness(d1);
  const { secret, id } = await newId(h);
  await (await h.call('/shield', { method: 'PUT', headers: auth(secret), body: JSON.stringify({ on: true }) })).json();
  const blocked = async (name: string) => ancount(await bytes(await h.call(`/dns-query/${id}?dns=${b64url(query(name))}`))) === 1;
  // Another isolate's write: the row, then a new version row (what addAllow etc. do there).
  const elsewhere = (sql: string, domain: string) => {
    db.sql.prepare(sql).run(id, domain);
    db.sql.prepare("DELETE FROM blocks WHERE id = ? AND domain LIKE '~v:%'").run(id);
    db.sql.prepare('INSERT INTO blocks (id, domain) VALUES (?, ?)').run(id, `~v:${Math.random()}`);
  };
  // Every change leaves exactly one version row; none of the APIs show it.
  assert.equal((db.sql.prepare("SELECT count(*) AS n FROM blocks WHERE domain LIKE '~v:%'").get() as { n: number }).n, 1);
  assert.deepEqual(((await (await h.call('/shield', { headers: auth(secret) })).json()) as { allow: string[] }).allow, []);
  assert.deepEqual(((await (await h.call('/blocks', { headers: auth(secret) })).json()) as { data: string[] }).data, []);

  assert.equal(await blocked('graph.facebook.com'), true);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const full = reads.full;

  // Allow made elsewhere: let through after the next check.
  elsewhere('INSERT INTO blocks (id, domain) VALUES (?, ?)', '~allow:graph.facebook.com');
  assert.equal(await blocked('graph.facebook.com'), true, 'still inside CHECK_MS');
  t.mock.timers.tick(CHECK_MS + 1);
  assert.equal(await blocked('graph.facebook.com'), false, 'Allow applies at the next check');
  assert.equal(reads.full, full + 1);

  // Undo elsewhere: refused again after the next check.
  elsewhere('DELETE FROM blocks WHERE id = ? AND domain = ?', '~allow:graph.facebook.com');
  t.mock.timers.tick(CHECK_MS + 1);
  assert.equal(await blocked('graph.facebook.com'), true, 'Undo applies at the next check');
  assert.equal(reads.full, full + 2);

  // Nothing changed: only the one-row version check, no full read.
  const v = reads.version;
  for (let i = 0; i < 5; i++) {
    t.mock.timers.tick(CHECK_MS + 1);
    assert.equal(await blocked('graph.facebook.com'), true);
  }
  assert.equal(reads.full, full + 2);
  assert.equal(reads.version, v + 5);

  // Two version rows (two changes at the same moment): still one version, no full read per check.
  db.sql.prepare('INSERT INTO blocks (id, domain) VALUES (?, ?)').run(id, '~v:0');
  t.mock.timers.tick(CHECK_MS + 1);
  await blocked('graph.facebook.com');
  t.mock.timers.tick(CHECK_MS + 1);
  await blocked('graph.facebook.com');
  assert.equal(reads.full, full + 3);

  // A row changed without a new version (should not happen): still seen within CACHE_MS, by the full read.
  db.sql.prepare('INSERT INTO blocks (id, domain) VALUES (?, ?)').run(id, '~allow:facebook.com');
  t.mock.timers.tick(CACHE_MS);
  assert.equal(await blocked('graph.facebook.com'), false);

  // Forget: nothing is left for this id, not even a version row; lookups are answered normally.
  t.mock.timers.reset();
  assert.equal((await h.call('/shield', { method: 'DELETE', headers: auth(secret) })).status, 200);
  assert.equal((db.sql.prepare('SELECT count(*) AS n FROM blocks WHERE id = ?').get(id) as { n: number }).n, 0);
  assert.equal(await blocked('graph.facebook.com'), false);
});

// --- Install page ---

test('install page: id only, the steps in order, light + dark, no external assets, no-store', async () => {
  const h = harness(fakeD1());
  const { secret, id } = await newId(h);
  const r = await h.call(`/install/${id}`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.match(r.headers.get('content-security-policy') ?? '', /default-src 'none'/);
  const html = await r.text();
  assert.ok(html.startsWith('<!doctype html>'));
  assert.ok(html.includes(`<a class="button" href="/profile/${id}">Download profile</a>`));
  assert.ok(html.includes(`Mycelium DNS · ${id.slice(0, 4)}`));
  assert.ok(html.includes('prefers-color-scheme: dark'));
  assert.ok(html.includes('<span class="red">"Not Signed"</span> in red is expected'));
  let at = 0;
  for (const s of INSTALL_STEPS) {
    const i = html.indexOf(`<li><span>${s}</span></li>`, at);
    assert.ok(i > at, s);
    at = i;
  }
  for (const word of ['Allow', 'Close', 'Settings', 'Profile Downloaded', 'Install', 'Return to Mycelium']) assert.ok(INSTALL_STEPS.join(' ').includes(word), word);
  assert.ok(!html.includes(secret));
  assert.doesNotMatch(html, /<script|<link|<img|<iframe|@import|url\(|src=|https?:/i);

  for (const p of ['/install/not-an-id', `/install/${id.toUpperCase()}`, `/install/${id}/x`, '/install/', `/install/${id}x`]) assert.equal((await h.call(p)).status, 404, p);
  assert.equal((await h.call(`/install/${id}`, { method: 'POST' })).status, 404);
  // The profile route is unchanged.
  const p = await h.call(`/profile/${id}`);
  assert.equal(p.headers.get('content-type'), 'application/x-apple-aspen-config');
  assert.ok((await p.text()).includes(`https://dns.test/dns-query/${id}</string>`));
});

// ---- Website (public/lib.js): block list against the real Worker ----

/** fetch for the website code: same-origin paths go to the Worker; every call is recorded. */
function viaWorker(h: ReturnType<typeof harness>, calls: { url: string; init?: RequestInit }[] = []) {
  return (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return h.call(url, init);
  }) as typeof fetch;
}
const contact = (domain: string, company: string | null, timestamp: string, hits = 1) => ({ domain, company, category: company ? 'ads' : null, timestamp, hits });

test('website: tracker domains of the last 24 h, most lookups first; a block on a parent covers subdomains', () => {
  const now = '2026-11-28T12:00:00.000Z';
  const since = '2026-11-27T12:00:00.000Z';
  const contacts = [
    contact('a.ads.test', 'Ads Co', now),
    contact('a.ads.test', 'Ads Co', now),
    contact('b.ads.test', 'Ads Co', now),
    contact('old.test', 'Old Co', '2026-11-27T11:59:59.000Z'),
    contact('clean.test', null, now),
    contact('x.track.test', 'Track Co', now, 3),
  ];
  const ds = web.trackerDomains(contacts, new Set(['ads.test']), since);
  assert.deepEqual(ds.map((d: { domain: string; hits: number; blockedBy: string | null }) => [d.domain, d.hits, d.blockedBy]), [
    ['x.track.test', 3, null],
    ['a.ads.test', 2, 'ads.test'],
    ['b.ads.test', 1, 'ads.test'],
  ]);
  assert.equal(web.coveredBy('ads.test', new Set(['ads.test'])), 'ads.test');
  assert.equal(web.coveredBy('notads.test', new Set(['ads.test'])), null);
  assert.equal(web.onList('deep.a.ads.test', new Set(['ads.test'])), true);

  // Block all: only domains not blocked yet, cut to the room left on the 500 list.
  assert.deepEqual(web.blockAllPlan(ds, 0), { want: 1, send: ['x.track.test'], left: 0 });
  const many = Array.from({ length: 30 }, (_, i) => ({ domain: `d${i}.test`, blockedBy: null }));
  assert.deepEqual(web.blockAllPlan(many, 490), { want: 30, send: many.slice(0, 10).map((d) => d.domain), left: 20 });
  assert.deepEqual(web.blockAllPlan(many, 500), { want: 30, send: [], left: 30 });
  assert.deepEqual(web.blockAllPlan(many, 600), { want: 30, send: [], left: 30 });
});

test('website: block all over the 500 limit sends what fits, then stops on list full and says so', async () => {
  const db = fakeD1();
  const h = harness(db);
  const { secret, id } = await newId(h);
  const ins = db.sql.prepare('INSERT INTO blocks (id, domain) VALUES (?, ?)');
  for (let i = 0; i < 490; i++) ins.run(id, `old${i}.test`);
  const calls: { url: string; init?: RequestInit }[] = [];
  const api = web.blocksApi(secret, viaWorker(h, calls));

  const list = new Set<string>(await api.list());
  assert.equal(list.size, 490);
  const now = new Date().toISOString();
  const seen = Array.from({ length: 25 }, (_, i) => contact(`t${String(i).padStart(2, '0')}.test`, 'Co', now, 25 - i));
  const plan = web.blockAllPlan(web.trackerDomains(seen, list, ''), list.size);
  assert.equal(plan.send.length, 10);
  assert.equal(plan.left, 15);
  const progress: number[] = [];
  const r = await web.runBatch(plan.send, api.add, { onProgress: (i: number) => progress.push(i) });
  assert.equal(r.done.length, 10);
  assert.deepEqual(progress, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(web.batchSummary('Blocked', r), 'Blocked 10 domains.');
  assert.equal((await api.list()).length, 500);

  // Over the limit (e.g. the app added some meanwhile): the server says full, no new calls start, nothing is hidden.
  const more = ['m1.test', 'm2.test', 'm3.test', 'm4.test', 'm5.test', 'm6.test'];
  const r2 = await web.runBatch(more, api.add);
  assert.equal(r2.done.length, 0);
  assert.ok(r2.failed.length >= 1 && r2.failed.length <= 4);
  assert.equal(r2.failed.length + r2.notSent.length, 6);
  assert.equal(r2.failed[0].error.code, 'full');
  assert.match(web.batchSummary('Blocked', r2), /^Blocked 0 of 6 domains\. \d failed: Your block list is full \(500 domains\)\. Unblock some first\. \d not sent\.$/);
  assert.equal((await api.list()).length, 500);

  // The secret only ever travels in the Authorization header.
  assert.ok(calls.length > 15);
  for (const c of calls) {
    assert.ok(!c.url.includes(secret), c.url);
    assert.ok(!String(c.init?.body ?? '').includes(secret));
    assert.equal((c.init?.headers as Record<string, string>).Authorization, `Bearer ${secret}`);
    assert.equal(c.init?.cache, 'no-store');
  }
});

test('website: partial failures are counted and named; the rest still goes through', async () => {
  const h = harness(fakeD1());
  const { secret } = await newId(h);
  const worker = viaWorker(h);
  const flaky = (async (url: string, init?: RequestInit) => {
    const body = String(init?.body ?? '');
    if (body.includes('b.test')) throw new TypeError('network down');
    if (body.includes('c.test')) return new Response('{"error":"storage unavailable"}', { status: 503 });
    return worker(url, init);
  }) as typeof fetch;
  const api = web.blocksApi(secret, flaky);
  const r = await web.runBatch(['a.test', 'b.test', 'c.test', 'd.test'], api.add, { concurrency: 1 });
  assert.deepEqual(r.done, ['a.test', 'd.test']);
  assert.deepEqual(r.failed.map((f: { item: string; error: { code: string } }) => [f.item, f.error.code]), [['b.test', 'network'], ['c.test', 'storage']]);
  assert.deepEqual(r.notSent, []);
  assert.equal(web.batchSummary('Blocked', r), 'Blocked 2 of 4 domains. 2 failed: Could not reach the Mycelium server.');
  assert.deepEqual(await api.list(), ['a.test', 'd.test']);
});

test('website: unblock all (also used by Forget) empties the list and DNS answers normally again', async () => {
  const h = harness(fakeD1());
  const { secret, id } = await newId(h);
  const api = web.blocksApi(secret, viaWorker(h));
  for (const d of ['a.test', 'b.test', 'c.test']) await api.add(d);
  const dns = async () => bytes(await h.call(`/dns-query/${id}?dns=${b64url(query('www.b.test'))}`));
  assert.equal(ancount(await dns()), 1);
  const r = await web.runBatch(await api.list(), api.remove);
  assert.equal(web.batchSummary('Unblocked', r), 'Unblocked 3 domains.');
  assert.deepEqual(await api.list(), []);
  assert.deepEqual([...(await dns())], [1, 2, 3]);
  // Empty list: nothing to send, nothing claimed.
  assert.deepEqual(await web.runBatch([], api.remove), { done: [], failed: [], notSent: [] });
});

test('website: block list errors are plain text with a code, never the secret', async () => {
  const h = harness(fakeD1());
  const { secret } = await newId(h);
  const api = web.blocksApi(secret, viaWorker(h));
  const wrong = web.blocksApi('x'.repeat(10), viaWorker(h));
  const err = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      return e as Error & { code: string };
    }
    throw new Error('expected an error');
  };
  const cases: [Promise<unknown>, string][] = [
    [wrong.list(), 'unauthorized'],
    [api.add('not a domain'), 'bad'],
    [api.add('dns.test'), 'own'],
    [api.remove('%%%'), 'bad'],
  ];
  for (const [p, code] of cases) {
    const e = await err(p);
    assert.equal(e.code, code);
    assert.ok(e.message && !e.message.includes(secret));
  }
  // A 401 stops the batch: no new calls after it.
  const r = await web.runBatch(['a.test', 'b.test', 'c.test'], wrong.add, { concurrency: 1 });
  assert.equal(r.failed.length, 1);
  assert.deepEqual(r.notSent, ['b.test', 'c.test']);
});

// ---- Website: install screen, results helpers, recovery key ----

test('website: the install screen sees the first lookup; the key goes only in the Authorization header', async () => {
  const db = fakeD1();
  const h = harness(db);
  const { secret, id } = await newId(h);
  const calls: { url: string; init?: RequestInit }[] = [];
  assert.equal(await web.hasLookups(secret, viaWorker(h, calls)), false);
  await h.call(`/dns-query/${id}?dns=${b64url(query('example.test'))}`);
  assert.equal(await web.hasLookups(secret, viaWorker(h, calls)), true);
  // Another ID's lookups never count.
  const other = await newId(h);
  assert.equal(await web.hasLookups(other.secret, viaWorker(h, calls)), false);
  const keys = [secret, secret, other.secret];
  assert.equal(calls.length, keys.length);
  calls.forEach((c, i) => {
    assert.ok(!c.url.includes(secret) && !c.url.includes(other.secret));
    assert.equal(new Headers(c.init?.headers).get('authorization'), `Bearer ${keys[i]}`);
  });
  await assert.rejects(web.hasLookups('x'.repeat(10), viaWorker(h)), /did not accept this recovery key/);
  await assert.rejects(web.hasLookups(secret, async () => { throw new TypeError('offline'); }), /Could not reach/);
  await assert.rejects(web.hasLookups(secret, viaWorker(harness(brokenD1))), /cannot read its storage/);
});

test('website: company cards with first and last time, needs count and the top category', () => {
  const list = new Set(['b.ads.test']);
  const contacts = [
    { ...contact('a.ads.test', 'Ads Co', '2026-11-28T09:00:00.000Z', 2), category: 'analytics' },
    contact('b.ads.test', 'Ads Co', '2026-11-28T11:30:00.000Z', 3),
    contact('b.ads.test', 'Ads Co', '2026-11-28T08:15:00.000Z'),
    contact('x.track.test', 'Track Co', '2026-11-28T10:00:00.000Z', 9),
    contact('clean.test', null, '2026-11-28T07:00:00.000Z', 50),
  ];
  const ds = web.trackerDomains(contacts, list, '');
  const b = ds.find((d: { domain: string }) => d.domain === 'b.ads.test');
  assert.deepEqual([b.firstSeen, b.lastSeen, b.hits], ['2026-11-28T08:15:00.000Z', '2026-11-28T11:30:00.000Z', 4]);
  const cards = web.companyCards(ds);
  assert.deepEqual(
    cards.map((c: { company: string; hits: number; firstSeen: string; lastSeen: string; needs: number; category: string; domains: unknown[] }) => [
      c.company, c.hits, c.firstSeen, c.lastSeen, c.needs, c.category, c.domains.length,
    ]),
    [
      ['Track Co', 9, '2026-11-28T10:00:00.000Z', '2026-11-28T10:00:00.000Z', 1, 'ads', 1],
      ['Ads Co', 6, '2026-11-28T08:15:00.000Z', '2026-11-28T11:30:00.000Z', 1, 'ads', 2],
    ],
  );
  assert.deepEqual(web.companyCards([]), []);
});

test('website: hourly chart counts tracker lookups per hour, the last slot is the current hour', () => {
  const now = Date.parse('2026-11-28T12:30:00.000Z');
  const contacts = [
    contact('a.ads.test', 'Ads Co', '2026-11-28T12:05:00.000Z', 2),
    contact('a.ads.test', 'Ads Co', '2026-11-28T11:59:59.000Z'),
    contact('a.ads.test', 'Ads Co', '2026-11-27T13:00:00.000Z'),
    contact('a.ads.test', 'Ads Co', '2026-11-27T12:59:59.000Z'),
    contact('clean.test', null, '2026-11-28T12:10:00.000Z', 7),
  ];
  const s = web.hourlySeries(contacts, now);
  assert.equal(s.length, 24);
  assert.equal(s[23], 2);
  assert.equal(s[22], 1);
  assert.equal(s[0], 1);
  assert.equal(s.reduce((a: number, b: number) => a + b, 0), 4);
});

test('website: a pasted recovery key may have spaces or line breaks; anything else is refused', async () => {
  const { secret } = await newId(harness(fakeD1()));
  assert.equal(web.parseRecoveryKey(`  ${secret}\n`), secret);
  assert.equal(web.parseRecoveryKey(`${secret.slice(0, 20)}\n${secret.slice(20)}`), secret);
  for (const bad of ['', null, undefined, secret.slice(1), `${secret}x`, `${secret.slice(1)}!`, `https://x.test/#${secret}`]) {
    assert.equal(web.parseRecoveryKey(bad), null, String(bad));
  }
});

// ---- Website requests: time limits (a stalled request must never hold buttons or polling) ----

const hangs = (() => new Promise(() => undefined)) as unknown as typeof fetch;
const errCode = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return (e as { code?: string }).code ?? (e as Error).message;
  }
  return 'no error';
};

test('website: a hanging request (no answer, or a body that never ends) fails with a time limit', async () => {
  const t0 = performance.now();
  assert.equal(await errCode(web.requestJson('/logs', {}, hangs, 50)), 'timeout');
  assert.ok(performance.now() - t0 < 500);
  const stuckBody = (async () => ({ ok: true, status: 200, json: () => new Promise(() => undefined) })) as unknown as typeof fetch;
  assert.equal(await errCode(web.requestJson('/logs', {}, stuckBody, 50)), 'timeout');
  // The abort signal is passed on, so a real fetch is cancelled too.
  let signal: AbortSignal | undefined;
  const watch = ((_: string, init: RequestInit) => ((signal = init.signal ?? undefined), new Promise(() => undefined))) as unknown as typeof fetch;
  await errCode(web.requestJson('/x', {}, watch, 30));
  assert.equal(signal?.aborted, true);
  assert.equal(web.REQUEST_MS, 8000);
});

test('website: block, undo, unblock, logs and first-lookup checks all end on a hanging server', async () => {
  const secret = 'k'.repeat(43);
  const api = web.blocksApi(secret, hangs, 40);
  assert.equal(await errCode(api.add('a.test')), 'timeout');
  assert.equal(await errCode(api.remove('a.test')), 'timeout');
  assert.equal(await errCode(api.list()), 'timeout');
  assert.equal(await errCode(web.readLogs(secret, '-24h', hangs, { ms: 40 })), 'timeout');
  await assert.rejects(web.hasLookups(secret, hangs, 40), /did not answer within/);
  const e = await web.blocksApi(secret, hangs, 40).add('a.test').catch((x: Error) => x);
  assert.doesNotMatch(String((e as Error).message), new RegExp(secret));
});

test('website: a batch against a dead server stops after 3 timeouts in a row and reports the rest as not sent', async () => {
  const api = web.blocksApi('k'.repeat(43), hangs, 30);
  const items = Array.from({ length: 50 }, (_, i) => `d${i}.test`);
  const t0 = performance.now();
  const r = await web.runBatch(items, api.add, { concurrency: 1 });
  assert.ok(performance.now() - t0 < 1000);
  assert.equal(r.done.length, 0);
  assert.equal(r.failed.length, web.BATCH_GIVE_UP);
  assert.equal(r.notSent.length, 50 - web.BATCH_GIVE_UP);
  assert.equal(web.batchSummary('Blocked', r), 'Blocked 0 of 50 domains. 3 failed: The Mycelium server did not answer within 0 seconds. 47 not sent.');
  // A success in between resets the count: only a run of misses stops it.
  let n = 0;
  const mixed = await web.runBatch(items.slice(0, 8), async () => {
    if (n++ % 2) throw Object.assign(new Error('slow'), { code: 'timeout' });
  }, { concurrency: 1 });
  assert.equal(mixed.done.length + mixed.failed.length, 8);
});

test('website: readLogs pages through the real Worker with the key only in the header', async () => {
  const h = harness(fakeD1());
  const { secret, id } = await newId(h);
  await h.call(`/dns-query/${id}?dns=${b64url(query('a.test'))}`);
  const calls: { url: string; init?: RequestInit }[] = [];
  const rows = await web.readLogs(secret, '-1h', viaWorker(h, calls));
  assert.deepEqual(rows.map((r: { domain: string }) => r.domain), ['a.test']);
  assert.ok(calls.every((c) => !c.url.includes(secret)));
  assert.equal(await errCode(web.readLogs('x'.repeat(10), '-1h', viaWorker(h))), 'unauthorized');
});

test('website: a blocked domain is "confirmed" only by refused lookups after the last allowed one', () => {
  const list = new Set(['ads.test']);
  const at = (s: number) => new Date(Date.UTC(2026, 10, 28, 12, 0, s)).toISOString();
  const c = (domain: string, s: number, blocked = false) => ({ ...contact(domain, 'Ads Co', at(s)), ...(blocked ? { blocked: true } : {}) });
  // Blocked just now, newest lookup still allowed: waiting.
  let [d] = web.trackerDomains([c('x.ads.test', 1), c('x.ads.test', 2)], list);
  assert.equal(d.refused, 0);
  // Two refused lookups after the last allowed one.
  [d] = web.trackerDomains([c('x.ads.test', 1), c('x.ads.test', 2, true), c('x.ads.test', 3, true)], list);
  assert.equal(d.refused, 2);
  // Old refusals before a later allowed lookup (unblocked, then blocked again) do not count.
  [d] = web.trackerDomains([c('x.ads.test', 1, true), c('x.ads.test', 2), c('x.ads.test', 3)], list);
  assert.equal(d.refused, 0);
});

test('server marks blocked lookups in /logs, so the website can confirm the block', async () => {
  const h = harness(fakeD1());
  const { secret, id } = await newId(h);
  await block(h, secret, 'doubleclick.net');
  await h.call(`/dns-query/${id}?dns=${b64url(query('ad.doubleclick.net'))}`);
  const rows = await web.readLogs(secret, '-1h', viaWorker(h));
  const seen = new Map();
  web.mergeLogs(seen, rows, web.parseTrackers(JSON.parse(readFileSync(new URL('../public/trackers.json', import.meta.url), 'utf8'))));
  const [d] = web.trackerDomains([...seen.values()], new Set(['doubleclick.net']));
  assert.equal(d.refused, 1);
});

test("website skips the app's profile checks (names under its own host)", () => {
  const seen = new Map();
  const rows = [
    { timestamp: '2026-11-28T10:00:00.000Z', domain: 'p-abc123.mycelium.test', status: 'default' },
    { timestamp: '2026-11-28T10:00:00.000Z', domain: 'mycelium.test', status: 'default' },
    { timestamp: '2026-11-28T10:00:01.000Z', domain: 'example.test', status: 'default' },
  ];
  assert.equal(web.mergeLogs(seen, rows, new Map(), 'mycelium.test'), 2);
  assert.deepEqual([...seen.values()].map((c) => c.domain).sort(), ['example.test', 'mycelium.test']);
});

test('tracker list has app-analytics-services.com as Google analytics', () => {
  const list = JSON.parse(readFileSync(new URL('../public/trackers.json', import.meta.url), 'utf8'));
  assert.deepEqual(list['app-analytics-services.com'], { company: 'Google', category: 'analytics' });
  assert.ok(isTracker('x.app-analytics-services.com'));
});

// ---- Website: App Privacy Report (which app used which tracker; from Apple's report only) ----

const fixtureReport = readFileSync(new URL('../../mobile/src/capture/fixtures/privacy-report.ndjson', import.meta.url), 'utf8');
const webList = () => web.parseTrackers(JSON.parse(readFileSync(new URL('../public/trackers.json', import.meta.url), 'utf8')));
const reportLine = (bundleID: string, domain: string, timeStamp: string, hits = 1) =>
  JSON.stringify({ type: 'networkActivity', bundleID, domain, timeStamp, hits });

test('website report: kept as app, domain, count and dates only; round trip; bad saved data refused', () => {
  const text = [
    reportLine('com.burbn.instagram', 'graph.facebook.com', '2026-11-20T10:00:00Z', 3),
    reportLine('com.burbn.instagram', 'graph.facebook.com', '2026-11-27T09:00:00Z', 2),
    reportLine('com.example.notes', 'app-measurement.com', '2026-11-25T08:00:00Z'),
  ].join('\n');
  const rows = web.reportRows(web.parsePrivacyReport(text, webList()));
  assert.deepEqual(rows, [
    { app: 'com.burbn.instagram', domain: 'graph.facebook.com', hits: 5, first: '2026-11-20T10:00:00.000Z', last: '2026-11-27T09:00:00.000Z' },
    { app: 'com.example.notes', domain: 'app-measurement.com', hits: 1, first: '2026-11-25T08:00:00.000Z', last: '2026-11-25T08:00:00.000Z' },
  ]);
  const saved = web.saveReport(rows);
  assert.deepEqual(Object.keys(JSON.parse(saved)), ['v', 'rows']);
  assert.ok(JSON.parse(saved).rows.every((r: unknown[]) => r.length === 5));
  assert.deepEqual(web.loadReport(saved), rows);
  assert.deepEqual(web.reportRange(rows), { from: '2026-11-20T10:00:00.000Z', to: '2026-11-27T09:00:00.000Z' });
  for (const bad of ['', 'x', '{}', '{"v":2,"rows":[]}', 'null']) assert.equal(web.loadReport(bad), null, bad);
  assert.deepEqual(web.loadReport('{"v":1,"rows":[["a","b.test",0,"x","y"],["a","b.test",1,"2026-11-20T10:00:00Z","2026-11-20T10:00:00Z"],"z"]}'),
    [{ app: 'a', domain: 'b.test', hits: 1, first: '2026-11-20T10:00:00Z', last: '2026-11-20T10:00:00Z' }]);
  assert.equal(web.reportRange([]), null);
});

test('website report: Apps view lists each app with its tracker companies, domains, counts and dates', () => {
  const text = [
    reportLine('com.burbn.instagram', 'graph.facebook.com', '2026-11-20T10:00:00Z', 3),
    reportLine('com.burbn.instagram', 'app-measurement.com', '2026-11-21T10:00:00Z', 4),
    reportLine('com.burbn.instagram', 'cdninstagram.com', '2026-11-21T10:00:00Z', 50),
    reportLine('com.example.notes', 'app-measurement.com', '2026-11-25T08:00:00Z'),
    reportLine('com.example.clean', 'example.com', '2026-11-25T08:00:00Z'),
  ].join('\n');
  const apps = web.reportApps(web.reportRows(web.parsePrivacyReport(text, webList())), webList());
  assert.deepEqual(apps.map((a: { app: string; name: string; hits: number }) => [a.app, a.name, a.hits]),
    [['com.burbn.instagram', 'Instagram', 7], ['com.example.notes', 'com.example.notes', 1]]);
  const ig = apps[0];
  assert.deepEqual(ig.companies.map((c: { company: string; hits: number; domains: { domain: string }[] }) => [c.company, c.hits, c.domains.map((d) => d.domain)]),
    [['Google', 4, ['app-measurement.com']], ['Meta', 3, ['graph.facebook.com']]]);
  assert.equal(ig.first, '2026-11-20T10:00:00.000Z');
  assert.equal(ig.last, '2026-11-21T10:00:00.000Z');
  // The fake fixture works end to end.
  assert.ok(web.reportApps(web.reportRows(web.parsePrivacyReport(fixtureReport, webList())), webList()).length > 0);
});

test('website report: every matching app is listed for a domain and a company, by friendly name', () => {
  const text = [
    reportLine('com.burbn.instagram', 'app-measurement.com', '2026-11-20T10:00:00Z'),
    reportLine('com.zhiliaoapp.musically', 'app-measurement.com', '2026-11-20T10:00:00Z'),
    reportLine('com.example.notes', 'app-measurement.com', '2026-11-20T10:00:00Z'),
    reportLine('com.example.notes', 'google-analytics.com', '2026-11-20T10:00:00Z'),
  ].join('\n');
  const idx = web.reportIndex(web.reportRows(web.parsePrivacyReport(text, webList())), webList());
  assert.deepEqual(idx.byDomain.get('app-measurement.com'), ['com.example.notes', 'Instagram', 'TikTok']);
  assert.deepEqual(idx.byDomain.get('google-analytics.com'), ['com.example.notes']);
  assert.deepEqual(idx.byCompany.get('Google'), ['com.example.notes', 'Instagram', 'TikTok']);
  assert.equal(idx.byDomain.get('example.com'), undefined);
});

test('website app names are the same as the app (mobile/src/ui/apps.ts)', () => {
  const src = readFileSync(new URL('../../mobile/src/ui/apps.ts', import.meta.url), 'utf8');
  const names = Object.fromEntries([...src.matchAll(/^\s*'([^']+)': '([^']+)',$/gm)].map((m) => [m[1], m[2]]));
  assert.ok(Object.keys(names).length > 40);
  assert.deepEqual(web.APP_NAMES, names);
  assert.equal(web.appLabel('com.unknown.app'), 'com.unknown.app');
});

// ---- Shield: refuse every tracker name from its first lookup ----

const shieldSet = (h: ReturnType<typeof harness>, secret: string, on: unknown) =>
  h.call('/shield', { method: 'PUT', headers: auth(secret), body: JSON.stringify({ on }) });
const allowOne = (h: ReturnType<typeof harness>, secret: string, domain: string) =>
  h.call('/shield/allow', { method: 'POST', headers: auth(secret), body: JSON.stringify({ domain }) });
const shieldGet = async (h: ReturnType<typeof harness>, secret: string) =>
  (await (await h.call('/shield', { headers: auth(secret) })).json()) as { id: string; on: boolean; allow: string[] };
const refused = async (h: ReturnType<typeof harness>, id: string, name: string, type = 1) => {
  const m = await bytes(await h.call(`/dns-query/${id}?dns=${b64url(query(name, type))}`));
  if (m.length === 3) return false; // the fake upstream answer
  assert.equal(rcode(m), 0, name);
  return true;
};

test('shield: off by default; on refuses tracker names and subdomains from the first lookup; off again forwards', async () => {
  const db = fakeD1();
  const h = harness(db);
  const { secret, id } = await newId(h);
  assert.deepEqual(await shieldGet(h, secret), { id, on: false, allow: [] });
  assert.equal(await refused(h, id, 'ad.doubleclick.net'), false);

  assert.equal((await shieldSet(h, secret, true)).status, 200);
  assert.deepEqual(await shieldGet(h, secret), { id, on: true, allow: [] });
  for (const name of ['doubleclick.net', 'first.doubleclick.net', 'x.y.2mdn.net']) assert.equal(await refused(h, id, name), true, name);
  const aaaa = await bytes(await h.call(`/dns-query/${id}?dns=${b64url(query('stats.doubleclick.net', 28))}`));
  assert.deepEqual([...aaaa.slice(-16)], new Array(16).fill(0));
  for (const name of ['example.test', 'doubleclick.net.evil.test', 'notdoubleclick.net']) assert.equal(await refused(h, id, name), false, name);
  const other = await newId(h);
  assert.equal(await refused(h, other.id, 'ad.doubleclick.net'), false);

  const logs = (await (await h.call('/logs?since=-1h', { headers: auth(secret) })).json()) as { data: { domain: string; status: string }[] };
  const status = Object.fromEntries(logs.data.map((d) => [d.domain, d.status]));
  assert.equal(status['x.y.2mdn.net'], 'blocked');
  assert.equal(status['first.doubleclick.net'], 'blocked');
  assert.equal(status['example.test'], 'default');

  assert.equal((await shieldSet(h, secret, false)).status, 200);
  assert.equal(await refused(h, id, 'other.doubleclick.net'), false);
  for (const bad of ['yes', 1, null]) assert.equal((await shieldSet(h, secret, bad)).status, 400, String(bad));
  assert.equal((await h.call('/shield', { method: 'PUT', headers: auth(secret), body: 'not json' })).status, 400);
});

test('shield: Allow exceptions let a domain and its subdomains through; Undo refuses again; your own block list still wins', async () => {
  const h = harness(fakeD1());
  const { secret, id } = await newId(h);
  await shieldSet(h, secret, true);
  assert.equal((await allowOne(h, secret, 'Ad.DoubleClick.net.')).status, 200);
  assert.deepEqual((await shieldGet(h, secret)).allow, ['ad.doubleclick.net']);
  assert.equal(await refused(h, id, 'ad.doubleclick.net'), false);
  assert.equal(await refused(h, id, 'x.ad.doubleclick.net'), false);
  assert.equal(await refused(h, id, 'stats.doubleclick.net'), true);
  await block(h, secret, 'ad.doubleclick.net');
  assert.equal(await refused(h, id, 'ad.doubleclick.net'), true);
  await h.call('/blocks/ad.doubleclick.net', { method: 'DELETE', headers: auth(secret) });
  assert.equal((await h.call('/shield/allow/ad.doubleclick.net', { method: 'DELETE', headers: auth(secret) })).status, 200);
  assert.equal(await refused(h, id, 'ad.doubleclick.net'), true);
  // Exceptions are kept while Shield is off and apply again when it is back on.
  await allowOne(h, secret, '2mdn.net');
  await shieldSet(h, secret, false);
  await shieldSet(h, secret, true);
  assert.equal(await refused(h, id, 's.2mdn.net'), false);
  for (const bad of ['', 'com', '~shield', 'a b.test']) assert.equal((await allowOne(h, secret, bad)).status, 400, bad);
  assert.equal((await h.call('/shield/allow/%E0%A4%A', { method: 'DELETE', headers: auth(secret) })).status, 400);
});

test('shield: needs the secret; wrong paths and methods are refused', async () => {
  const h = harness(fakeD1());
  const { id } = await newId(h);
  assert.equal((await h.call('/shield')).status, 401);
  assert.equal((await h.call('/shield', { method: 'PUT', headers: auth(id), body: '{"on":true}' })).status, 401);
  assert.equal((await h.call('/shield/allow', { method: 'POST', body: '{"domain":"a.test"}' })).status, 401);
  const { secret } = await newId(h);
  assert.equal((await h.call('/shield', { method: 'POST', headers: auth(secret) })).status, 405);
  assert.equal((await h.call('/shield/allow', { method: 'GET', headers: auth(secret) })).status, 405);
  assert.equal((await h.call('/shield/other', { headers: auth(secret) })).status, 404);
});

test('shield: the server never refuses its own host, even if it were on the tracker list', async () => {
  const db = fakeD1();
  const h = harness(db);
  const { secret, id } = await newId(h);
  await shieldSet(h, secret, true);
  const env: Env = { DB: db, UPSTREAM: 'https://upstream.test/dns-query' };
  const ask = async (name: string) =>
    bytes(await worker.fetch(new Request(`https://dns.doubleclick.net/dns-query/${id}?dns=${b64url(query(name))}`), env, { waitUntil() {} }));
  assert.deepEqual([...(await ask('dns.doubleclick.net'))], [1, 2, 3]);
  assert.equal(ancount(await ask('ad.doubleclick.net')), 1);
});

test('shield: old /blocks calls never see, count or change the reserved rows', async () => {
  const db = fakeD1();
  const h = harness(db);
  const { secret, id } = await newId(h);
  await shieldSet(h, secret, true);
  await allowOne(h, secret, 'ad.doubleclick.net');
  await block(h, secret, 'a.test');
  assert.deepEqual(await (await h.call('/blocks', { headers: auth(secret) })).json(), { id, data: ['a.test'] });
  for (const d of ['~shield', '~allow:ad.doubleclick.net']) {
    assert.equal((await block(h, secret, d)).status, 400, d);
    assert.equal((await h.call(`/blocks/${encodeURIComponent(d)}`, { method: 'DELETE', headers: auth(secret) })).status, 400, d);
  }
  // The 500 limit counts only your own domains.
  const ins = db.sql.prepare('INSERT INTO blocks (id, domain) VALUES (?, ?)');
  for (let i = 0; i < 498; i++) ins.run(id, `d${i}.test`);
  assert.equal((await block(h, secret, 'last.test')).status, 200);
  assert.equal((await block(h, secret, 'one-more.test')).status, 409);
  // The published app's "Unblock all" (list, then remove each) leaves Shield and exceptions alone.
  const api = web.blocksApi(secret, viaWorker(h));
  await web.runBatch(await api.list(), api.remove);
  assert.deepEqual(await api.list(), []);
  assert.deepEqual(await shieldGet(h, secret), { id, on: true, allow: ['ad.doubleclick.net'] });
  assert.equal(await refused(h, id, 'stats.doubleclick.net'), true);
});

test('shield: allow list limit is 500, separate from the block list', async () => {
  const db = fakeD1();
  const h = harness(db);
  const { secret, id } = await newId(h);
  const ins = db.sql.prepare('INSERT INTO blocks (id, domain) VALUES (?, ?)');
  for (let i = 0; i < 500; i++) ins.run(id, `~allow:a${i}.test`);
  const full = await allowOne(h, secret, 'more.test');
  assert.equal(full.status, 409);
  assert.deepEqual(await full.json(), { error: 'allow list full', limit: 500 });
  assert.equal((await block(h, secret, 'b.test')).status, 200);
  await assert.rejects(web.shieldApi(secret, viaWorker(h)).allow('more.test'), (e: Error & { code: string }) => e.code === 'full' && !e.message.includes(secret));
});

test('shield: no extra D1 read per lookup (Shield and exceptions come with the one list read)', async () => {
  const db = fakeD1();
  let reads = 0;
  const counting: D1 = {
    prepare(q: string) {
      if (q.startsWith('SELECT')) reads++;
      return db.prepare(q);
    },
  };
  const h = harness(counting);
  const { secret, id } = await newId(h);
  await shieldSet(h, secret, true);
  await allowOne(h, secret, '2mdn.net');
  reads = 0;
  for (let i = 0; i < 20; i++) await h.call(`/dns-query/${id}?dns=${b64url(query(i % 2 ? `n${i}.doubleclick.net` : `n${i}.example.test`))}`);
  assert.equal(reads, 1);
});

test('shield: a change applies at once in this isolate, also when the next read fails', async () => {
  const db = fakeD1();
  let broken = false;
  const flaky: D1 = {
    prepare(q: string) {
      if (broken && q === 'SELECT domain FROM blocks WHERE id = ?1') throw new Error('D1 down');
      return db.prepare(q);
    },
  };
  const h = harness(flaky);
  const { secret, id } = await newId(h);
  assert.equal(await refused(h, id, 'ad.doubleclick.net'), false);
  await shieldSet(h, secret, true);
  broken = true;
  assert.equal(await refused(h, id, 'ad.doubleclick.net'), true);
  broken = false;
  await allowOne(h, secret, 'ad.doubleclick.net');
  broken = true;
  assert.equal(await refused(h, id, 'ad.doubleclick.net'), false);
});

test('shield: Forget (DELETE /shield) removes the setting and every exception, not the block list', async () => {
  const h = harness(fakeD1());
  const { secret, id } = await newId(h);
  const s = web.shieldApi(secret, viaWorker(h));
  await s.set(true);
  await s.allow('ad.doubleclick.net');
  await block(h, secret, 'a.test');
  assert.deepEqual(await s.get(), { on: true, allow: ['ad.doubleclick.net'] });
  await s.clear();
  assert.deepEqual(await s.get(), { on: false, allow: [] });
  assert.equal(await refused(h, id, 'stats.doubleclick.net'), false);
  assert.deepEqual(await web.blocksApi(secret, viaWorker(h)).list(), ['a.test']);
  await s.set(true);
  assert.equal(await refused(h, id, 'ad.doubleclick.net'), true);
});

test('website: with Shield on, tracker domains are refused or allowed, never "needs blocking"; off keeps manual blocking', () => {
  const t = '2026-11-28T10:00:00.000Z';
  const contacts = [contact('ad.doubleclick.net', 'Google', t, 3), contact('s.2mdn.net', 'Google', t), contact('x.tracker.test', 'Other', t)];
  const off = web.trackerDomains(contacts, new Set(['tracker.test']), '', { on: false, allow: new Set(['2mdn.net']) });
  assert.deepEqual(off.map((d) => [d.domain, d.blockedBy, d.shielded, d.allowedBy, web.needsBlocking(d)]), [
    ['ad.doubleclick.net', null, false, null, true],
    ['s.2mdn.net', null, false, null, true],
    ['x.tracker.test', 'tracker.test', false, null, false],
  ]);
  assert.deepEqual(web.blockAllPlan(off, 1).send, ['ad.doubleclick.net', 's.2mdn.net']);
  const on = web.trackerDomains(contacts, new Set(), '', { on: true, allow: new Set(['2mdn.net']) });
  assert.deepEqual(on.map((d) => [d.domain, d.shielded, d.allowedBy, web.needsBlocking(d)]), [
    ['ad.doubleclick.net', true, null, false],
    ['s.2mdn.net', false, '2mdn.net', false],
    ['x.tracker.test', true, null, false],
  ]);
  assert.equal(web.blockAllPlan(on, 0).want, 0);
  assert.deepEqual(web.companyCards(on).map((c) => c.needs), [0, 0]);
  assert.deepEqual(web.trackerDomains(contacts, new Set()).map((d) => d.shielded), [false, false, false]);
});
