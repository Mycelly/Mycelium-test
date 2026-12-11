# Mycelium DNS server

Cloudflare Worker (free plan) + D1. DNS-over-HTTPS forwarder that keeps (id, second, domain) for 24 hours.

| Route | What |
|---|---|
| `GET/POST /dns-query/<id>` | RFC 8484. Forwards to `UPSTREAM` (cloudflare-dns.com): one retry on a network error or 5xx, 5 s for both; then DNS SERVFAIL (HTTP 200). 4xx is passed on. POST max 65,535 bytes. Stores the question name after answering; storage errors are ignored. |
| `GET /profile/<id>` | iOS `.mobileconfig` (`com.apple.dnsSettings.managed`, DoH URL with the id only). |
| `GET /install/<id>` | Install page (light + dark, inline CSS, no scripts or external assets, `no-store`): Download profile button (`/profile/<id>`) + steps. The app opens and shares this link. |
| `POST /new` | `{ secret, id }`. `id = base32(SHA-256(secret))[:24]`. Nothing is stored. |
| `GET /logs?since=-24h\|ISO&cursor=&limit=1000` | `Authorization: Bearer <secret>`. `{ id, data: [{timestamp, domain, status}], meta: { cursor } }`, newest first, max 1000 per page. `status` is `default` or `blocked`. |
| `GET /blocks`, `POST /blocks {domain}`, `DELETE /blocks/<domain>` | `Authorization: Bearer <secret>`. Block list per id, max 500, kept until removed. A domain covers its subdomains. 400 bad domain, 409 own server / list full, 503 storage down. |
| `GET /shield`, `PUT /shield {on}`, `DELETE /shield` | `Authorization: Bearer <secret>`. Shield ("Block known trackers"): `{ id, on, allow: [domains] }`. DELETE = off and every exception removed (Forget). 400 `on` not a boolean. |
| `POST /shield/allow {domain}`, `DELETE /shield/allow/<domain>` | Allow exception: Shield lets the domain and its subdomains through. Max 500. 400 bad domain, 409 allow list full. |

## Blocking

- Blocked answer: A `0.0.0.0`, AAAA `::`, every other type (HTTPS, SVCB, …) NOERROR with no records and an
  SOA whose TTL and minimum (negative-answer time) are 2 s. TTL and `max-age` 2 s.
- Tracker names (on `public/trackers.json`, same suffix matching as the app): the upstream answer is read whole
  (max 65,535 bytes, same 5 s limit) and every record TTL in answer, authority and additional (and the SOA minimum) is
  capped at 2 s; the OPT record is not touched; `cache-control: max-age` = lowest TTL (max 2). Other names keep
  their normal TTLs. Unparsable: upstream bytes as they
  are. Body read fails or is too big: SERVFAIL. Other names are streamed through unchanged.
- The block check runs alongside the upstream fetch. Each isolate keeps a copy of an id's list and checks it at
  most once a second by reading one version row (`~v:<random>`, replaced after every change; the whole list is read
  only when it changed, and at least every 30 s). It waits at most 250 ms for that check (1500 ms for a tracker
  name with no copy yet); on timeout or a D1 error it uses the last good copy (none yet: answered normally). Failed
  reads are retried after 10 s; a read still running after 10 s is replaced. The version row exists only while the
  id has other rows and holds nothing about the user.
- Never blocked: this server's own host and its subdomains (adding the host or a parent like `workers.dev` is 409).
- Shield: refused = on your block list, or (Shield on, name on `public/trackers.json` or a subdomain, no Allow
  exception covering it). Exceptions only override Shield, never your own block list. Refused lookups are logged as
  `blocked`. Stored as reserved rows in the same `blocks` table (`~shield`, `~allow:<domain>`), so no migration and
  no extra read per lookup: they arrive with the one list read and use the same cache, version check, last-good
  fallback and tracker wait. `~` is never valid in a domain, so `/blocks` (and the published app) cannot add, list,
  count or remove them; the app's Unblock all leaves Shield on. Turned on before the first lookup, the phone never
  gets a real answer for a tracker; turned on later, connections already open can continue until they close.
