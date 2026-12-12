import { Tabs } from 'expo-router/js-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '../../theme';
import { usePrefs } from '../../ui/prefs';
import { TAB_BAR_HEIGHT, TabBarSpaceContext, tabBarBottom } from '../../ui/soft/Screen';
import { SoftTabBar, tabTitle } from '../../ui/soft/TabBar';

/** Tabs per view (Simple: Home, Activity, Apps, Settings; Detailed and Pro: six). Titles are inside the screens. */
export default function TabsLayout() {
  const t = useTheme();
  const { view } = usePrefs();
  const insets = useSafeAreaInsets(); // real insets here, outside the tab screens
  // Room under the last row: bar + its gap (at least the home-indicator height, in case insets read 0 here) + 40.
  const space = TAB_BAR_HEIGHT + Math.max(tabBarBottom(insets.bottom), 34) + 40;
  const screen = (name: string) => ({ title: tabTitle(view, name) || name });

  return (
    <TabBarSpaceContext.Provider value={space}>
    <Tabs
      tabBar={(props) => <SoftTabBar {...props} />}
      screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: t.colors.bg }, animation: 'fade' }}
    >
      <Tabs.Screen name="index" options={screen('index')} />
      <Tabs.Screen name="live" options={screen('live')} />
      <Tabs.Screen name="companies" options={screen('companies')} />
      <Tabs.Screen name="by-app" options={screen('by-app')} />
      <Tabs.Screen name="tools" options={screen('tools')} />
      <Tabs.Screen name="settings" options={screen('settings')} />
    </Tabs>
    </TabBarSpaceContext.Provider>
  );
}
