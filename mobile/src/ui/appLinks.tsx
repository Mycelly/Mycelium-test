// Which app uses which domain, for every screen: one provider, one hook. Logic and storage are in capture/appLinks*.ts.
// Links belong to the phone running the app: lookups of a laptop or of all devices together are never matched.
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Alert } from 'react-native';

import { isMyceliumConfig } from '../capture';
import { addReport, type AppLink, type AppLinks, type AppsView, appsView, learnFromTiming, linksFor, NO_LINKS, setUserApp } from '../capture/appLinks';
import { deleteAppLinks, getAppLinks, loadAppLinks, onAppLinks, updateAppLinks } from '../capture/appLinkStore';
import { mockReportContacts } from '../mocks';
import type { Contact } from '../types';
import { AppPicker } from './AppPicker';
import { useSelectedDevice } from './device';
import { useData } from './live';
import { usePrefs } from './prefs';

interface Ctx {
  /** false while the saved links are read. */
  ready: boolean;
  /** Made-up links for demo mode: only in memory, never saved or sent. */
  demo: boolean;
  links: AppLinks;
  view: AppsView;
  /** The lookups on screen are from this phone, so they can be matched to its apps. */
  thisPhone: boolean;
  linksOf: (domain: string) => AppLink[];
  /** Saves the pairs of an imported report. Returns how many are new. */
  importReport: (contacts: Contact[]) => Promise<number>;
  /** Opens "This is from..." for a domain. */
  pick: (domain: string) => void;
}

const LinksContext = createContext<Ctx | null>(null);

export function useAppLinks(): Ctx {
  const c = useContext(LinksContext);
  if (!c) throw new Error('useAppLinks outside AppLinksProvider');
  return c;
}

/** Demo: the sample report plus one guess, so both labels can be seen. */
const DEMO_LINKS: AppLinks = {
  ...addReport(NO_LINKS, mockReportContacts).links,
  evidence: { 'app.adjust.com': { seen: 8, last: 0, apps: { 'com.example.shop': 7 } } },
};
const NO_CONTACTS: Contact[] = [];

export function AppLinksProvider({ children }: { children: ReactNode }) {
  const { demo } = usePrefs();
  const { state } = useData();
  const { me, selected } = useSelectedDevice();
  const saved = useSyncExternalStore(onAppLinks, getAppLinks, getAppLinks);
  const [demoLinks, setDemoLinks] = useState(DEMO_LINKS);
  const [picking, setPicking] = useState<string | null>(null);
  useEffect(() => void loadAppLinks(), []);

  const links = demo ? demoLinks : saved ?? NO_LINKS;
  // The loaded lookups carry the config they came from, so a switch of device can't mix them up.
  const from = state.kind === 'ready' ? state.config : undefined;
  const thisPhone = state.kind !== 'ready' ? selected.view === 'phone'
    : state.demo ? demo && selected.view === 'phone'
    : !demo && !!from && (!isMyceliumConfig(from) || from.profileId.trim() === me?.id);
  const contacts = state.kind === 'ready' && thisPhone ? state.contacts : NO_CONTACTS;

  const change = useCallback(async (fn: (l: AppLinks) => AppLinks) => {
    if (demo) setDemoLinks(fn);
    // Guesses are counted again right after every change, from the lookups on screen.
    else await updateAppLinks((l) => learnFromTiming(fn(l), contacts));
  }, [contacts, demo]);

  useEffect(() => {
    // Nothing to tell the user if this fails: the next load counts the same lookups again.
    if (!demo && contacts.length) void updateAppLinks((l) => learnFromTiming(l, contacts)).catch(() => undefined);
  }, [contacts, demo]);

  const view = useMemo(() => appsView(links, contacts), [links, contacts]);
  const value = useMemo<Ctx>(() => ({
    ready: demo || saved !== null,
    demo,
    links,
    view,
    thisPhone,
    linksOf: (d) => linksFor(links, d),
    importReport: async (list) => {
      // A real file is saved for real, also in demo mode. The sample report never comes here.
      let added = 0;
      await updateAppLinks((l) => {
        const r = addReport(l, list);
        added = r.added;
        return demo ? r.links : learnFromTiming(r.links, contacts);
      });
      return added;
    },
    pick: setPicking,
  }), [demo, saved, links, view, thisPhone, contacts]);

  const choose = (app: string | null) => {
    const domain = picking;
    setPicking(null);
    if (domain) change((l) => setUserApp(l, domain, app)).catch(() => Alert.alert('Could not save', 'Your choice could not be saved on this phone. Try again.'));
  };

  return (
    <LinksContext.Provider value={value}>
      {children}
      <AppPicker domain={picking} apps={view.apps.map((a) => a.app)} current={picking ? linksFor(links, picking) : []} onChoose={choose} onClose={() => setPicking(null)} />
    </LinksContext.Provider>
  );
}

/** Asks first, then deletes links, names and icon addresses from this phone. */
export function confirmDeleteLinks() {
  Alert.alert('Delete app links?', 'Deletes which app uses which domain, your own choices and the saved app names from this phone. Import an App Privacy Report to start again.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => void deleteAppLinks().catch(() => Alert.alert('Could not delete', 'Try again.')) },
  ]);
}
