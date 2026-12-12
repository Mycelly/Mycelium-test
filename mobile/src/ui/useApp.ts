import { useEffect, useSyncExternalStore } from 'react';

import { cancelAppInfo, getAppInfo, loadAppInfo, onAppInfo, requestAppInfo } from '../capture/appInfo';
import { appName, isTypedApp } from './apps';
import { usePrefs } from './prefs';

/**
 * Name and icon of an app. Built-in name first, then Apple's, then the bundle ID. Asks Apple only when the setting
 * is on and never in demo mode.
 */
export function useApp(id: string): { name: string; named: boolean; icon: string | null } {
  const { appIcons, demo } = usePrefs();
  const info = useSyncExternalStore(onAppInfo, () => getAppInfo(id), () => null);
  const ask = appIcons && !demo;
  useEffect(() => {
    if (!id) return;
    if (ask) void requestAppInfo(id);
    else void loadAppInfo();
  }, [ask, id]);
  useEffect(() => { if (!ask) cancelAppInfo(); }, [ask]);
  const name = appName(id) ?? (demo ? null : info?.name ?? null);
  return { name: name ?? id, named: name !== null, icon: ask ? info?.icon ?? null : null };
}

/** The bundle ID for a second line, when the first line shows a name. */
export const idLine = (id: string, named: boolean) => (named && !isTypedApp(id) ? id : undefined);