- Applies: a change is live at once in the isolate that took it (also in its fallback copy), in others at their
  next version check (within 1 s). Answers say 2 s, but iOS 26 keeps serving an expired answer while it refreshes
  in the background (log: "expired: yes"); measured on an iPhone, it asked again only every ~20 s, so Allow took
  21 s. Same ~20 s with TTL 0; "no records" or NXDOMAIN-style answers made iOS wait 45 s+, so blocked A/AAAA stay
  0.0.0.0 / ::. Safari also keeps an open connection (idle 60 s+) without any lookup, so a Block or Undo does not
  reach a site that is already open until Safari closes that connection. DNS cannot change either.
- Tracker HTTPS/SVCB lookups always get "no records" (their target name would let Safari skip this name).
- Tracker answers are sent without their CNAME chain (records of the asked type under the asked name, lowest TTL),
  so the phone never learns the target (graph.facebook.com -> star.fallback.c10r.facebook.com) and cannot ask for
  it directly past Block and Undo. Seen on an iPhone (iOS 26) on Dec 11.
- Not covered: a CNAME from an unblocked name to a blocked one (the answer is passed on as is).

`/` is the website (`public/`, Workers static assets: free, not counted in the request limit). Soft design
(`mobile/src/theme/soft.ts` colours, light + dark, Dynamic Type). Start = `POST /new` + profile download in one tap,
install screen checks `/logs?limit=1` every 5 s and on return and opens the results on the first lookup; the secret
("recovery key") is in Safari `localStorage`, only ever sent in the `Authorization` header. Results: tracker
lookups + hourly chart, Block all trackers, company cards (first/last time, domains, Block), folded latest lookups,
App Privacy Report, privacy and settings. Add to Home Screen: `manifest.webmanifest`, icons from
`node tools/make-icons.mjs`; the Home Screen app has its own storage, so the key is pasted there.
Live dashboard (10 s, paused in background), blocking through `/blocks` (per domain with a confirm; Block all
trackers = tracker domains of the last 24 h not blocked yet, cut to the room left of 500, 4 calls at a time,
stops on 409 list full or 401 and reports done / failed / not sent; Unblock all; Forget removes Shield and the
list first and keeps the ID if that fails). Start has a "Block known trackers" switch (on by default): `PUT /shield`
runs after `POST /new` and before the profile download; if it fails nothing is saved. Results with Shield on:
"Shield on, N lookups refused", the master switch (Undo), Allow / Undo per refused domain (also in the Apps view), App Privacy Report import read in the browser. `public/lib.js`
must match `mobile/src/capture` (parity tests in `mobile/src/capture/tests/web.test.ts`).
`public/trackers.json` is a copy of the engine list (test fails if it drifts).

Hourly cron deletes rows older than 24 h. `observability` is off. No IPs are read.

Free plan limits: 100k Worker requests/day (one per DNS query; iOS asks A, AAAA and HTTPS), D1 100k rows
written/day, 5M rows read/day, all reset at 00:00 UTC. Measured per statement on a local D1:

| Statement | Rows read | Rows written |
|---|---|---|
| new (second, domain) / same one again | 0 / 0 | 1 / 0 |
| block-list check (per ID, per isolate, per 5 s while lookups arrive) | list size + Shield rows | 0 |
| `/logs` | rows returned + 1 | 0 |
| hourly purge | whole table | 1 per deleted row |

So a phone with R rows a day costs about 2-3 x R requests, 2 x R writes, and 24 x (all rows) reads for the purge.
Estimate: 12-20 phones in daily use. Over the request limit Cloudflare answers Error 1027 until 00:00 UTC, so DNS
stops for every profile; over a D1 limit DNS keeps working and only storing/reading stops.

## Test

```
npm install
npm test          # node:sqlite stands in for D1, fake upstream
npm run check     # tsc
npx wrangler d1 execute mycelium-dns --local --file=schema.sql
npx wrangler dev  # http://localhost:8787
```

## Deploy (once)

```
npx wrangler login
npx wrangler d1 create mycelium-dns      # put the database_id into wrangler.jsonc
npx wrangler d1 execute mycelium-dns --remote --file=schema.sql
npx wrangler deploy                      # prints https://mycelium-dns.<subdomain>.workers.dev
```

Then set `MYCELIUM_SERVER` in `mobile/src/capture/server.ts` to that URL.

## Update an existing database (blocking)

Run once, before deploying the blocking Worker (the old Worker keeps working with the new column):

```
npx wrangler d1 execute mycelium-dns --remote --file=migrations/0001_blocking.sql
npx wrangler deploy
```

Rollback: `npx wrangler rollback <previous version id>`. The column and the `blocks` table can stay.
