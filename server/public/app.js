// Mycelium website. The recovery key (stored as mycelium.secret) stays in this browser's localStorage and is sent only
// in the Authorization header, never in a URL. Home Screen apps on iOS have their own storage: the key is pasted there.
import {
  batchSummary, coveredBy, loadReport, reportApps, reportIndex, reportRange, reportRows, saveReport, BLOCK_MAX, blockAllPlan, blocksApi, companyCards, deriveId, hasLookups, hourlySeries,
  mergeLogs, needsBlocking, parsePrivacyReport, parseRecoveryKey, parseTrackers, readLogs, requestJson, runBatch, SECRET_RE, shieldApi,
  summarize, trackerDomains,
} from './lib.js';

// mycelium.report: only app, domain, count and dates from an App Privacy Report. Never uploaded; Forget deletes it.
const KEY = { secret: 'mycelium.secret', id: 'mycelium.id', stage: 'mycelium.stage', report: 'mycelium.report' };
const EVERY_MS = 10_000;
const WAIT_MS = 5_000;
const MAX_DELAY_MS = 60_000;
const LATE_MS = 5_000;
const DAY_MS = 24 * 3600_000;
const MAX_PAGES = 20;
const DOMAINS_SHOWN = 4;
const RELOAD_NOTE = 'The iPhone picks it up within about 20 seconds; a site that is already open keeps its connection until Safari closes it.';
const BLOCK_NOTE = `The server applies it at once. ${RELOAD_NOTE}`;
const UNBLOCK_NOTE = BLOCK_NOTE;
/** After a change the server confirmed. Measured on an iPhone: iOS serves its expired answer ~20 s, Safari keeps open connections. */
const APPLIED_NOTE = `Applied on the server. ${RELOAD_NOTE}`;
const STOP_PATH = 'Settings > General > VPN & Device Management';
const SHIELD_ON_NOTE = `Block known trackers is on. ${APPLIED_NOTE}`;
const SHIELD_OFF_NOTE = `Block known trackers is off. Only domains on your block list are blocked. ${APPLIED_NOTE}`;

const $ = (id) => document.getElementById(id);
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); return true; } catch { return false; } },
  del: (k) => { try { localStorage.removeItem(k); } catch {} },
};
const CATEGORY = { ads: 'Advertising', analytics: 'Analytics', fingerprinting: 'Fingerprinting', social: 'Social' };
export const profileName = (id) => `Mycelium DNS · ${id.slice(0, 4)}`;
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const since24h = () => new Date(Date.now() - DAY_MS).toISOString();
const standalone = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function show(id, text) {
  const e = $(id);
  if (text !== undefined) e.textContent = text;
  e.hidden = false;
}
const hide = (id) => ($(id).hidden = true);

/** The one status indicator (top right). kind: 'live' | 'wait' | 'error' | 'idle'; null hides it. */
function setStatus(kind, text) {
  $('status').hidden = !kind;
  if (!kind) return;
  $('status-dot').className = `dot ${kind}`;
  if ($('status-text').textContent !== text) $('status-text').textContent = text;
}

let trackers = null;
async function loadTrackers() {
  if (trackers) return trackers;
  const { res, body } = await requestJson('/trackers.json');
  if (!res.ok || !body || typeof body !== 'object') throw new Error('Could not load the tracker list.');
  return (trackers = parseTrackers(body));
}

// ---- Confirm sheet (falls back to confirm() without <dialog>) ----

function ask({ title, text, ok }) {
  const d = $('sheet');
  if (typeof d.showModal !== 'function') return Promise.resolve(confirm(`${title}\n\n${text}`));
  if (d.open) return Promise.resolve(false);
  const back = document.activeElement;
  $('sheet-title').textContent = title;
  $('sheet-text').textContent = text;
  $('sheet-ok').textContent = ok;
  return new Promise((resolve) => {
    const done = (v) => {
      $('sheet-ok').onclick = $('sheet-cancel').onclick = d.oncancel = null;
      d.close();
      if (back instanceof HTMLElement && back.isConnected) back.focus();
      resolve(v);
    };
    $('sheet-ok').onclick = () => done(true);
    $('sheet-cancel').onclick = () => done(false);
    d.oncancel = (e) => {
      e.preventDefault();
      done(false);
    };
    d.showModal();
    $('sheet-cancel').focus();
  });
}

// ---- Screens: intro (Start) -> install (waits for the first lookup) -> dash (results) ----

