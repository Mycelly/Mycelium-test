// @ts-nocheck -- node:test types need @types/node, which the app does not install.
// devices.ts with in-memory secure store, recorded share sheet and the real Worker code. Fake data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { store } from './stubs/expo-secure-store.mjs';
import { shared } from './stubs/react-native.mjs';
import * as devices from '../devices';
import * as sel from '../../ui/deviceSelection';
import { fetchContacts } from '../index';
import { blockMyceliumDomain, createMyceliumSecret, fetchShield, MYCELIUM_SERVER, setShield } from '../server';

const { default: worker } = await import(new URL('../../../../server/src/index.ts', import.meta.url).href);
const sql = new DatabaseSync(':memory:');
sql.exec(readFileSync(new URL('../../../../server/schema.sql', import.meta.url), 'utf8'));
const DB = {
  prepare(q) {
    let vals = [];
    const s = { bind: (...v) => ((vals = v), s), run: async () => sql.prepare(q).run(...vals), all: async () => ({ results: sql.prepare(q).all(...vals) }) };
    return s;
  },
};
const env = { DB, UPSTREAM: 'https://upstream.test/dns-query' };
globalThis.fetch = async (url, init) => worker.fetch(new Request(url, init), env, { waitUntil() {} });

test('this phone: created once, never replaced, keeps the task 3 keys', async () => {
  store.clear();
  const a = await devices.ensureThisDevice();
  const b = await devices.ensureThisDevice();
  assert.equal(a.device.id, b.device.id);
  assert.equal(a.config.apiKey, b.config.apiKey);
  assert.equal(store.get('myceliumId'), a.device.id);
  assert.equal(store.get('myceliumSecret'), a.config.apiKey);
  assert.equal(a.device.self, true);
});

test('add, rename, list, config, remove; events fire', async () => {
  store.clear();
  let events = 0;
  const off = devices.onDevicesChanged(() => events++);
  await devices.ensureThisDevice();
  const mac = await devices.addDevice('  Mac   Book ');
  assert.equal(mac.name, 'Mac Book');
  await devices.renameDevice(mac.id, 'MacBook');
  const list = await devices.listDevices();
  assert.deepEqual(list.map((d) => [d.name, d.self]), [['This phone', true], ['MacBook', false]]);
  const cfg = await devices.deviceConfig(mac.id);
  assert.equal(cfg.profileId, mac.id);
  assert.notEqual(cfg.apiKey, (await devices.deviceConfig(list[0].id)).apiKey);
  assert.equal((await devices.deviceForConfig(cfg)).name, 'MacBook');
  await assert.rejects(devices.addDevice('   '), /Give the device a name/);
  await devices.removeDevice(mac.id);
  assert.equal(await devices.deviceConfig(mac.id), null);
  assert.equal([...store.keys()].some((k) => k.includes(mac.id)), false);
  assert.ok(events >= 4);
  off();
});

test('share sheet gets the install page link only, never the secret', async () => {
  store.clear();
  shared.length = 0;
  const d = await devices.addDevice('iPad');
  await devices.shareDeviceProfile(d);
  const text = JSON.stringify(shared);
  assert.ok(text.includes(`${MYCELIUM_SERVER}/install/${d.id}`));
  // The shared link opens a working page with this device's profile button.
  const page = await worker.fetch(new Request(`${MYCELIUM_SERVER}/install/${d.id}`), env, { waitUntil() {} });
  assert.equal(page.status, 200);
  assert.ok((await page.text()).includes(`href="/profile/${d.id}"`));
  assert.equal(text.includes((await devices.deviceConfig(d.id)).apiKey), false);
});

test("each device's lookups stay separate", async () => {
  store.clear();
  const me = await devices.ensureThisDevice();
  const mac = await devices.addDevice('MacBook');
  const now = Math.floor(Date.now() / 1000);
  sql.prepare('INSERT INTO lookups (id, ts, domain) VALUES (?, ?, ?)').run(me.device.id, now, 'phone.example');
  sql.prepare('INSERT INTO lookups (id, ts, domain) VALUES (?, ?, ?)').run(mac.id, now, 'youtube.com');
  const phone = await fetchContacts(me.config, '-1h');
  const laptop = await fetchContacts(await devices.deviceConfig(mac.id), '-1h');
  assert.deepEqual(phone.map((c) => c.domain), ['phone.example']);
  assert.deepEqual(laptop.map((c) => c.domain), ['youtube.com']);
});

