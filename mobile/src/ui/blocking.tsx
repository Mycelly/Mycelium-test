// "Needs blocking" for every design: one provider, one hook. Designs only draw it.
import * as Haptics from 'expo-haptics';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { ActionSheetIOS, Alert, Platform } from 'react-native';

import { allowDomain, blockDomain, canBlock, canShield, type CaptureSource, fetchBlocked, fetchShield, setShield, type Shield, unallowDomain, unblockDomain } from '../capture';
import type { CaptureConfig, Contact } from '../types';
import { type BlockDomain, blockErrors, type BlockingView, blockingView, type ShieldState, shownBlockError } from './blockingView';
import { useSelectedDevice } from './device';
import { useData, useSource } from './live';
import { usePrefs } from './prefs';

/** What the UI needs from the capture layer. Never fake a block. `shield` is missing where Shield does not exist. */
export interface BlockApi {
  fetchBlocked: () => Promise<string[]>;
  block: (domain: string) => Promise<void>;
  unblock: (domain: string) => Promise<void>;
  shield?: {
    get: () => Promise<Shield>;
    set: (on: boolean) => Promise<void>;
    allow: (domain: string) => Promise<void>;
    unallow: (domain: string) => Promise<void>;
  };
}

function blockApiFor(src: CaptureSource | null, config: CaptureConfig | null): { api: BlockApi | null; reason: string } {
  if (config && canBlock(src)) {
    return {
      api: {
        fetchBlocked: () => fetchBlocked(config),
        block: (d) => blockDomain(config, d),
        unblock: (d) => unblockDomain(config, d),
        ...(canShield(src)
          ? { shield: { get: () => fetchShield(config), set: (on) => setShield(config, on), allow: (d) => allowDomain(config, d), unallow: (d) => unallowDomain(config, d) } }
          : {}),
      },
      reason: '',
    };
  }
  if (src === 'demo') return { api: null, reason: 'Demo data: blocking is off. Nothing is blocked for real.' };
  return { api: null, reason: 'Start monitoring first.' };
}

/** Asks before blocking: iOS action sheet, Android alert. */
export function confirmBlock(domain: string, company: string, onConfirm: () => void) {
  const title = `Block ${domain}?`;
  const message = `The iPhone refuses it within about 20 seconds. This may break apps from ${company} that need this domain. You can undo it here.`;
  if (Platform.OS === 'ios') {
    ActionSheetIOS.showActionSheetWithOptions(
      { title, message, options: ['Block', 'Cancel'], destructiveButtonIndex: 0, cancelButtonIndex: 1 },
      (i) => { if (i === 0) onConfirm(); },
    );
  } else {
    Alert.alert(title, message, [{ text: 'Cancel', style: 'cancel' }, { text: 'Block', style: 'destructive', onPress: onConfirm }]);
  }
}

/** Shown after a block: DNS only stops new lookups, so it is not instant for apps that are already connected. */
export const BLOCK_NOTE = 'The server applies a change at once. The iPhone picks it up within about 20 seconds; a site that is already open keeps its connection until Safari closes it.';

/** Shown after a change the server confirmed. Measured on an iPhone: iOS serves its expired answer ~20 s, Safari keeps open connections. */
export const APPLIED_NOTE = 'Applied on the server. The iPhone picks it up within about 20 seconds; a site that is already open keeps its connection until Safari closes it.';

/** Shown with Block known trackers on. */
export const SHIELD_NOTE = 'Block known trackers is on: tracker domains on our list are refused from their next lookup. Allow lets one through. Already open connections can continue until they close.';

export interface Blocking extends BlockingView {
  available: boolean;
  /** Why blocking is unavailable (shown in the UI). */
  reason: string;
  error?: string;
  /** APPLIED_NOTE after the last change went through; cleared when the next change starts. */
  notice?: string;
  /** Entries on your own block list (may be parents like facebook.com). */
  list: string[];
  /** The lists were read at least once for this source. */
  loaded: boolean;
  /** Block known trackers (Mycelium server only; null elsewhere or while it is read). */
  shield: { on: boolean; allow: string[] } | null;
  shieldBusy: boolean;
  forCompany: (company: string) => BlockDomain[];
  /** Status of domains that may not be in the last 24 hours (e.g. from a saved report). */
  statusOf: (contacts: Contact[]) => BlockDomain[];
  block: (domain: string) => Promise<void>;
  /** Pass `d.blockedBy`: the list entry may be a parent domain. */
  undo: (domain: string) => Promise<void>;
  setShield: (on: boolean) => Promise<void>;
  allow: (domain: string) => Promise<void>;
  /** Pass `d.allowedBy`. */
  unallow: (domain: string) => Promise<void>;
}

const BlockingContext = createContext<Blocking | null>(null);

export function useBlocking(): Blocking {
  const b = useContext(BlockingContext);
  if (!b) throw new Error('useBlocking outside BlockingProvider');
  return b;
}

const message = (e: unknown) => (e instanceof Error && e.message ? e.message : 'Could not change the block list.');

/** Light tap when a change went through, a warning buzz when it failed. Never throws. */
const buzz = (ok: boolean) =>
  void (ok ? Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light) : Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)).catch(() => undefined);

