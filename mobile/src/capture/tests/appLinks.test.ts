// @ts-nocheck -- node:test types need @types/node, which the app does not install.
// App links: report pairs, timing guesses with thresholds, user choices, unknown group, storage, Apple lookup. Fake data only.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { files } from './stubs/expo-file-system.mjs';
import { deleteAppInfo, getAppInfo, parseLookup, requestAppInfo, shortName } from '../appInfo';
import { addReport, appsView, learnFromTiming, linksFor, MIN_TOGETHER, NO_LINKS, setUserApp } from '../appLinks';
import { deleteAppLinks, getAppLinks, loadAppLinks, updateAppLinks } from '../appLinkStore';
import { parsePrivacyReport } from '../privacyReport';
import { toContact } from '../nextdns';

const T0 = Date.parse('2026-12-01T10:00:00Z');
const at = (s) => new Date(T0 + s * 1000).toISOString();
const look = (s, domain) => toContact({ timestamp: at(s), domain });
const rep = (app, domain, s = 0) => ({ ...look(s, domain), app });
const PHOTO = 'com.example.photo';
const SHOP = 'com.example.shop';
const base = addReport(NO_LINKS, [rep(PHOTO, 'api.photo.example'), rep(SHOP, 'api.shop.example')]).links;
/** `n` moments, 2 minutes apart: the app's own domain, and 2 s later the unknown one. */
const together = (n, domain, anchor = 'api.photo.example', start = 0) =>
  Array.from({ length: n }, (_, i) => [look(start + i * 120, anchor), look(start + i * 120 + 2, domain)]).flat();
const END = look(100_000, 'end.example'); // later lookup, so everything before it is settled

test('report import: every app + domain pair is saved, imports add up, newest time wins', () => {
  const row = (bundleID, domain, timeStamp, hits = 1) => JSON.stringify({ type: 'networkActivity', bundleID, domain, timeStamp, hits });
  const first = addReport(NO_LINKS, parsePrivacyReport([row(PHOTO, 'App-Measurement.com.', at(0), 5), row(PHOTO, 'cdn.example', at(1)), row(SHOP, 'app-measurement.com', at(2))].join('\n')));
  assert.equal(first.added, 3);
  assert.deepEqual(linksFor(first.links, 'APP-measurement.com').map((l) => [l.app, l.from, l.confirmed]), [[PHOTO, 'report', true], [SHOP, 'report', true]]);
  const second = addReport(first.links, [rep(PHOTO, 'app-measurement.com', 50), rep(PHOTO, 'cdn.example', -50), rep('com.example.new', 'cdn.example', 3)]);
  assert.equal(second.added, 1);
  assert.equal(second.links.report['app-measurement.com'][PHOTO], at(50));
  assert.equal(second.links.report['cdn.example'][PHOTO], at(1));
  assert.equal(second.links.report['app-measurement.com'][SHOP], at(2));
  assert.equal(first.links.report['cdn.example']['com.example.new'], undefined, 'input is not changed');
});

test('timing: no guess below the threshold, a probable one at it', () => {
  const few = learnFromTiming(base, [...together(MIN_TOGETHER - 1, 'api.mixpanel.com'), END]);
  assert.deepEqual(linksFor(few, 'api.mixpanel.com'), []);
  const enough = learnFromTiming(base, [...together(MIN_TOGETHER, 'api.mixpanel.com'), END]);
  assert.deepEqual(linksFor(enough, 'api.mixpanel.com'), [{ app: PHOTO, from: 'timing', confirmed: false, together: 4, seen: 4 }]);
});

test('timing: a burst is one moment, and loading the same day again counts nothing twice', () => {
  const burst = [look(0, 'api.photo.example'), ...Array.from({ length: 20 }, (_, i) => look(i * 0.2, 'api.mixpanel.com')), END];
  assert.equal(learnFromTiming(base, burst).evidence['api.mixpanel.com'].seen, 1);
  const day = [...together(3, 'api.mixpanel.com'), END];
  const once = learnFromTiming(base, day);
  assert.equal(learnFromTiming(once, day), once);
  const more = learnFromTiming(once, [...day, ...together(1, 'api.mixpanel.com', 'api.photo.example', 100_200), look(200_000, 'end.example')]);
  assert.deepEqual(more.evidence['api.mixpanel.com'].apps, { [PHOTO]: 4 });
});

