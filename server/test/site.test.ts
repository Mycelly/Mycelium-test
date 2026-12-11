// The website's static files (public/): CSP, no inline code, same install steps as /install/<id>, Home Screen files.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

import { INSTALL_STEPS } from '../src/profile.ts';

const pub = (p: string) => new URL(`../public/${p}`, import.meta.url);
const html = readFileSync(pub('index.html'), 'utf8');
const app = readFileSync(pub('app.js'), 'utf8');
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; object-src 'none'";

/** Width and height of a PNG, or null if it is not one. */
function pngSize(path: URL): [number, number] | null {
  const b = readFileSync(path);
  if (b.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' || b.subarray(12, 16).toString('ascii') !== 'IHDR') return null;
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

test('site: strict CSP kept; no inline scripts, styles, handlers or outside assets', () => {
  const metas = [...html.matchAll(/<meta http-equiv="Content-Security-Policy" content="([^"]*)">/g)];
  assert.equal(metas.length, 1);
  assert.equal(metas[0][1], CSP);
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
    assert.match(m[1], /\bsrc="\/[a-z]+\.js"/);
    assert.equal(m[2].trim(), '');
  }
  assert.doesNotMatch(html, /<style\b/);
  assert.doesNotMatch(html, /\sstyle="/);
  assert.doesNotMatch(html, /\son[a-z]+="/);
  for (const m of html.matchAll(/\b(?:src|href)="([^"]*)"/g)) assert.match(m[1], /^(\/[a-z0-9.-]*|#)$/, m[1]);
  assert.doesNotMatch(readFileSync(pub('style.css'), 'utf8'), /url\(|@import/);
});

test('site: install steps are the same as /install/<id> (and so the app)', () => {
  const list = /<ol id="steps"[^>]*>([\s\S]*?)<\/ol>/.exec(html)?.[1] ?? '';
  const steps = [...list.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => m[1].trim());
  assert.deepEqual(steps, INSTALL_STEPS);
});

test('site: every element the script uses exists, once', () => {
  const ids = new Set([...app.matchAll(/\$\('([a-z0-9-]+)'\)/g)].map((m) => m[1]));
  assert.ok(ids.size > 40);
  for (const id of ids) assert.equal(html.split(`id="${id}"`).length - 1, 1, id);
});

test('site: the recovery key is never read from or put in a URL', () => {
  assert.doesNotMatch(app, /location\.(search|hash|href)|URLSearchParams\(location|history\.(push|replace)State/);
  const navs = [...app.matchAll(/location\.assign\(([^)]*)\)/g)].map((m) => m[1]);
  assert.deepEqual(navs, ['`/profile/${body.id}`']);
  // Only the Authorization header carries it, built in one place in lib.js.
  const lib = readFileSync(pub('lib.js'), 'utf8');
  assert.equal([...app.matchAll(/Bearer/g)].length, 0);
  assert.equal([...lib.matchAll(/Bearer \$\{secret\}/g)].length, 1);
  const m = JSON.parse(readFileSync(pub('manifest.webmanifest'), 'utf8')) as { id: string; start_url: string; scope: string; icons: { src: string }[] };
  for (const u of [m.id, m.start_url, m.scope, ...m.icons.map((i) => i.src)]) assert.match(u, /^\/[a-z0-9.-]*$/, u);
});

test('site: Home Screen app: manifest, own icons in the sizes they claim, standalone', () => {
  assert.match(html, /<link rel="manifest" href="\/manifest.webmanifest">/);
  assert.match(html, /<link rel="apple-touch-icon" href="\/icon-180.png">/);
  assert.match(html, /<meta name="apple-mobile-web-app-capable" content="yes">/);
  assert.deepEqual(pngSize(pub('icon-180.png')), [180, 180]);
  const m = JSON.parse(readFileSync(pub('manifest.webmanifest'), 'utf8')) as {
    name: string; start_url: string; scope: string; display: string; icons: { src: string; sizes: string; type: string; purpose: string }[];
  };
  assert.equal(m.name, 'Mycelium');
  assert.equal(m.start_url, '/');
  assert.equal(m.scope, '/');
  assert.equal(m.display, 'standalone');
  assert.ok(m.icons.some((i) => i.purpose === 'maskable'));
  for (const i of m.icons) {
    assert.ok(existsSync(pub(i.src.slice(1))), i.src);
    if (i.type === 'image/png') {
      const [w, h] = i.sizes.split('x').map(Number);
      assert.deepEqual(pngSize(pub(i.src.slice(1))), [w, h], i.src);
    }
  }
});

test('site: every request goes through requestJson (time limit), none calls fetch directly', () => {
  assert.doesNotMatch(app, /\bfetch\(/);
  const lib = readFileSync(pub('lib.js'), 'utf8');
  assert.equal([...lib.matchAll(/\bfetch\(/g)].length, 1, 'only defaultFetch');
  assert.equal([...lib.matchAll(/fetchImpl\(/g)].length, 1, 'only inside requestJson');
});

test('site: company cards have no status pill; blocked domains show the proof line', () => {
  assert.doesNotMatch(app, /meta\.append\([^)]*pill\(/);
  assert.match(app, /Waiting for next lookup/);
  assert.match(app, /Confirmed: \$\{plural\(d\.refused, 'lookup'\)\} refused/);
});

test('site: report data stays in this browser: no upload, Forget and Remove clear it, privacy text says so', () => {
  // The only requests the page makes itself; nothing carries report data.
  const calls = [...app.matchAll(/requestJson\(([^,)]*)/g)].map((m) => m[1]);
  assert.deepEqual(calls, ["'/trackers.json'", "'/new'"]);
  assert.match(app, /report: 'mycelium\.report'/);
  assert.match(app, /for \(const k of Object\.values\(KEY\)\) store\.del\(k\)/);
  assert.match(app, /\$\('report-clear'\)\.addEventListener\('click', \(\) => \{\n {2}store\.del\(KEY\.report\);/);
  assert.match(app, /store\.set\(KEY\.report, saveReport\(rows\)\)/);
  assert.match(html, /id="report-clear"[^>]*>Remove report data</);
  assert.match(html, /never uploaded\. This browser keeps only the app, domain, count and dates/);
  assert.match(html, /App names come from that report, never from live lookups\./);
  assert.match(app, /From Apple's App Privacy Report, \$\{days\(range\.from, range\.to\)\}\. It shows which apps contacted these domains then, not which app made a live lookup\./);
});

test('site: Block known trackers is on by default on Start, saved before the profile download, honest text', () => {
  assert.match(html, /<input id="shield-start" type="checkbox" role="switch" class="switch" checked/);
  assert.match(html, /Some apps or sites may break/);
  assert.match(html, /It does not block all tracking/);
  assert.match(html, /connections that were already open can continue until they close/);
  const start = app.slice(app.indexOf("$('create').addEventListener"));
  const set = start.indexOf('shieldApi(body.secret).set(true)');
  assert.ok(set > 0 && set < start.indexOf('await save(') && set < start.indexOf('location.assign('));
  // Forget removes Shield first, then the block list.
  const forget = app.slice(app.indexOf("$('forget').addEventListener"));
  assert.ok(forget.indexOf('blocks.sapi.clear()') < forget.indexOf('blocks.api.list()'));
  assert.doesNotMatch(app + html, /(blocks|stops) all tracking/i);
});

test('site: after Block, Undo, Allow or Shield the note says it is applied and to reload; no promise of a few seconds', () => {
  assert.match(app, /const APPLIED_NOTE = `Applied on the server\. \$\{RELOAD_NOTE\}`/);
  assert.match(app, /const RELOAD_NOTE = 'The iPhone picks it up within about 20 seconds; a site that is already open keeps its connection until Safari closes it\.'/);
  assert.doesNotMatch(app, /Airplane Mode/);
  for (const use of ["say(company, `${add ? 'Blocked' : 'Unblocked'} ${domain}. ${APPLIED_NOTE}`)", '`Allowed ${domain}. ${APPLIED_NOTE}', '`${domain} is refused again. ${APPLIED_NOTE}`', '`Block known trackers is on. ${APPLIED_NOTE}`']) {
    assert.ok(app.includes(use), use);
  }
  assert.doesNotMatch(app + html, /within a few seconds/);
});
