import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import * as SystemUI from 'expo-system-ui';
import { useEffect, useMemo } from 'react';
import { useColorScheme } from 'react-native';

import { IBMPlexMono_400Regular } from '@expo-google-fonts/ibm-plex-mono/400Regular';
import { IBMPlexMono_500Medium } from '@expo-google-fonts/ibm-plex-mono/500Medium';
import { IBMPlexMono_600SemiBold } from '@expo-google-fonts/ibm-plex-mono/600SemiBold';
import { IBMPlexSans_400Regular } from '@expo-google-fonts/ibm-plex-sans/400Regular';
import { IBMPlexSans_500Medium } from '@expo-google-fonts/ibm-plex-sans/500Medium';
import { IBMPlexSans_600SemiBold } from '@expo-google-fonts/ibm-plex-sans/600SemiBold';
import { IBMPlexSans_700Bold } from '@expo-google-fonts/ibm-plex-sans/700Bold';
import { Newsreader_600SemiBold } from '@expo-google-fonts/newsreader/600SemiBold';

import { makeTheme, ThemeContext } from '../theme';
import { headerFont } from '../theme/Text';
import { PIXEL_FONT } from '../theme/pixel';
import { BlockingProvider } from '../ui/blocking';
import { AppLinksProvider } from '../ui/appLinks';
import { BootScreen } from '../ui/BootScreen';
import { DataProvider } from '../ui/live';
import { PrefsProvider, usePrefs } from '../ui/prefs';
import { ReportProvider } from '../ui/privacyReport';
import { ViewChooserScreen } from '../ui/ViewChooser';
import { installWebAlert } from '../ui/webAlert';

installWebAlert();

function ThemedStack() {
  const { ready, design, viewChosen, theme, font, density, corners } = usePrefs();
  const scheme = useColorScheme();
  const [fontReady, fontError] = useFonts({ [PIXEL_FONT]: require('../../assets/pixel/PixelifySans.ttf') });
  const [textFonts] = useFonts({
    IBMPlexSans_400Regular, IBMPlexSans_500Medium, IBMPlexSans_600SemiBold, IBMPlexSans_700Bold,
    IBMPlexMono_400Regular, IBMPlexMono_500Medium, IBMPlexMono_600SemiBold, Newsreader_600SemiBold,
  });
  const t = useMemo(
    () => makeTheme({ design, choice: theme, systemDark: scheme === 'dark', font, density, corners, fontsReady: textFonts, pixelFontReady: fontReady }),
    [design, theme, scheme, font, density, corners, textFonts, fontReady],
  );
  // Root view colour behind every screen and transition, so nothing flashes white in dark mode.
  useEffect(() => { void SystemUI.setBackgroundColorAsync(t.colors.bg); }, [t.colors.bg]);
  // Pixel waits for its font too, so text does not jump from the system font.
  const booting = !ready || (design === 'pixel' && !fontReady && !fontError);
  if (booting) return <><StatusBar style={t.dark ? 'light' : 'dark'} /><BootScreen t={t} /></>;
  const c = t.colors;
  if (!viewChosen) {
    return (
      <ThemeContext.Provider value={t}>
        <StatusBar style={t.dark ? 'light' : 'dark'} />
        <ViewChooserScreen />
      </ThemeContext.Provider>
    );
  }

  return (
    <ThemeContext.Provider value={t}>
      <DataProvider>
      <BlockingProvider>
      <AppLinksProvider>
      <ReportProvider>
      <StatusBar style={t.dark ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: c.bg },
          headerTintColor: c.accent,
          headerTitleStyle: { color: c.text, fontFamily: headerFont(t) },
          headerLargeTitleStyle: { color: c.text, fontFamily: headerFont(t, true) },
          headerShadowVisible: false,
          contentStyle: { backgroundColor: c.bg },
          headerLargeTitleShadowVisible: false,
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false, title: 'Home' }} />
        <Stack.Screen name="company/[name]" options={{ headerBackTitle: 'Back' }} />
        <Stack.Screen name="apps" options={{ title: 'App Privacy Report', headerBackTitle: 'Back' }} />
        <Stack.Screen name="app-detail" options={{ title: 'App', headerBackTitle: 'Back' }} />
        <Stack.Screen name="blocklist" options={{ title: 'Block list', headerBackTitle: 'Back' }} />
        <Stack.Screen name="setup" options={{ title: 'Start monitoring' }} />
        <Stack.Screen name="app-check" options={{ title: 'App check' }} />
      </Stack>
      </ReportProvider>
      </AppLinksProvider>
      </BlockingProvider>
      </DataProvider>
    </ThemeContext.Provider>
  );
}

export default function RootLayout() {
  return (
    <PrefsProvider>
      <ThemedStack />
    </PrefsProvider>
  );
}