test('timing: a domain that is mostly looked up alone, or too far away, gets no guess', () => {
  const alone = Array.from({ length: 6 }, (_, i) => look(5000 + i * 120, 'api.mixpanel.com'));
  const l = learnFromTiming(base, [...together(5, 'api.mixpanel.com'), ...alone, END]);
  assert.deepEqual(l.evidence['api.mixpanel.com'], { seen: 11, last: T0 + 5600_000, apps: { [PHOTO]: 5 } });
  assert.deepEqual(linksFor(l, 'api.mixpanel.com'), []);
  const far = Array.from({ length: 6 }, (_, i) => [look(i * 120, 'api.photo.example'), look(i * 120 + 6, 'api.mixpanel.com')]).flat();
  assert.deepEqual(linksFor(learnFromTiming(base, [...far, END]), 'api.mixpanel.com'), []);
});

test('timing: domains shared by several apps and guesses themselves prove nothing; a tie is no guess', () => {
  const shared = addReport(base, [rep(PHOTO, 'shared.example'), rep(SHOP, 'shared.example')]).links;
  assert.deepEqual(learnFromTiming(shared, [...together(6, 'api.mixpanel.com', 'shared.example'), END]).evidence, {});
  const guessed = learnFromTiming(base, [...together(5, 'guess.example'), END]);
  assert.equal(linksFor(guessed, 'guess.example').length, 1);
  const chained = learnFromTiming(guessed, [...together(6, 'api.mixpanel.com', 'guess.example', 101_000), look(200_000, 'api.photo.example')]);
  assert.deepEqual(linksFor(chained, 'api.mixpanel.com'), []);
  const both = Array.from({ length: 5 }, (_, i) => [look(i * 120, 'api.photo.example'), look(i * 120, 'api.shop.example'), look(i * 120 + 1, 'api.mixpanel.com')]).flat();
  assert.deepEqual(linksFor(learnFromTiming(base, [...both, END]), 'api.mixpanel.com'), []);
});

test('the newest seconds wait for the next load', () => {
  const l = learnFromTiming(base, [look(0, 'api.photo.example'), look(60, 'api.mixpanel.com')]);
  assert.equal(l.evidence['api.mixpanel.com'], undefined);
  const next = learnFromTiming(l, [look(0, 'api.photo.example'), look(60, 'api.mixpanel.com'), look(62, 'api.photo.example'), END]);
  assert.deepEqual(next.evidence['api.mixpanel.com'].apps, { [PHOTO]: 1 });
});

test('user choice and report beat guesses; removing the choice brings learning back', () => {
  const day = [...together(8, 'api.mixpanel.com'), END];
  const guessed = learnFromTiming(base, day);
  const picked = learnFromTiming(setUserApp(guessed, 'API.mixpanel.com.', SHOP), day);
  assert.deepEqual(linksFor(picked, 'api.mixpanel.com'), [{ app: SHOP, from: 'user', confirmed: true }]);
  const removed = learnFromTiming(setUserApp(picked, 'api.mixpanel.com', null), day);
  assert.deepEqual(linksFor(removed, 'api.mixpanel.com').map((l) => [l.app, l.confirmed]), [[PHOTO, false]]);
  const reported = addReport(guessed, [rep(SHOP, 'api.mixpanel.com')]).links;
  assert.deepEqual(linksFor(reported, 'api.mixpanel.com').map((l) => [l.app, l.from]), [[SHOP, 'report']]);
});

test('apps view: most tracker companies first, confirmed and probable apart, shared lookups not credited', () => {
  let l = addReport(NO_LINKS, [
    rep(PHOTO, 'api.photo.example'), rep(PHOTO, 'app-measurement.com', 5), rep(SHOP, 'app-measurement.com', 6),
    rep(SHOP, 'graph.facebook.com', 7), rep(SHOP, 'api2.branch.io', 8),
  ]).links;
  const contacts = [...together(5, 'api.mixpanel.com'), look(9000, 'app-measurement.com'), look(9500, 'graph.facebook.com'), END];
  l = learnFromTiming(l, contacts);
  const v = appsView(l, contacts);
  assert.deepEqual(v.apps.map((a) => [a.app, a.confirmed, a.probable]), [[SHOP, ['Branch', 'Google', 'Meta'], []], [PHOTO, ['Google'], ['Mixpanel']]]);
  const shop = v.apps[0];
  assert.equal(shop.domains.find((d) => d.domain === 'graph.facebook.com').lastSeen, at(9500), 'only this app uses it: the live time counts');
  const ga = shop.domains.find((d) => d.domain === 'app-measurement.com');
  assert.deepEqual([ga.lastSeen, ga.alsoUsedBy], [at(6), 1], 'two apps use it: only the report time counts');
  assert.equal(v.apps[1].otherDomains, 1);
});

