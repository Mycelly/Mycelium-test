import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { type SFSymbol, SymbolView } from 'expo-symbols';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../../theme/Text';

import { useTheme, type ViewId } from '../../theme';
import { usePrefs } from '../prefs';
import { softTokens } from '../../theme/soft';
import { TAB_BAR_HEIGHT, tabBarBottom } from './Screen';

interface Tab { label: string; icon: SFSymbol; glyph: string }
const home: Tab = { label: 'Home', icon: 'house.fill', glyph: '⌂' };
const activity: Tab = { label: 'Activity', icon: 'dot.radiowaves.left.and.right', glyph: '≋' };
const apps: Tab = { label: 'Apps', icon: 'square.grid.2x2.fill', glyph: '▢' };
const tools: Tab = { label: 'Tools', icon: 'wrench.and.screwdriver.fill', glyph: '⚒' };
const settings: Tab = { label: 'Settings', icon: 'gearshape.fill', glyph: '⚙' };

/** Tabs per view, in order. Routes not listed are hidden in that view (they stay reachable only where linked). */
export const TABS: Record<ViewId, Record<string, Tab>> = {
  simple: { index: home, live: activity, 'by-app': apps, settings },
  detailed: { index: home, live: activity, companies: { label: 'Companies', icon: 'building.2.fill', glyph: '▦' }, 'by-app': apps, tools, settings },
  pro: {
    index: { label: 'Overview', icon: 'gauge.with.dots.needle.67percent', glyph: '◔' },
    live: { label: 'Log', icon: 'list.bullet.rectangle.fill', glyph: '≡' },
    companies: { label: 'Domains', icon: 'globe', glyph: '◍' },
    'by-app': apps,
    tools,
    settings,
  },
};
export const tabTitle = (view: ViewId, name: string) => TABS[view][name]?.label ?? '';

const glass = isLiquidGlassAvailable() && isGlassEffectAPIAvailable();

/** iOS-style floating tab bar: Liquid Glass on iOS 26 (solid fallback), SF Symbol over a 10 pt label, accent when chosen. */
export function SoftTabBar({ state, emitter, navigateToTab, insets }: BottomTabBarProps) {
  const t = useTheme();
  const k = softTokens(t);
  const c = t.colors;
  const { view } = usePrefs();

  const items = state.routes.map((route, i) => {
    const tab = TABS[view][route.name];
    if (!tab) return null;
    const focused = state.index === i;
    const color = focused ? c.accent : c.muted;
    const onPress = () => {
      const e = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
      if (!focused && !e.defaultPrevented) navigateToTab(route.key);
    };
    return (
      <Pressable
        key={route.key}
        accessibilityRole="tab"
        accessibilityState={{ selected: focused }}
        accessibilityLabel={tab.label}
        onPress={onPress}
        style={({ pressed }) => [styles.item, t.corners === 'sharp' && { borderRadius: 4 }, focused && { backgroundColor: k.accentBg }, { opacity: pressed ? 0.6 : 1 }]}
      >
        <SymbolView name={tab.icon} size={22} tintColor={color} fallback={<Text style={{ color, fontSize: 18 }}>{tab.glyph}</Text>} />
        <Text style={[styles.label, { color }]} maxFontSizeMultiplier={1.2} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{tab.label}</Text>
      </Pressable>
    );
  });

  return (
    <View pointerEvents="box-none" style={[styles.wrap, { bottom: tabBarBottom(insets.bottom) }]}>
      {glass ? (
        <GlassView glassEffectStyle="regular" colorScheme={t.dark ? 'dark' : 'light'} style={[styles.bar, t.corners === 'sharp' && { borderRadius: 6 }]}>{items}</GlassView>
      ) : (
        <View style={[styles.bar, t.corners === 'sharp' && { borderRadius: 6 }, { backgroundColor: c.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: c.separator }, k.shadow]}>{items}</View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 16, right: 16 },
  bar: { height: TAB_BAR_HEIGHT, borderRadius: TAB_BAR_HEIGHT / 2, borderCurve: 'continuous', flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6, overflow: 'hidden' },
  item: { flex: 1, height: TAB_BAR_HEIGHT - 12, borderRadius: (TAB_BAR_HEIGHT - 12) / 2, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center', gap: 2 },
  label: { fontSize: 10, fontWeight: '500' },
});
