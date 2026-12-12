import * as SecureStore from '../secureStore';
import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';
import { Appearance } from 'react-native';

import { DEFAULT_DESIGN, DEFAULT_VIEW, type DesignId, isSelectable, isView, type ViewId } from '../theme';
import { type Corners, type Density, type FontId, isCorners, isDensity, isFont, isThemeChoice, PALETTES, type ThemeChoice } from '../theme/palettes';
import type { CaptureConfig } from '../types';

const K = { design: 'design', demo: 'demoMode', profile: 'nextdnsProfileId', key: 'nextdnsApiKey', view: 'uiView', theme: 'uiTheme', font: 'uiFont', density: 'uiDensity', corners: 'uiCorners', appIcons: 'appIconsFromApple' };

/** Light / dark for the whole app (also switches, alerts and the status bar). 'system' follows the iPhone. */
export type AppearanceChoice = 'system' | 'light' | 'dark';
export const APPEARANCES: { id: AppearanceChoice; label: string }[] = [
  { id: 'system', label: 'System' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
];
/** Forces light/dark for switches, alerts and the status bar to match the theme; 'system' follows the iPhone. */
/** react-native-web has no setColorScheme; web colours come from the palette anyway. */
const applyTheme = (c: ThemeChoice) => Appearance.setColorScheme?.(c === 'system' ? 'auto' : PALETTES[c].dark ? 'dark' : 'light');
const toAppearance = (c: ThemeChoice): AppearanceChoice => (c === 'system' ? 'system' : PALETTES[c].dark ? 'dark' : 'light');
export const LOOK_DEFAULTS = { theme: 'system' as ThemeChoice, font: 'plex' as FontId, density: 'comfortable' as Density, corners: 'soft' as Corners };

/** Synchronous first read, so the loading screen already has the saved design and light/dark. */
function readNow(key: string): string | null {
  try {
    return SecureStore.getItem(key);
  } catch {
    return null;
  }
}

interface Prefs {
  ready: boolean;
  design: DesignId;
  demo: boolean;
  /** Derived from the theme (kept for the hidden Pixel settings). */
  appearance: AppearanceChoice;
  theme: ThemeChoice;
  font: FontId;
  density: Density;
  corners: Corners;
  setTheme: (c: ThemeChoice) => void;
  setFont: (f: FontId) => void;
  setDensity: (d: Density) => void;
  setCorners: (c: Corners) => void;
  /** Back to Match system, Plex, Comfortable, Soft. */
  resetLook: () => void;
  /** Simple / Detailed / Pro. Presentation only: changing it never touches data. */
  view: ViewId;
  /** false until the person picks a view once (the chooser shows on first open, also for existing users). */
  viewChosen: boolean;
  /** Load app names and icons from Apple (sends app IDs to Apple). On unless turned off. */
  appIcons: boolean;
  setAppIcons: (on: boolean) => void;
  config: CaptureConfig | null;
  setDesign: (d: DesignId) => void;
  setDemo: (on: boolean) => void;
  setAppearance: (a: AppearanceChoice) => void;
  setView: (v: ViewId) => void;
  saveConfig: (c: CaptureConfig) => Promise<void>;
  clearConfig: () => Promise<void>;
}

const PrefsContext = createContext<Prefs | null>(null);

export function usePrefs(): Prefs {
  const p = useContext(PrefsContext);
  if (!p) throw new Error('usePrefs outside PrefsProvider');
  return p;
}

export function PrefsProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [design, setDesignState] = useState<DesignId>(() => {
    const d = readNow(K.design);
    return isSelectable(d) ? d : DEFAULT_DESIGN;
  });
  const [demo, setDemoState] = useState(true);
  const [theme, setThemeState] = useState<ThemeChoice>(() => {
    const v = readNow(K.theme);
    const c = isThemeChoice(v) ? v : LOOK_DEFAULTS.theme;
    applyTheme(c);
    return c;
  });
  const [font, setFontState] = useState<FontId>(() => { const v = readNow(K.font); return isFont(v) ? v : LOOK_DEFAULTS.font; });
  const [density, setDensityState] = useState<Density>(() => { const v = readNow(K.density); return isDensity(v) ? v : LOOK_DEFAULTS.density; });
  const [corners, setCornersState] = useState<Corners>(() => { const v = readNow(K.corners); return isCorners(v) ? v : LOOK_DEFAULTS.corners; });
  const [view, setViewState] = useState<ViewId>(() => {
    const v = readNow(K.view);
    return isView(v) ? v : DEFAULT_VIEW;
  });
  const [viewChosen, setViewChosen] = useState(() => isView(readNow(K.view)));
  const [appIcons, setAppIconsState] = useState(true);
  const [config, setConfig] = useState<CaptureConfig | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const [d, m, profileId, apiKey, v, icons] = await Promise.all([K.design, K.demo, K.profile, K.key, K.view, K.appIcons].map((k) => SecureStore.getItemAsync(k)));
        if (isView(v)) {
          setViewState(v);
          setViewChosen(true);
        }
        if (isSelectable(d)) setDesignState(d);
        else if (d) void SecureStore.setItemAsync(K.design, DEFAULT_DESIGN); // old Native/Report/Console or unknown -> Soft
        if (m === 'false') setDemoState(false);
        if (icons === 'false') setAppIconsState(false);
        if (profileId && apiKey) setConfig({ profileId, apiKey });
      } finally {
        setReady(true);
      }
    })();
  }, []);

  const value: Prefs = {
    ready,
    design,
    demo,
    appearance: toAppearance(theme),
    theme,
    font,
    density,
    corners,
    setTheme: (v) => {
      setThemeState(v);
      applyTheme(v);
      void SecureStore.setItemAsync(K.theme, v);
    },
    setFont: (v) => { setFontState(v); void SecureStore.setItemAsync(K.font, v); },
    setDensity: (v) => { setDensityState(v); void SecureStore.setItemAsync(K.density, v); },
    setCorners: (v) => { setCornersState(v); void SecureStore.setItemAsync(K.corners, v); },
    resetLook: () => {
      setThemeState(LOOK_DEFAULTS.theme);
      applyTheme(LOOK_DEFAULTS.theme);
      setFontState(LOOK_DEFAULTS.font);
      setDensityState(LOOK_DEFAULTS.density);
      setCornersState(LOOK_DEFAULTS.corners);
      for (const k of [K.theme, K.font, K.density, K.corners]) void SecureStore.deleteItemAsync(k);
    },
    view,
    viewChosen,
    appIcons,
    setAppIcons: (on) => {
      setAppIconsState(on);
      void SecureStore.setItemAsync(K.appIcons, String(on));
    },
    config,
    setDesign: (d) => {
      setDesignState(d);
      void SecureStore.setItemAsync(K.design, d);
    },
    setDemo: (on) => {
      setDemoState(on);
      void SecureStore.setItemAsync(K.demo, String(on));
    },
    setAppearance: (a) => {
      const c: ThemeChoice = a === 'system' ? 'system' : a === 'dark' ? 'graphite' : 'paper';
      setThemeState(c);
      applyTheme(c);
      void SecureStore.setItemAsync(K.theme, c);
    },
    setView: (v) => {
      setViewState(v);
      setViewChosen(true);
      void SecureStore.setItemAsync(K.view, v);
    },
    saveConfig: async (c) => {
      await SecureStore.setItemAsync(K.profile, c.profileId);
      await SecureStore.setItemAsync(K.key, c.apiKey);
      setConfig(c);
    },
    clearConfig: async () => {
      await SecureStore.deleteItemAsync(K.profile);
      await SecureStore.deleteItemAsync(K.key);
      setConfig(null);
    },
  };

  return <PrefsContext.Provider value={value}>{children}</PrefsContext.Provider>;
}