function render() {
  const id = store.get(KEY.id);
  const secret = store.get(KEY.secret);
  const ok = id && secret && SECRET_RE.test(secret);
  const stage = ok ? (store.get(KEY.stage) === 'dash' ? 'dash' : 'install') : 'intro';
  for (const s of ['intro', 'install', 'dash']) $(s).hidden = s !== stage;
  // One copy of the privacy text and of the report import, moved to the screen that shows them.
  $(stage === 'dash' ? 'privacy-slot' : 'details-body').append($('privacy-text'));
  $(stage === 'dash' ? 'report-slot-dash' : 'report-slot-intro').append($('report'));
  if (id) for (const e of document.querySelectorAll('.profile-name')) e.textContent = profileName(id);
  if (stage !== 'dash') live.stop();
  if (stage !== 'install') waiter.stop();
  if (stage === 'intro') {
    const ios = /iPhone|iPad|Macintosh/.test(navigator.userAgent) && 'ontouchend' in document;
    $('not-iphone').hidden = ios;
    $('home-note').hidden = !standalone();
    $('restore-hint').hidden = standalone();
    if (standalone()) $('restore-box').open = true;
    $('paste').hidden = typeof navigator.clipboard?.readText !== 'function';
    setStatus(null);
  }
  if (stage === 'install') {
    $('profile-link').href = `/profile/${id}`;
    waiter.start(secret);
  }
  if (stage === 'dash') {
    $('my-id').textContent = id;
    $('home-tip').hidden = standalone();
    blocks.start(secret);
    live.start(secret);
  }
  drawReport();
}

function go(stage) {
  store.set(KEY.stage, stage);
  render();
  window.scrollTo(0, 0);
}

async function save(secret, id) {
  if (!store.set(KEY.secret, secret) || !store.set(KEY.id, id)) throw new Error('Safari did not let this page save data. Private Browsing is not supported.');
}

// Start: create the ID, show the install steps, then start the profile download. WebKit lets a tap's navigation
// follow a fetch (up to 10 s); if Safari shows nothing anyway, the Download profile button is the fallback.
$('create').addEventListener('click', async () => {
  const btn = $('create');
  hide('create-error');
  if (store.get(KEY.secret)) return render(); // never replace a saved key
  btn.disabled = true;
  btn.textContent = 'Starting…';
  try {
    let res;
    let body;
    try {
      ({ res, body } = await requestJson('/new', { method: 'POST' }));
    } catch (e) {
      throw new Error(`${e.message} Check the internet connection.`);
    }
    if (!res.ok || !SECRET_RE.test(body.secret) || (await deriveId(body.secret)) !== body.id) throw new Error('The server could not create an ID. Try again.');
    // Saved before the profile exists, so trackers are refused from the very first lookup.
    if ($('shield-start').checked) {
      try {
        await shieldApi(body.secret).set(true);
      } catch (e) {
        throw new Error(`Could not switch on Block known trackers. ${e.message} Nothing was saved. Try again, or switch it off to start without it.`);
      }
    }
    await save(body.secret, body.id);
    go('install');
    location.assign(`/profile/${body.id}`);
  } catch (e) {
    show('create-error', e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Start';
  }
});

$('paste').addEventListener('click', async () => {
  hide('restore-error');
  try {
    $('restore-input').value = (await navigator.clipboard.readText()).trim();
  } catch {
    show('restore-error', 'Pasting was blocked. Touch and hold the field, then tap Paste.');
  }
});

$('restore').addEventListener('click', async () => {
  hide('restore-error');
  const secret = parseRecoveryKey($('restore-input').value);
  if (!secret) return show('restore-error', 'That is not a Mycelium recovery key. It has 43 letters, digits, - and _.');
  try {
    await save(secret, await deriveId(secret));
    $('restore-input').value = '';
    go('dash');
  } catch (e) {
    show('restore-error', e.message);
  }
});

$('skip').addEventListener('click', () => go('dash'));
$('show-install').addEventListener('click', () => go('install'));

$('copy-secret').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(store.get(KEY.secret) ?? '');
    show('copy-note', 'Copied. Keep it private: anyone with it can read your lookups and change your block list.');
  } catch {
    show('copy-note', 'Copying was blocked by the browser.');
  }
});

