import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { type CaptureSource, captureSource, fetchContacts, summarize } from '../capture';
import { fetchAllDevices } from '../capture/devices';
import { mockSummary } from '../mocks';
import { type DataState, shouldReload } from './data';
import { PHONE_LABEL, useSelectedDevice } from './device';
import { DEMO_UPDATED_AT, demoContactsFor } from './deviceSelection';
import { usePrefs } from './prefs';

interface Data {
  state: DataState;
  refreshing: boolean;
  refresh: () => Promise<void>;
  /** Quiet reload (no spinner, old data stays) if the last load is 30 s old or more. Live data only. */
  reloadIfStale: () => void;
}

const DataContext = createContext<Data | null>(null);

export function useData(): Data {
  const d = useContext(DataContext);
  if (!d) throw new Error('useData outside DataProvider');
  return d;
}

const message = (e: unknown) => (e instanceof Error && e.message ? e.message : 'Something went wrong reading your lookups.');

/** Where lookups come from: 'demo', 'mycelium', 'nextdns', or null before live capture is set up. */
export function useSource(): CaptureSource | null {
  const { demo, config } = usePrefs();
  if (demo) return 'demo';
  return config ? captureSource(config) : null;
}

/** One source for every design. Demo = mocks. Live = Mycelium server or NextDNS, last 24 hours, no app names. */
export function DataProvider({ children }: { children: ReactNode }) {
  const { demo, config } = usePrefs();
  const view = useSelectedDevice().selected.view;
  const [state, setState] = useState<DataState>({ kind: 'loading' });
  const [refreshing, setRefreshing] = useState(false);
  const run = useRef(0);
  const lastLoad = useRef<number | null>(null);
  const last = useRef<DataState>(state);
  last.current = state;

  const load = useCallback(async () => {
    const id = ++run.current;
    lastLoad.current = Date.now();
    if (demo) {
      const contacts = demoContactsFor(view, PHONE_LABEL);
      const summary = view === 'phone' ? mockSummary : summarize(contacts, new Date(DEMO_UPDATED_AT));
      return setState({ kind: 'ready', demo: true, summary, contacts });
    }
    if (!config) return setState({ kind: 'needs-setup' });
    try {
      const contacts = view === 'all' ? await fetchAllDevices(PHONE_LABEL) : await fetchContacts(config);
      if (id !== run.current) return;
      setState(contacts.length === 0 ? { kind: 'empty' } : { kind: 'ready', demo: false, summary: summarize(contacts), contacts, config: view === 'all' ? undefined : config });
    } catch (e) {
      if (id !== run.current) return;
      const prev = last.current;
      setState(prev.kind === 'ready' && !prev.demo ? { ...prev, error: message(e) } : { kind: 'error', message: message(e) });
    }
  }, [demo, config, view]);

  useEffect(() => {
    setState({ kind: 'loading' });
    void load();
  }, [load]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await load();
    } finally {
      setRefreshing(false);
    }
  }, [load]);

  const reloadIfStale = useCallback(() => {
    if (config && shouldReload(lastLoad.current, Date.now(), demo)) void load();
  }, [config, demo, load]);

  // Back from another app: Home may be stale (e.g. Live saw new lookups). No timer polling.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') reloadIfStale(); });
    return () => sub.remove();
  }, [reloadIfStale]);

  const value = useMemo(() => ({ state, refreshing, refresh, reloadIfStale }), [state, refreshing, refresh, reloadIfStale]);
  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}
