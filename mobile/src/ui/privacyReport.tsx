import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { createContext, type ReactNode, useContext, useState } from 'react';

import { importPrivacyReport, summarize } from '../capture';
import { type PermissionAccess, parsePrivacyAccess } from '../capture/privacyReport';
import { mockReportAccess, mockReportContacts } from '../mocks';
import type { Contact, Summary } from '../types';
import { useAppLinks } from './appLinks';

/** `saved`: app + domain pairs new for the Apps tab; null = not saved (sample report, or the phone refused). */
export interface Report { fileName: string; demo: boolean; saved: number | null; contacts: Contact[]; access: PermissionAccess[]; summary: Summary }
export type ReportState = { kind: 'idle' } | { kind: 'reading' } | { kind: 'error'; message: string } | { kind: 'ready'; report: Report };

interface Ctx { state: ReportState; pick: () => Promise<void>; loadSample: () => void; clear: () => void }

const ReportContext = createContext<Ctx | null>(null);

export function useReport(): Ctx {
  const r = useContext(ReportContext);
  if (!r) throw new Error('useReport outside ReportProvider');
  return r;
}

const make = (fileName: string, demo: boolean, contacts: Contact[], access: PermissionAccess[], saved: number | null): Report =>
  ({ fileName, demo, saved, contacts, access, summary: summarize(contacts) });

/** Route B. The report itself lives in memory only. Its app + domain pairs are saved on the phone for the Apps tab. */
export function ReportProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<ReportState>({ kind: 'idle' });
  const { importReport } = useAppLinks();

  async function pick() {
    const prev = state;
    let res: DocumentPicker.DocumentPickerResult;
    try {
      res = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true, multiple: false });
    } catch {
      return setState({ kind: 'error', message: 'Could not open the file picker.' });
    }
    if (res.canceled || !res.assets[0]) return setState(prev);
    const asset = res.assets[0];
    setState({ kind: 'reading' });
    let text: string;
    try {
      // Web gives a browser File; expo-file-system has no web version.
      text = asset.file ? await asset.file.text() : await new File(asset.uri).text();
    } catch {
      return setState({ kind: 'error', message: 'Could not read the file.' });
    }
    try {
      const contacts = importPrivacyReport(text);
      const access = parsePrivacyAccess(text);
      const saved = await importReport(contacts).catch(() => null);
      setState({ kind: 'ready', report: make(asset.name, false, contacts, access, saved) });
    } catch (e) {
      setState({ kind: 'error', message: e instanceof Error && e.message ? e.message : 'Could not read this report.' });
    }
  }

  const value: Ctx = {
    state,
    pick,
    loadSample: () => setState({ kind: 'ready', report: make('sample', true, mockReportContacts, mockReportAccess, null) }),
    clear: () => setState({ kind: 'idle' }),
  };
  return <ReportContext.Provider value={value}>{children}</ReportContext.Provider>;
}

export interface AppRow { app: string; total: number; trackerHits: number; companies: string[] }

/** Apps by tracker lookups, then total lookups. */
export function byApp(contacts: Contact[]): AppRow[] {
  const m = new Map<string, AppRow>();
  for (const c of contacts) {
    if (!c.app) continue;
    const r = m.get(c.app) ?? { app: c.app, total: 0, trackerHits: 0, companies: [] };
    r.total++;
    if (c.company) {
      r.trackerHits++;
      if (!r.companies.includes(c.company)) r.companies.push(c.company);
    }
    m.set(c.app, r);
  }
  return [...m.values()].sort((a, b) => b.trackerHits - a.trackerHits || b.total - a.total || a.app.localeCompare(b.app));
}

export function dateRange(contacts: Contact[]): string {
  if (contacts.length === 0) return '';
  const fmt = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const a = fmt(contacts[contacts.length - 1].timestamp);
  const b = fmt(contacts[0].timestamp);
  return a === b ? a : `${a} – ${b}`;
}