// Forget: the block list goes first, or the profile keeps blocking with nobody able to change the list.
$('forget').addEventListener('click', async () => {
  hide('forget-error');
  hide('forget-anyway');
  const ok = await ask({
    title: 'Forget on this browser?',
    text: `First Block known trackers, your allowed domains and your block list are removed from the server, so the profile stops blocking. Then your ID, recovery key and report data are deleted from this browser. Without the key you cannot read these lookups again; the server deletes them after 24 hours. The profile keeps sending lookups until you remove it in ${STOP_PATH}.`,
    ok: 'Remove and forget',
  });
  if (!ok) return;
  const btn = $('forget');
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Removing block list…';
  try {
    try {
      await blocks.sapi.clear();
    } catch (e) {
      return forgetFailed(`Could not switch off Block known trackers (${e.message}).`);
    }
    let list;
    try {
      list = await blocks.api.list();
    } catch (e) {
      return forgetFailed(`Could not read your block list (${e.message}).`);
    }
    const r = await runBatch(list, (d) => blocks.api.remove(d));
    const left = r.failed.length + r.notSent.length;
    if (left) return forgetFailed(`Could not remove ${left} of ${plural(list.length, 'domain')} from your block list (${r.failed[0]?.error?.message ?? 'not sent'}).`);
    forgetNow();
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
});

function forgetFailed(why) {
  show('forget-error', `${why} Nothing was forgotten on this browser, so you can try again. If you forget anyway, the profile keeps blocking until you remove it in ${STOP_PATH}.`);
  show('forget-anyway');
}

$('forget-anyway').addEventListener('click', async () => {
  const ok = await ask({
    title: 'Forget anyway?',
    text: `What is left of your block list and Block known trackers stays on the server, and the profile keeps blocking until you remove the profile in ${STOP_PATH}. Without the recovery key nobody can change it.`,
    ok: 'Forget anyway',
  });
  if (ok) forgetNow();
});

function forgetNow() {
  for (const k of Object.values(KEY)) store.del(k);
  hide('forget-error');
  hide('forget-anyway');
  hide('copy-note');
  $('fold-privacy').open = false;
  blocks.stop();
  report.rows = [];
  report.version++;
  render();
  window.scrollTo(0, 0);
}

// ---- Install: check for the first lookup every 5 s and on return to the page ----

const waiter = (() => {
  let secret = null;
  let timer = null;
  let gen = 0;
  let fails = 0;

  async function tick(g) {
    if (g !== gen) return;
    clearTimeout(timer);
    let delay = WAIT_MS;
    try {
      const found = await hasLookups(secret);
      if (g !== gen) return;
      fails = 0;
      if (found) return go('dash');
      setStatus('wait', 'Waiting for the first lookup');
    } catch (e) {
      if (g !== gen) return;
      // One miss is quiet (the profile download or the switch to Settings can drop a request).
      fails++;
      if (fails > 1) {
        delay = Math.min(WAIT_MS * 2 ** (fails - 1), MAX_DELAY_MS);
        setStatus('error', `${e.message} Trying again in ${delay / 1000} s.`);
      }
    }
    if (g === gen && document.visibilityState === 'visible') timer = setTimeout(() => tick(g), delay);
  }

  return {
    start(s) {
      if (secret === s) return;
      secret = s;
      fails = 0;
      gen++;
      setStatus('wait', 'Waiting for the first lookup');
      tick(gen);
    },
    stop() {
      gen++;
      clearTimeout(timer);
      secret = null;
    },
    wake() {
      if (secret && !$('install').hidden) {
        gen++;
        tick(gen);
      }
    },
  };
})();

// ---- Block list (Mycelium server: only your own list counts as blocked) ----

const blocks = {
  api: null,
  sapi: null,
  secret: null,
  /** Block known trackers (Shield): { on, allow: Set of Allow exceptions }. */
  shield: { on: false, allow: new Set() },
  gen: 0,
  list: new Set(),
  ready: false,
  error: '',
  pending: new Set(),
  busy: false,
  /** Last result: { where: company name or 'all', text, error }. */
  note: null,
  start(secret) {
    if (this.secret === secret && this.api) return;
    this.stop();
    this.secret = secret;
    this.api = blocksApi(secret);
    this.sapi = shieldApi(secret);
    this.load();
  },
  stop() {
    this.gen++;
    Object.assign(this, { api: null, sapi: null, secret: null, list: new Set(), shield: { on: false, allow: new Set() }, ready: false, error: '', pending: new Set(), busy: false, note: null });
  },
  loads: 0,
  /** Reads the list. Only the newest read counts; a slow older one never overwrites it. */
  async load() {
    const g = this.gen;
    const n = ++this.loads;
    if (!this.api) return;
    try {
      const [list, shield] = await Promise.all([this.api.list(), this.sapi.get()]);
      if (g !== this.gen || n !== this.loads) return;
      Object.assign(this, { list: new Set(list), shield: { on: shield.on, allow: new Set(shield.allow) }, ready: true, error: '' });
    } catch (e) {
      if (g !== this.gen || n !== this.loads) return;
      if (!this.ready) this.error = e.message;
    }
    draw();
  },
};

const say = (where, text, error = false) => (blocks.note = { where, text, error });

async function changeOne(domain, add, company) {
  const g = blocks.gen;
  let unsure = false;
  blocks.note = null;
  blocks.pending.add(domain);
  draw();
  try {
    await (add ? blocks.api.add(domain) : blocks.api.remove(domain));
    if (g !== blocks.gen) return;
    if (add) blocks.list.add(domain);
    else blocks.list.delete(domain);
    say(company, `${add ? 'Blocked' : 'Unblocked'} ${domain}. ${APPLIED_NOTE}`);
  } catch (e) {
    if (g !== blocks.gen) return;
    // No answer: the change may or may not have reached the server, so read the list again instead of guessing.
    unsure = e.code === 'timeout' || e.code === 'network';
    say(company, unsure ? `${e.message} Not sure it was applied, so your block list is read again.` : e.message, true);
  } finally {
    blocks.pending.delete(domain);
    draw();
    if (unsure && g === blocks.gen) blocks.load();
  }
}

/** Allow exception on (Block known trackers lets `domain` through) or off. No answer: read again, never guess. */
async function changeAllow(domain, allow, where) {
  const g = blocks.gen;
  let unsure = false;
  blocks.note = null;
  blocks.pending.add(domain);
  draw();
  try {
    await (allow ? blocks.sapi.allow(domain) : blocks.sapi.unallow(domain));
    if (g !== blocks.gen) return;
    if (allow) blocks.shield.allow.add(domain);
    else blocks.shield.allow.delete(domain);
    say(where, allow
      ? `Allowed ${domain}. ${APPLIED_NOTE} Tap Undo to refuse it again.`
      : `${domain} is refused again. ${APPLIED_NOTE}`);
  } catch (e) {
    if (g !== blocks.gen) return;
    unsure = e.code === 'timeout' || e.code === 'network';
    say(where, unsure ? `${e.message} Not sure it was applied, so your settings are read again.` : e.message, true);
  } finally {
    blocks.pending.delete(domain);
    draw();
    if (unsure && g === blocks.gen) blocks.load();
  }
}

/** The master switch and its Undo. */
async function changeShield(on) {
  const g = blocks.gen;
  if (!blocks.sapi || blocks.busy) return;
  blocks.busy = true;
  blocks.note = null;
  draw();
  let unsure = false;
  try {
    await blocks.sapi.set(on);
    if (g !== blocks.gen) return;
    blocks.shield.on = on;
    blocks.note = { where: 'all', text: on ? SHIELD_ON_NOTE : SHIELD_OFF_NOTE, undo: true };
  } catch (e) {
    if (g !== blocks.gen) return;
    unsure = e.code === 'timeout' || e.code === 'network';
    say('all', unsure ? `${e.message} Not sure it was applied, so your settings are read again.` : e.message, true);
  } finally {
    if (g === blocks.gen) {
      blocks.busy = false;
      draw();
      if (unsure) blocks.load();
    }
  }
}
$('shield-switch').addEventListener('change', (e) => {
  const on = e.target.checked;
  e.target.checked = blocks.shield.on; // the server's state until the change is confirmed
  changeShield(on);
});
$('shield-undo').addEventListener('click', () => changeShield(!blocks.shield.on));

/** Block / Undo / Allow buttons in company cards and in the Apps view. `where` is the card that shows the result. */
async function onBlockButton(ev) {
  const b = ev.target.closest('button[data-act]');
  if (!b || blocks.busy || !blocks.api) return;
  const { domain, company, where } = b.dataset;
  if (b.dataset.act === 'undo') return changeOne(domain, false, where);
  if (b.dataset.act === 'allow') return changeAllow(domain, true, where);
  if (b.dataset.act === 'unallow') return changeAllow(domain, false, where);
  const ok = await ask({
    title: `Block ${domain}?`,
    text: `Apps and sites that need this ${company} domain may stop working. ${BLOCK_NOTE} You can undo it here.`,
    ok: 'Block',
  });
  if (ok) changeOne(domain, true, where);
}
$('companies').addEventListener('click', onBlockButton);
$('report-apps').addEventListener('click', onBlockButton);

/** Runs a whole-list change: fresh list first, then confirm, then the calls, then the list again. */
async function batch(kind) {
  if (blocks.busy || !blocks.api) return;
  const g = blocks.gen;
  blocks.busy = true;
  blocks.note = null;
  draw();
  try {
    try {
      blocks.list = new Set(await blocks.api.list());
    } catch (e) {
      return say('all', `Could not read your block list. ${e.message}`, true);
    }
    let items;
    let verb;
    let note;
    if (kind === 'block') {
      const plan = blockAllPlan(trackerDomains(live.contacts(), blocks.list, since24h(), blocks.shield), blocks.list.size);
      if (!plan.want) return say('all', 'Every tracker domain seen in the last 24 hours is already blocked.');
      if (!plan.send.length) return say('all', `Your block list is full (${BLOCK_MAX} domains). Unblock some first.`, true);
      const n = plan.send.length;
      const ok = await ask({
        title: `Block ${plural(n, 'tracker domain')}?`,
        text: [
          `Blocks the ${plural(n, 'tracker domain')} seen in the last 24 hours that are not blocked yet.`,
          plan.left ? `Your block list has room for only ${n} more (limit ${BLOCK_MAX}), so the ${plan.left} seen least often stay unblocked.` : '',
          'Apps and sites that need them may stop working, for example logins, payments, maps or videos.',
          BLOCK_NOTE,
          'If something breaks, tap Unblock all.',
        ].filter(Boolean).join(' '),
        ok: `Block ${n}`,
      });
      if (!ok || g !== blocks.gen) return;
      [items, verb, note] = [plan.send, 'Blocked', APPLIED_NOTE];
    } else {
      const n = blocks.list.size;
      if (!n) return say('all', 'Your block list is empty.');
      const ok = await ask({
        title: `Unblock all ${plural(n, 'domain')}?`,
        text: `Removes every domain on your block list, also ones not seen in the last 24 hours. Trackers can reach this phone again. ${UNBLOCK_NOTE}`,
        ok: `Unblock ${n}`,
      });
      if (!ok || g !== blocks.gen) return;
      [items, verb, note] = [[...blocks.list], 'Unblocked', APPLIED_NOTE];
    }
    const add = kind === 'block';
    const r = await runBatch(items, async (d) => {
      await (add ? blocks.api.add(d) : blocks.api.remove(d));
      if (g !== blocks.gen) return;
      if (add) blocks.list.add(d);
      else blocks.list.delete(d);
    }, { onProgress: (i, n) => g === blocks.gen && show('block-progress', `${add ? 'Blocking' : 'Unblocking'}… ${i} of ${n}`) });
    if (g !== blocks.gen) return;
    try {
      blocks.list = new Set(await blocks.api.list());
    } catch {
      // keep the list as changed above
    }
    const partial = r.failed.length + r.notSent.length > 0;
    say('all', [batchSummary(verb, r), r.done.length ? note : '', partial ? `Tap ${add ? 'Block all trackers' : 'Unblock all'} again to try the rest.` : ''].filter(Boolean).join(' '), partial);
  } finally {
    if (g === blocks.gen) {
      blocks.busy = false;
      hide('block-progress');
      draw();
    }
  }
}

$('block-all').addEventListener('click', () => batch('block'));
$('unblock-all').addEventListener('click', () => batch('unblock'));
$('block-retry').addEventListener('click', () => blocks.load());

// ---- Drawing the results ----

let companiesSig = '';

function draw() {
  if (!live.checked()) return;
  const contacts = live.contacts();
  $('empty').hidden = contacts.length > 0;
  $('results').hidden = contacts.length === 0;
  if (!contacts.length) return;
  const s = summarize(contacts);
  const domains = trackerDomains(contacts, blocks.list, since24h(), blocks.shield);
  const cards = companyCards(domains);
  const blockedLookups = contacts.filter((c) => c.blocked).length;
  $('headline').textContent = s.trackerHits.toLocaleString();
  $('blocked-count').hidden = !blockedLookups;
  $('blocked-count').textContent = `${blockedLookups.toLocaleString()} blocked`;
  $('subline').textContent = `of ${plural(s.total, 'lookup')} · ${plural(cards.length, 'company', 'companies')}`;
  drawChart(hourlySeries(contacts, Date.now()));
  drawBlocking(domains, blockedLookups);
  drawCompanies(cards);
  drawLookups(contacts);
  drawReport();
}

function drawChart(series) {
  const box = $('chart');
  const max = Math.max(1, ...series);
  if (box.children.length !== series.length) box.replaceChildren(...series.map(() => el('span')));
  series.forEach((v, i) => {
    const bar = box.children[i];
    bar.style.height = `${Math.max(3, Math.round((v / max) * 56))}px`;
    bar.className = i === series.length - 1 ? 'hi' : '';
  });
}

function pill(cls, text) {
  return el('span', `pill ${cls}`, text);
}

function drawBlocking(domains, refused) {
  const b = blocks;
  const on = b.ready && b.shield.on;
  const needs = domains.filter(needsBlocking).length;
  const allowed = domains.filter((d) => d.allowedBy).length;
  $('block-head').textContent = !b.ready
    ? b.error ? `Could not read your block list. ${b.error}` : 'Reading your block list…'
    : on ? `Shield on, ${plural(refused, 'lookup')} refused`
    : !domains.length ? 'No tracker domains in the last 24 hours'
    : needs ? `${plural(needs, 'tracker domain')} not blocked` : 'All tracker domains blocked';
  $('block-sub').textContent = !b.ready ? ''
    : on ? `Last 24 hours${allowed ? ` · ${plural(allowed, 'tracker domain')} allowed by you` : ''} · ${plural(b.list.size, 'domain')} on your block list`
    : `Seen in the last 24 hours · ${plural(b.list.size, 'domain')} on your block list`;
  $('shield-row').hidden = !b.ready;
  $('shield-switch').checked = on;
  $('shield-switch').disabled = b.busy;
  $('shield-info').hidden = !on;
  $('block-pill').replaceChildren(b.ready && domains.length ? (needs ? pill('bad', 'Needs blocking') : pill('ok', 'Blocked')) : '');
  $('block-retry').hidden = b.ready || !b.error;
  $('block-all').hidden = !b.ready || needs === 0;
  $('block-all').disabled = b.busy;
  $('unblock-line').hidden = !b.ready || b.list.size === 0;
  $('unblock-all').disabled = b.busy;
  const n = b.note?.where === 'all' ? b.note : null;
  $('block-note').hidden = !n;
  $('shield-undo').hidden = !n?.undo;
  $('shield-undo').disabled = b.busy;
  if (n) {
    $('block-note').textContent = n.text;
    $('block-note').className = n.error ? 'error' : '';
  }
}

const clock = (iso) => {
  const d = new Date(iso);
  const t = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? t : `yesterday ${t}`;
};
const span = (first, last) => (clock(first) === clock(last) ? `At ${clock(last)}` : `First ${clock(first)} · Last ${clock(last)}`);

function drawCompanies(cards) {
  const b = blocks;
  const sig = JSON.stringify([b.ready, b.busy, [...b.pending], b.note, new Date().toDateString(), report.version,
    cards.map((c) => [c.company, c.hits, c.firstSeen.slice(0, 16), c.lastSeen.slice(0, 16), c.domains.map((d) => [d.domain, d.hits, d.blockedBy, d.shielded, d.allowedBy, d.refused])])]);
  if (sig === companiesSig) return;
  companiesSig = sig;
  const box = $('companies');
  const focusKey = box.contains(document.activeElement) ? document.activeElement.dataset.key : undefined;
  const open = new Set([...box.querySelectorAll('details[open]')].map((d) => d.dataset.company));
  box.replaceChildren();
  for (const c of cards) {
    const card = el('article', 'card company');
    const top = el('div', 'c-top');
    const name = el('div', 'c-name');
    name.append(el('h3', '', c.company), el('p', 'sub', `${CATEGORY[c.category] ?? c.category} · ${plural(c.domains.length, 'domain')}`));
    const count = el('div', 'c-count');
    count.append(el('span', 'num', c.hits.toLocaleString()), el('span', 'sub', c.hits === 1 ? 'lookup' : 'lookups'));
    top.append(name, count);
    const meta = el('div', 'c-meta');
    meta.append(el('span', 'sub', span(c.firstSeen, c.lastSeen)));
    const list = el('ul', 'domains');
    for (const d of c.domains.slice(0, DOMAINS_SHOWN)) list.append(domainRow(d, c.company));
    card.append(top, meta);
    const apps = report.index().byCompany.get(c.company);
    if (apps) card.append(el('p', 'apps-line', `Apps in your report: ${apps.join(', ')}`));
    card.append(list);
    const rest = c.domains.slice(DOMAINS_SHOWN);
    if (rest.length) {
      const more = el('details', 'more');
      more.dataset.company = c.company;
      more.open = open.has(c.company);
      const sum = el('summary', '', `${plural(rest.length, 'more domain')}`);
      sum.dataset.key = `m:${c.company}`;
      const ul = el('ul', 'domains');
      for (const d of rest) ul.append(domainRow(d, c.company));
      more.append(sum, ul);
      card.append(more);
    }
    if (b.note && b.note.where === c.company) card.append(el('p', b.note.error ? 'error' : 'small', b.note.text));
    box.append(card);
  }
  if (focusKey) box.querySelector(`[data-key="${CSS.escape(focusKey)}"]`)?.focus();
}

function domainRow(d, company) {
  const b = blocks;
  const li = el('li', 'domain');
  const info = el('div', 'dinfo');
  const via = d.blockedBy && d.blockedBy !== d.domain ? ` · blocked with ${d.blockedBy}` : d.allowedBy && d.allowedBy !== d.domain ? ` · allowed with ${d.allowedBy}` : '';
  info.append(el('span', 'mono', d.domain), el('span', 'sub', `${plural(d.hits, 'lookup')} · last ${clock(d.lastSeen)}${via}`));
  // Proof from the logs: only lookups the server answered as blocked count.
  if (b.ready && (d.blockedBy || d.shielded)) info.append(el('span', d.refused ? 'proof ok' : 'proof', d.refused ? `Confirmed: ${plural(d.refused, 'lookup')} refused` : 'Waiting for next lookup'));
  li.append(info);
  if (b.ready) li.append(domainActions(d, company, company));
  return li;
}

/**
 * For `d` ({ domain, blockedBy, shielded, allowedBy }): Blocked + Undo (block list), Blocked + Allow (Block known
 * trackers), Allowed + Undo (exception), else Block. `where`: the card that shows the result.
 */
function domainActions(d, company, where) {
  const b = blocks;
  const act = el('div', 'dact');
  const button = (kind, text, label, cls) => {
    const btn = el('button', cls, text);
    btn.type = 'button';
    const target = kind === 'undo' ? d.blockedBy : kind === 'unallow' ? d.allowedBy : d.domain;
    Object.assign(btn.dataset, { act: kind, domain: target, company, where, key: `a:${where}:${d.domain}` });
    btn.setAttribute('aria-label', label);
    btn.disabled = b.busy;
    return btn;
  };
  if ([d.domain, d.blockedBy, d.allowedBy].some((x) => x && b.pending.has(x))) {
    act.append(el('span', 'small', 'Updating…'));
  } else if (d.blockedBy) {
    act.append(pill('ok', 'Blocked'), button('undo', 'Undo', `Unblock ${d.blockedBy}`, 'link small-btn'));
  } else if (d.shielded) {
    act.append(pill('ok', 'Blocked'), button('allow', 'Allow', `Allow ${d.domain}`, 'link small-btn'));
  } else if (d.allowedBy) {
    act.append(pill('neutral', 'Allowed'), button('unallow', 'Undo', `Refuse ${d.allowedBy} again`, 'link small-btn'));
  } else {
    act.append(button('block', 'Block', `Block ${d.domain}`, 'secondary small-btn'));
  }
  return act;
}

function drawLookups(contacts) {
  const box = $('lookups');
  box.replaceChildren();
  for (const c of contacts.slice(0, 30)) {
    const r = el('div', c.company ? 'item t' : 'item');
    const d = el('span', 'd', c.domain);
    if (c.blocked) d.append(pill('ok', 'Blocked'));
    r.append(d, el('span', 'who', c.company ? `${c.company} · ${time(c.timestamp)}` : time(c.timestamp)));
    const apps = c.company ? report.index().byDomain.get(c.domain) : undefined;
    if (apps) r.append(el('span', 'apps-line', `Apps in your report: ${apps.join(', ')}`));
    box.append(r);
  }
}

const itemText = (t) => {
  const r = el('div', 'item');
  r.append(el('span', 'small', t));
  return r;
};
const time = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

// ---- Live data ----

const live = (() => {
  let secret = null;
  let timer = null;
  let gen = 0;
  let fails = 0;
  let checkedAt = 0;
  let seen = new Map();
  let firstSince = '-24h';

  async function tick(g) {
    if (g !== gen) return;
    clearTimeout(timer);
    let delay = EVERY_MS;
    try {
      const list = await loadTrackers();
      let newest = 0;
      for (const c of seen.values()) newest = Math.max(newest, Date.parse(c.timestamp));
      // Only the newest second we have and later (rows in that second are deduped). Full day only on first load.
      const since = newest ? new Date(newest).toISOString() : firstSince;
      const asked = Date.now();
      const rows = await readLogs(secret, since, undefined, { maxPages: MAX_PAGES });
      if (g !== gen) return;
      // Nothing yet: next time ask only from now on (minus a little for slow writes), not the whole day again.
      if (!rows.length && !seen.size) firstSince = new Date(asked - LATE_MS).toISOString();
      mergeLogs(seen, rows, list, location.hostname);
      const cutoff = since24h();
      for (const [k, c] of seen) if (c.timestamp < cutoff) seen.delete(k);
      fails = 0;
      checkedAt = Date.now();
      status();
      draw();
    } catch (e) {
      if (g !== gen) return;
      fails++;
      delay = Math.min(EVERY_MS * 2 ** fails, MAX_DELAY_MS);
      setStatus('error', `${e.message} Trying again in ${delay / 1000} s.`);
    }
    if (g === gen && document.visibilityState === 'visible') timer = setTimeout(() => tick(g), delay);
  }

  function status() {
    if (fails) return;
    if (!checkedAt) return setStatus('idle', 'Loading…');
    const ago = Math.max(0, Math.round((Date.now() - checkedAt) / 1000));
    setStatus('live', `Live · updated ${ago < 5 ? 'just now' : ago < 120 ? `${ago} s ago` : `${Math.round(ago / 60)} min ago`}`);
  }
  setInterval(() => !$('dash').hidden && status(), 1000);

  return {
    contacts: () => [...seen.values()].sort((a, b) => b.timestamp.localeCompare(a.timestamp)),
    checked: () => checkedAt > 0,
    start(s) {
      if (secret === s && timer !== null) return;
      if (secret !== s) {
        seen = new Map();
        firstSince = '-24h';
        checkedAt = 0;
        companiesSig = '';
      }
      secret = s;
      fails = 0;
      gen++;
      timer = 0;
      status();
      tick(gen);
    },
    stop() {
      gen++;
      clearTimeout(timer);
      timer = null;
    },
    wake() {
      if (secret && !$('dash').hidden) {
        gen++;
        tick(gen);
        blocks.load();
      }
    },
  };
})();

// ---- App Privacy Report: read here, never uploaded; only app, domain, count and dates kept in this browser ----

const report = {
  rows: loadReport(store.get(KEY.report) ?? '') ?? [],
  /** Changes on every new report or removal, so cards redraw. */
  version: 0,
  cache: null,
  index() {
    if (!trackers || !this.rows.length) return { byDomain: new Map(), byCompany: new Map() };
    if (this.cache?.version !== this.version) this.cache = { version: this.version, index: reportIndex(this.rows, trackers) };
    return this.cache.index;
  },
};
let reportSig = '';

$('report-pick').addEventListener('click', () => $('report-file').click());

$('report-file').addEventListener('change', async (ev) => {
  const file = ev.target.files?.[0];
  ev.target.value = '';
  if (!file) return;
  hide('report-error');
  hide('report-note');
  try {
    if (file.size > 100 * 1024 * 1024) throw new Error('This file is too large for a report.');
    const rows = reportRows(parsePrivacyReport(await file.text(), await loadTrackers()));
    if (!rows.length) throw new Error('This report has no app network activity.');
    report.rows = rows;
    report.version++;
    if (!store.set(KEY.report, saveReport(rows))) {
      store.del(KEY.report);
      show('report-note', 'This browser could not keep the report (storage full or Private Browsing). It is shown until you leave this page.');
    }
    drawAll();
  } catch (e) {
    show('report-error', e instanceof Error && e.message ? e.message : 'Could not read this file.');
  }
});

$('report-clear').addEventListener('click', () => {
  store.del(KEY.report);
  report.rows = [];
  report.version++;
  hide('report-note');
  drawAll();
});

function drawAll() {
  companiesSig = '';
  if (!$('dash').hidden && live.checked()) draw();
  else drawReport();
}

const day = (iso) => new Date(iso).toLocaleDateString([], { day: 'numeric', month: 'short' });
const days = (from, to) => (day(from) === day(to) ? day(from) : `${day(from)} – ${day(to)}`);

function drawReport() {
  const rows = report.rows;
  $('report-results').hidden = !rows.length;
  $('report-how').hidden = rows.length > 0;
  $('report-pick').textContent = rows.length ? 'Choose a newer report' : 'Choose file';
  const onDash = !$('dash').hidden;
  const range = reportRange(rows);
  $('report-hint').hidden = !(onDash && range);
  if (!range) {
    reportSig = '';
    return;
  }
  if (!trackers) return void loadTrackers().then(drawAll, () => undefined);
  const source = `From Apple's App Privacy Report, ${days(range.from, range.to)}. It shows which apps contacted these domains then, not which app made a live lookup.`;
  $('report-hint').textContent = `"Apps in your report": ${source}`;

  const b = blocks;
  const canBlock = onDash && b.ready;
  const liveDomains = onDash ? new Map(trackerDomains(live.contacts(), b.list, since24h(), b.shield).map((d) => [d.domain, d])) : new Map();
  const apps = reportApps(rows, trackers);
  const sig = JSON.stringify([report.version, canBlock, b.busy, [...b.pending], [...b.list].sort(), b.shield.on, [...b.shield.allow].sort(), b.note, new Date().toDateString(),
    [...liveDomains.values()].filter((d) => d.blockedBy).map((d) => [d.domain, d.refused])]);
  if (sig === reportSig) return;
  reportSig = sig;

  const allApps = new Set(rows.map((r) => r.app));
  $('report-source').textContent = source;
  $('report-headline').textContent = `${apps.length} of ${plural(allApps.size, 'app')} contacted trackers`;
  const hits = apps.reduce((n, a) => n + a.hits, 0);
  const companies = new Set(apps.flatMap((a) => a.companies.map((c) => c.company)));
  $('report-subline').textContent = `${plural(hits, 'tracker contact')} · ${plural(companies.size, 'company', 'companies')}`;

  const box = $('report-apps');
  const focusKey = box.contains(document.activeElement) ? document.activeElement.dataset.key : undefined;
  const open = new Set([...box.querySelectorAll('details[open]')].map((d) => d.dataset.app));
  box.replaceChildren();
  if (!apps.length) box.append(itemText('No app in this report contacted a tracker from our list.'));
  for (const a of apps) {
    const card = el('details', 'card app');
    card.dataset.app = a.app;
    card.open = open.has(a.app);
    const sum = el('summary', 'c-top');
    sum.dataset.key = `r:${a.app}`;
    const name = el('div', 'c-name');
    name.append(el('h3', '', a.name));
    if (a.name !== a.app) name.append(el('p', 'sub mono', a.app));
    name.append(el('p', 'sub', `${a.companies.map((c) => c.company).join(', ')} · ${days(a.first, a.last)}`));
    const count = el('div', 'c-count');
    count.append(el('span', 'num', a.hits.toLocaleString()), el('span', 'sub', a.hits === 1 ? 'contact' : 'contacts'));
    sum.append(name, count);
    card.append(sum);
    for (const c of a.companies) {
      card.append(el('p', 'label', `${c.company} · ${CATEGORY[c.category] ?? c.category} · ${c.hits.toLocaleString()}`));
      const ul = el('ul', 'domains');
      for (const d of c.domains) {
        const li = el('li', 'domain');
        const info = el('div', 'dinfo');
        info.append(el('span', 'mono', d.domain), el('span', 'sub', `${plural(d.hits, 'contact')} · ${days(d.first, d.last)}`));
        const blockedBy = canBlock ? coveredBy(d.domain, b.list) : null;
        const allowedBy = canBlock && b.shield.on ? coveredBy(d.domain, b.shield.allow) : null;
        const shielded = canBlock && b.shield.on && !allowedBy;
        if (blockedBy || shielded) {
          const refused = liveDomains.get(d.domain)?.refused ?? 0;
          info.append(el('span', refused ? 'proof ok' : 'proof', refused ? `Confirmed: ${plural(refused, 'lookup')} refused` : 'Waiting for next lookup'));
        }
        li.append(info);
        if (canBlock) li.append(domainActions({ domain: d.domain, blockedBy, shielded, allowedBy }, c.company, `app:${a.app}`));
        ul.append(li);
      }
      card.append(ul);
    }
    if (b.note && b.note.where === `app:${a.app}`) card.append(el('p', b.note.error ? 'error' : 'small', b.note.text));
    box.append(card);
  }
  if (focusKey) box.querySelector(`[data-key="${CSS.escape(focusKey)}"]`)?.focus();
}

// Paused while Safari is in the background (or the Settings app is open); checks at once on return.
function wake() {
  if (document.visibilityState !== 'visible') return;
  waiter.wake();
  live.wake();
}
document.addEventListener('visibilitychange', wake);
window.addEventListener('pageshow', (e) => e.persisted && wake());

render();