test('remove and reset also empty the block list on the server; offline they still finish', async () => {
  store.clear();
  // The server's internal version row ("~v:...") is not part of the list.
  const blocked = (id) => sql.prepare("SELECT domain FROM blocks WHERE id = ? AND domain NOT LIKE '~v:%'").all(id).map((r) => r.domain);
  const me = await devices.ensureThisDevice();
  const mac = await devices.addDevice('MacBook');
  const macCfg = await devices.deviceConfig(mac.id);
  for (const d of ['doubleclick.net', 'facebook.net']) {
    await blockMyceliumDomain(macCfg, d);
    await blockMyceliumDomain(me.config, d);
  }
  assert.equal(await devices.removeDevice(mac.id), true);
  assert.deepEqual(blocked(mac.id), []);
  assert.equal(blocked(me.device.id).length, 2); // other devices untouched
  assert.equal(await devices.resetThisDevice(), true);
  assert.deepEqual(blocked(me.device.id), []);
  assert.deepEqual(sql.prepare('SELECT domain FROM blocks WHERE id = ?').all(me.device.id), []); // no version row left either
  assert.equal(store.has('myceliumSecret'), false);

  const again = await devices.ensureThisDevice();
  await blockMyceliumDomain(again.config, 'a.test');
  const real = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new TypeError('Network request failed');
  };
  try {
    assert.equal(await devices.resetThisDevice(), false);
  } finally {
    globalThis.fetch = real;
  }
  assert.equal(store.has('myceliumSecret'), false); // reset still happened
});

test('max devices', async () => {
  store.clear();
  for (let i = 0; i < devices.MAX_DEVICES; i++) await devices.addDevice(`D${i}`);
  await assert.rejects(devices.addDevice('one more'), /up to 10 devices/);
});

test("website recovery key: same ID and lists as the website; reset leaves the website's Shield and list alone", async () => {
  store.clear();
  const blocked = (id) => sql.prepare("SELECT domain FROM blocks WHERE id = ? AND domain NOT LIKE '~v:%'").all(id).map((r) => r.domain).sort();
  const own = await devices.ensureThisDevice();
  await setShield(own.config, true);
  await blockMyceliumDomain(own.config, 'facebook.net');

  const web = await createMyceliumSecret();
  const webCfg = { profileId: web.id, apiKey: web.secret };
  await setShield(webCfg, true);
  await blockMyceliumDomain(webCfg, 'doubleclick.net');

  await assert.rejects(devices.adoptRecoveryKey('not a key'), /not a Mycelium recovery key/);
  await assert.rejects(devices.inspectRecoveryKey('not a key'), /not a Mycelium recovery key/);
  assert.deepEqual(await devices.inspectRecoveryKey(` ${web.secret} `), { id: web.id, known: true });
  assert.equal((await devices.inspectRecoveryKey('A'.repeat(43))).known, false); // well-formed but wrong: nothing on the server
  const looked = await createMyceliumSecret(); // only a lookup, no lists
  await fetch(`${MYCELIUM_SERVER}/dns-query/${looked.id}?dns=AAABAAABAAAAAAAAB2V4YW1wbGUDY29tAAABAAE`);
  assert.equal((await devices.inspectRecoveryKey(looked.secret)).known, true);
  assert.equal(store.get('myceliumSecret'), own.config.apiKey); // checking never replaces this phone's ID
  const got = await devices.adoptRecoveryKey(`  ${web.secret}\n`);
  assert.equal(got.device.id, web.id);
  assert.equal(got.device.fromWebsite, true);
  assert.deepEqual(got.config, webCfg);
  assert.equal(got.replaced, own.device.id);
  assert.equal(got.cleared, true);
  assert.deepEqual(blocked(own.device.id), []); // the replaced own ID: Shield off, list empty
  const me = (await devices.listDevices())[0];
  assert.deepEqual([me.id, me.self, me.fromWebsite], [web.id, true, true]);
  assert.equal(store.get('myceliumSecret'), web.secret);
  assert.deepEqual((await devices.ensureThisDevice()).config, webCfg); // never replaced by a new ID

  assert.equal(await devices.resetThisDevice(), true);
  assert.equal(store.has('myceliumSecret'), false);
  assert.equal(store.has('myceliumFromWebsite'), false);
  assert.deepEqual(blocked(web.id), ['doubleclick.net', '~shield']); // the website keeps working
  assert.deepEqual(await fetchShield(webCfg), { on: true, allow: [] });
});

test('reset of an own ID also turns Shield off', async () => {
  store.clear();
  const me = await devices.ensureThisDevice();
  await setShield(me.config, true);
  assert.equal(await devices.resetThisDevice(), true);
  assert.deepEqual(sql.prepare('SELECT domain FROM blocks WHERE id = ?').all(me.device.id), []);
});