test('unknown group: only tracker lookups without any link; a choice moves them to the app', () => {
  const contacts = [look(1, 'api.mixpanel.com'), look(2, 'api.mixpanel.com'), look(3, 'graph.facebook.com'), look(4, 'not-a-tracker.example'), look(5, 'app-measurement.com')];
  const l = addReport(NO_LINKS, [rep(PHOTO, 'app-measurement.com')]).links;
  const v = appsView(l, contacts);
  assert.deepEqual(v.unknown.map((u) => [u.domain, u.hits]), [['api.mixpanel.com', 2], ['graph.facebook.com', 1]]);
  assert.equal(v.unknownLookups, 3);
  const after = appsView(setUserApp(l, 'api.mixpanel.com', SHOP), contacts);
  assert.equal(after.unknownLookups, 1);
  assert.deepEqual(after.apps.find((a) => a.app === SHOP).confirmed, ['Mixpanel']);
  assert.deepEqual(appsView(NO_LINKS, []), { apps: [], unknown: [], unknownLookups: 0 });
});

// --- storage + Apple lookup ---
let calls = [];
let reply = () => ({ ok: true, json: async () => ({ results: [] }) });
const settle = () => new Promise((r) => setTimeout(r, 400));
beforeEach(async () => {
  await deleteAppLinks();
  calls = [];
  globalThis.fetch = async (url) => { calls.push(String(url)); return reply(String(url)); };
});

test('store: saved on the phone, delete removes links and app names, nothing is sent', async () => {
  assert.equal(await loadAppLinks(), NO_LINKS);
  await updateAppLinks((l) => addReport(l, [rep(PHOTO, 'app-measurement.com')]).links);
  assert.deepEqual(JSON.parse(files.get('file:///doc/app-links.json')), getAppLinks());
  await deleteAppLinks();
  assert.equal(getAppLinks(), NO_LINKS);
  assert.equal([...files.keys()].some((k) => /app-(links|info)/.test(k)), false);
  assert.equal(calls.length, 0);
});

test('Apple lookup: one request for many apps, each app once, not found is remembered', async () => {
  reply = () => ({ ok: true, json: async () => ({ results: [{ bundleId: PHOTO, trackName: 'Photo - Edit & Share', artworkUrl100: 'https://is1-ssl.mzstatic.com/a.jpg' }] }) });
  await Promise.all([requestAppInfo(PHOTO), requestAppInfo(SHOP), requestAppInfo(PHOTO), requestAppInfo('name:My app')]);
  await settle();
  assert.deepEqual(calls, [`https://itunes.apple.com/lookup?limit=200&bundleId=${PHOTO},${SHOP}`]);
  assert.deepEqual(getAppInfo(PHOTO), { found: true, name: 'Photo', icon: 'https://is1-ssl.mzstatic.com/a.jpg' });
  assert.deepEqual(getAppInfo(SHOP), { found: false });
  await requestAppInfo(PHOTO);
  await requestAppInfo(SHOP);
  await settle();
  assert.equal(calls.length, 1);
});

test('Apple lookup: a failed request is not saved as "not found"; a late answer after delete is dropped', async () => {
  reply = () => { throw new Error('offline'); };
  await requestAppInfo(PHOTO);
  await settle();
  assert.equal(getAppInfo(PHOTO), null);
  await deleteAppInfo();
  let answer;
  reply = () => new Promise((r) => { answer = r; });
  await requestAppInfo(PHOTO);
  await settle();
  await deleteAppInfo();
  answer({ ok: true, json: async () => ({ results: [{ bundleId: PHOTO, trackName: 'Photo' }] }) });
  await settle();
  assert.equal(getAppInfo(PHOTO), null);
});

test('lookup reply: short names, only Apple icon addresses', () => {
  assert.equal(shortName('TikTok - Videos, Shop & LIVE'), 'TikTok');
  assert.equal(shortName('Uber Eats: Food Delivery'), 'Uber Eats');
  assert.equal(shortName('X'), 'X');
  assert.deepEqual(parseLookup({ results: [{ bundleId: 'COM.a', trackName: 'A', artworkUrl100: 'http://evil.example/x.png' }] }, ['com.a']).get('com.a'), { found: true, name: 'A' });
  assert.throws(() => parseLookup({ error: 1 }, ['com.a']));
});