export function BlockingProvider({ children }: { children: ReactNode }) {
  const { state, reloadIfStale } = useData();
  const src = useSource();
  const { config } = usePrefs();
  const all = useSelectedDevice().selected.view === 'all';
  // All devices: one block list cannot cover both, so nothing is offered as blockable until one device is picked.
  const { api, reason } = useMemo(() => (all ? { api: null, reason: 'Pick one device on Home to block.' } : blockApiFor(src, config)), [all, src, config]);
  const [yours, setYours] = useState<ReadonlySet<string>>(new Set());
  const [shield, setShieldState] = useState<{ on: boolean; allow: string[] } | null>(null);
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [shieldBusy, setShieldBusy] = useState(false);
  const [errors, dispatchError] = useReducer(blockErrors, {});
  const [loaded, setLoaded] = useState(false);
  const [applied, setApplied] = useState(false);
  // Only the newest read counts, and never one that started before a change finished.
  const reads = useRef(0);

  const read = useCallback(async () => {
    if (!api) return;
    const n = ++reads.current;
    try {
      const [list, sh] = await Promise.all([api.fetchBlocked(), api.shield ? api.shield.get().catch(() => null) : Promise.resolve(null)]);
      if (n !== reads.current) return;
      setYours(new Set(list));
      setShieldState(sh);
      setLoaded(true);
      dispatchError({ type: 'read-ok' });
    } catch (e) {
      if (n === reads.current) dispatchError({ type: 'read-failed', message: message(e) });
    }
  }, [api]);

  useEffect(() => {
    reads.current++;
    setApplied(false);
    setYours(new Set());
    setShieldState(null);
    setLoaded(false);
    dispatchError({ type: 'reset' });
    void read();
  }, [read]);

  // Each data reload (pull, focus, back from another app) also reads the lists, so changes made on the website show.
  const loadedAt = state.kind === 'ready' ? state.summary.updatedAt : '';
  useEffect(() => {
    if (loadedAt) void read();
  }, [loadedAt, read]);

  // After a change: quiet reloads for 2 minutes (at most every 30 s), so "Waiting for next lookup" turns into the proof.
  const [changedAt, setChangedAt] = useState(0);
  useEffect(() => {
    if (!changedAt) return;
    const timer = setInterval(() => {
      if (Date.now() - changedAt > 120_000) clearInterval(timer);
      else reloadIfStale();
    }, 10_000);
    return () => clearInterval(timer);
  }, [changedAt, reloadIfStale]);

  /** One change; afterwards the lists are read again (also when there was no answer, so nothing is guessed). */
  const change = useCallback(async (key: string, run: () => Promise<void>, apply: () => void) => {
    dispatchError({ type: 'change-start' });
    setApplied(false);
    setPending((p) => new Set(p).add(key));
    reads.current++;
    try {
      await run();
      apply();
      setApplied(true);
      buzz(true);
    } catch (e) {
      dispatchError({ type: 'change-failed', message: message(e) });
      buzz(false);
    } finally {
      setPending((p) => {
        const next = new Set(p);
        next.delete(key);
        return next;
      });
      setChangedAt(Date.now());
      void read();
    }
  }, [read]);

  const edit = (set: ReadonlySet<string>, d: string, add: boolean) => {
    const next = new Set(set);
    if (add) next.add(d);
    else next.delete(d);
    return next;
  };
  const listChange = useCallback((d: string, add: boolean) => {
    if (!api) return Promise.resolve();
    return change(d, () => (add ? api.block(d) : api.unblock(d)), () => setYours((y) => edit(y, d, add)));
  }, [api, change]);
  const allowChange = useCallback((d: string, add: boolean) => {
    const s = api?.shield;
    if (!s) return Promise.resolve();
    return change(d, () => (add ? s.allow(d) : s.unallow(d)), () => setShieldState((sh) => sh && { ...sh, allow: [...edit(new Set(sh.allow), d, add)] }));
  }, [api, change]);

  const switchShield = useCallback(async (on: boolean) => {
    const s = api?.shield;
    if (!s) return;
    setShieldBusy(true);
    dispatchError({ type: 'change-start' });
    setApplied(false);
    reads.current++;
    try {
      await s.set(on);
      setShieldState((sh) => ({ on, allow: sh?.allow ?? [] }));
      setApplied(true);
      buzz(true);
    } catch (e) {
      dispatchError({ type: 'change-failed', message: message(e) });
      buzz(false);
    } finally {
      setShieldBusy(false);
      setChangedAt(Date.now());
      void read();
    }
  }, [api, read]);

  const contacts = state.kind === 'ready' ? state.contacts : [];
  // Mycelium server: blocked lookups only come from your own list or Shield, so they never mean "Blocked by DNS".
  const dnsBlocks = src !== 'mycelium';
  const shieldView = useMemo<ShieldState>(() => (shield ? { on: shield.on, allow: new Set(shield.allow) } : null), [shield]);
  const view = useMemo(() => blockingView(contacts, yours, pending, dnsBlocks, shieldView), [contacts, yours, pending, dnsBlocks, shieldView]);

  const error = shownBlockError(errors);
  const list = useMemo(() => [...yours].sort(), [yours]);
  const value = useMemo<Blocking>(() => ({
    ...view,
    available: api !== null,
    reason,
    error,
    notice: applied && !error ? APPLIED_NOTE : undefined,
    list,
    loaded,
    shield,
    shieldBusy,
    forCompany: (company) => view.domains.filter((d) => d.company === company),
    statusOf: (list) => blockingView(list, yours, pending, dnsBlocks, shieldView).domains,
    block: (d) => listChange(d, true),
    undo: (d) => listChange(d, false),
    setShield: switchShield,
    allow: (d) => allowChange(d, true),
    unallow: (d) => allowChange(d, false),
  }), [view, yours, pending, dnsBlocks, shieldView, api, reason, error, applied, list, loaded, shield, shieldBusy, listChange, allowChange, switchShield]);
  return <BlockingContext.Provider value={value}>{children}</BlockingContext.Provider>;
}