test('laptop: added once, DoH link has only the ID, its DoH lookups stay its own, merged timeline is tagged', async () => {
  store.clear();
  const me = await devices.ensureThisDevice();
  assert.equal(devices.findLaptop(await devices.listDevices()), null);
  await devices.addDevice('iPad');
  assert.equal(devices.findLaptop(await devices.listDevices()), null);
  const laptop = await devices.ensureLaptop();
  assert.equal(laptop.name, 'Laptop');
  assert.equal((await devices.ensureLaptop()).id, laptop.id);
  const url = devices.deviceDohUrl(laptop.id);
  assert.equal(url, `${MYCELIUM_SERVER}/dns-query/${laptop.id}`);
  assert.ok(!url.includes((await devices.deviceConfig(laptop.id)).apiKey));
  // example.com A query, sent to the laptop's link only
  await fetch(`${url}?dns=AAABAAABAAAAAAAAB2V4YW1wbGUDY29tAAABAAE`); // example.com; the fake upstream answers 404, the lookup is still logged
  const lap = await fetchContacts(await devices.deviceConfig(laptop.id), '-1h');
  const phone = await fetchContacts(me.config, '-1h');
  assert.deepEqual(lap.map((c) => c.domain), ['example.com']);
  assert.deepEqual(phone, []);
  const merged = sel.mergeTimeline([
    { device: 'iPhone', contacts: [{ domain: 'a.example', company: null, category: null, timestamp: '2026-11-29T10:00:00Z', status: 'default' }] },
    { device: 'Laptop', contacts: [{ domain: 'b.example', company: null, category: null, timestamp: '2026-11-29T11:00:00Z', status: 'default' }] },
  ]);
  assert.deepEqual(merged.map((r) => [r.device, r.domain]), [['Laptop', 'b.example'], ['iPhone', 'a.example']]);
  assert.equal(sel.mergeTimeline([{ device: 'x', contacts: [merged[0], merged[1]] }], 1).length, 1);
});

test('all devices: both devices merged and tagged; selection names for the Jetson; demo laptop data', async () => {
  store.clear();
  const me = await devices.ensureThisDevice();
  const lap = await devices.ensureLaptop();
  const now = Math.floor(Date.now() / 1000);
  sql.prepare('INSERT INTO lookups (id, ts, domain) VALUES (?, ?, ?)').run(me.device.id, now - 5, 'phone.example');
  sql.prepare('INSERT INTO lookups (id, ts, domain) VALUES (?, ?, ?)').run(lap.id, now, 'laptop.example');
  const all = await devices.fetchAllDevices('iPhone');
  assert.deepEqual(all.map((r) => [r.device, r.domain]), [['Laptop', 'laptop.example'], ['iPhone', 'phone.example']]);

  const laptop = { id: lap.id, name: 'Laptop' };
  const base = { demo: false, configId: me.device.id, selfId: me.device.id, laptop };
  assert.deepEqual(sel.selectionFor({ ...base, view: 'phone' }), { view: 'phone', id: me.device.id, name: 'This phone' });
  assert.deepEqual(sel.selectionFor({ ...base, configId: lap.id, view: 'laptop' }), { view: 'laptop', id: lap.id, name: 'Laptop' });
  assert.deepEqual(sel.selectionFor({ ...base, view: 'all' }), { view: 'all', id: null, name: 'All devices' });
  // live phone/laptop follow the saved config; "all" needs a laptop
  assert.equal(sel.selectionFor({ ...base, configId: lap.id, view: 'phone' }).view, 'laptop');
  assert.equal(sel.selectionFor({ ...base, laptop: null, view: 'all' }).view, 'phone');
  assert.equal(sel.selectionFor({ ...base, demo: true, view: 'laptop' }).name, 'Demo laptop');
  assert.equal(sel.selectionFor({ ...base, demo: true, view: 'phone' }).id, null);

  const demoAll = sel.demoContactsFor('all', 'iPhone');
  assert.ok(demoAll.some((r) => r.device === 'iPhone') && demoAll.some((r) => r.device === 'Laptop'));
  assert.equal(demoAll.length, sel.demoContactsFor('phone', 'iPhone').length + sel.demoLaptopContacts.length);
  assert.ok(sel.demoLaptopContacts.every((c) => c.timestamp <= sel.DEMO_UPDATED_AT));
  sel.publishDevice({ view: 'laptop', id: lap.id, name: 'Laptop' });
  assert.equal(sel.currentDevice().name, 'Laptop');
});
