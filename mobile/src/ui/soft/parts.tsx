// Small Soft parts: Pill, IconButton, StatTile, SectionHeader, ListCard + ListRow.
import { type SFSymbol, SymbolView } from 'expo-symbols';
import { Children, type ReactNode } from 'react';
import { Pressable, StyleSheet, Switch, useWindowDimensions, View } from 'react-native';
import { Text } from '../../theme/Text';
import Animated from 'react-native-reanimated';

import { useTheme } from '../../theme';
import { softTokens } from '../../theme/soft';
import { Card } from './Card';
import { AnimatedPressable, listLayout, usePressScale } from './motion';

export type Tone = 'danger' | 'good' | 'neutral' | 'accent';

/** Row padding 16 + icon 32 + gap 16: where row text starts. */
const ROW_TEXT_INSET = 64;

/** The row starts with a 32 pt icon. */
const hasLead = (child: unknown) => {
  const p = (child as { props?: { icon?: unknown; leading?: unknown } }).props;
  return !!(p?.icon || p?.leading);
};

/** True at the accessibility text sizes (AX1+): rows stack instead of squeezing side by side. */
export const useLargeText = () => useWindowDimensions().fontScale >= 1.5;

function useTone(tone: Tone) {
  const t = useTheme();
  const k = softTokens(t);
  return {
    danger: { fg: t.colors.danger, bg: k.dangerBg },
    good: { fg: t.colors.good, bg: k.goodBg },
    neutral: { fg: t.colors.muted, bg: k.neutralBg },
    accent: { fg: t.colors.accent, bg: k.neutralBg },
  }[tone];
}

/** Small pill badge. Red = needs blocking, green = blocked / good. */
export function Pill({ label, tone = 'neutral', dot = true }: { label: string; tone?: Tone; dot?: boolean }) {
  const c = useTone(tone);
  const t = useTheme();
  return (
    <View style={[styles.pill, { backgroundColor: c.bg, borderRadius: softTokens(t).radius.pill }]}>
      {dot ? <View style={[styles.dot, { backgroundColor: c.fg }]} /> : null}
      <Text style={[styles.pillText, { color: c.fg }]}>{label}</Text>
    </View>
  );
}

/** Text shown where SF Symbols are not available (Android). */
function Glyph({ text, color, size }: { text: string; color: string; size: number }) {
  return <Text style={{ color, fontSize: size * 0.8, fontWeight: '600' }}>{text}</Text>;
}

interface IconProps { icon: SFSymbol; glyph: string; label: string; onPress: () => void; variant?: 'surface' | 'dark' | 'accent'; size?: number }

/** Round icon button (SF Symbol). `glyph` is the fallback on Android. */
export function IconButton({ icon, glyph, label, onPress, variant = 'surface', size = 44 }: IconProps) {
  const t = useTheme();
  const k = softTokens(t);
  const press = usePressScale(0.92);
  const bg = variant === 'dark' ? k.hero : variant === 'accent' ? t.colors.accent : t.colors.surface;
  const fg = variant === 'surface' ? t.colors.text : variant === 'accent' ? t.colors.onAccent : k.heroText;
  return (
    <AnimatedPressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      onPress={onPress}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      style={[
        styles.icon,
        { width: size, height: size, borderRadius: size / 2, borderCurve: 'continuous', backgroundColor: bg },
        variant === 'surface' ? k.shadow : null,
        variant === 'surface' && k.border ? { borderWidth: StyleSheet.hairlineWidth, borderColor: k.border } : null,
        press.style,
      ]}
    >
      <SymbolView name={icon} size={size * 0.42} tintColor={fg} weight="medium" fallback={<Glyph text={glyph} color={fg} size={size * 0.42} />} />
    </AnimatedPressable>
  );
}

/** Pill-shaped text button. Primary = accent fill (iOS style), secondary = surface. */
export function SoftButton({ label, onPress, primary, icon, small }: { label: string; onPress: () => void; primary?: boolean; icon?: SFSymbol; /** Fits its label instead of the full width. */ small?: boolean }) {
  const t = useTheme();
  const k = softTokens(t);
  const press = usePressScale(0.96);
  return (
    <AnimatedPressable
      accessibilityRole="button"
      onPress={onPress}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      style={[
        styles.btn,
        small && styles.btnSmall,
        { backgroundColor: primary ? t.colors.accent : t.colors.surface, borderRadius: k.radius.control + 2 },
        !primary && k.border ? { borderWidth: StyleSheet.hairlineWidth, borderColor: k.border } : null,
        !primary ? k.shadow : null,
        press.style,
      ]}
    >
      <View style={styles.btnInner}>
        {icon ? <SymbolView name={icon} size={17} tintColor={primary ? t.colors.onAccent : t.colors.text} weight="semibold" /> : null}
        <Text style={[styles.btnText, small && styles.btnTextSmall, { color: primary ? t.colors.onAccent : t.colors.text }]}>{label}</Text>
      </View>
    </AnimatedPressable>
  );
}

/** Small stat tile: number (counts up), label, optional tone for the number. */
export function StatTile({ value, label, tone, index, suffix }: { value: number; label: string; tone?: Tone; index?: number; suffix?: string }) {
  const t = useTheme();
  const k = softTokens(t);
  const c = useTone(tone ?? 'neutral');
  return (
    <Card index={index} padded={false} style={[styles.tile, { borderRadius: k.radius.tile, borderCurve: 'continuous' }]} accessibilityLabel={`${value.toLocaleString()}${suffix ?? ''} ${label}`}>
      <Text style={[styles.tileNum, { color: tone ? c.fg : t.colors.text }]} maxFontSizeMultiplier={1.3} numberOfLines={1} adjustsFontSizeToFit>
        {`${value.toLocaleString()}${suffix ?? ''}`}
      </Text>
      <Text style={[styles.tileLbl, { color: t.colors.muted }]} numberOfLines={2}>{label}</Text>
    </Card>
  );
}

/** Section title with an optional text action on the right (e.g. "See all"). */
export function SectionHeader({ title, action }: { title: string; action?: { label: string; onPress: () => void } }) {
  const t = useTheme();
  return (
    <View style={styles.sh}>
      <Text style={[styles.shTitle, { color: t.colors.text }]} accessibilityRole="header">{title}</Text>
      {action ? (
        <Text style={[styles.shAction, { color: t.colors.accent }]} onPress={action.onPress} accessibilityRole="button" suppressHighlighting>
          {action.label}
        </Text>
      ) : null}
    </View>
  );
}

/** Card that holds ListRows. Separators start where the row text starts (iOS inset). Rows animate when the list changes. */
export function ListCard({ children, index }: { children: ReactNode; index?: number }) {
  const t = useTheme();
  const large = useLargeText();
  const items = Children.toArray(children);
  const inset = (child: unknown) => (hasLead(child) && !large ? ROW_TEXT_INSET : 16);
  return (
    <Card index={index} padded={false} style={styles.listCard}>
      {items.map((child, i) => (
        <Animated.View key={(child as { key?: string }).key ?? i} layout={listLayout}>
          {i > 0 && <View style={[styles.sep, { marginLeft: inset(child), backgroundColor: t.colors.separator }]} />}
          {child}
        </Animated.View>
      ))}
    </Card>
  );
}

interface RowProps {
  title: string;
  subtitle?: string;
  icon?: SFSymbol;
  /** Own 32 pt picture instead of `icon` (app icons). */
  leading?: ReactNode;
  /** Extra content under the text, reachable on its own (links). */
  footer?: ReactNode;
  glyph?: string;
  tone?: Tone;
  right?: ReactNode;
  onPress?: () => void;
  chevron?: boolean;
  /** Extra words for VoiceOver on pressable rows, e.g. what a pill on the right says. */
  a11yExtra?: string;
  /** Ticked row (e.g. the chosen design); read by VoiceOver as selected. */
  selected?: boolean;
  /** Simple view: taller row, larger title. */
  big?: boolean;
}

export function ListRow({ title, subtitle, icon, leading, footer, glyph = '•', tone = 'neutral', right, onPress, chevron, selected, a11yExtra, big }: RowProps) {
  const t = useTheme();
  const c = useTone(tone);
  const large = useLargeText();
  const label = [title, subtitle, a11yExtra].filter(Boolean).join(', ');
  const text = (
    // Pressable rows are read as one button; plain rows group icon + text so controls on the right stay reachable.
    <View style={styles.rowText} accessible={!onPress} accessibilityLabel={onPress ? undefined : label} accessibilityState={!onPress && selected ? { selected } : undefined}>
      <Text numberOfLines={large ? 4 : 2} style={[styles.rowTitle, big && styles.rowTitleBig, { color: t.colors.text }]}>{title}</Text>
      {subtitle ? <Text numberOfLines={large ? 6 : 2} style={[styles.rowSub, { color: t.colors.muted }]}>{subtitle}</Text> : null}
      {large && right ? <View style={styles.rowRightLarge}>{right}</View> : null}
    </View>
  );
  const k = softTokens(t);
  const body = (
    <View style={[styles.row, { minHeight: k.row }, big && styles.rowBig]}>
      {leading && !large ? leading : null}
      {icon && !large ? (
        <View style={[styles.rowIcon, { backgroundColor: c.bg, borderRadius: Math.min(10, k.radius.control) }]}>
          <SymbolView name={icon} size={17} tintColor={c.fg} fallback={<Glyph text={glyph} color={c.fg} size={17} />} />
        </View>
      ) : null}
      {footer ? <View style={styles.rowText}>{text}{footer}</View> : text}
      {large ? null : right}
      {chevron ? (
        <SymbolView name="chevron.forward" size={13} tintColor={t.colors.faint} weight="semibold" fallback={<Glyph text="›" color={t.colors.faint} size={18} />} />
      ) : null}
    </View>
  );
  if (!onPress) return body;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={selected ? { selected } : undefined} onPress={onPress} style={({ pressed }) => ({ backgroundColor: pressed ? t.colors.separator : 'transparent' })}>
      {body}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pill: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', borderRadius: 999, borderCurve: 'continuous', paddingHorizontal: 8, paddingVertical: 4, gap: 4 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  pillText: { fontSize: 13, fontWeight: '600' },
  icon: { alignItems: 'center', justifyContent: 'center' },
  btn: { borderCurve: 'continuous', paddingHorizontal: 20, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  btnSmall: { alignSelf: 'flex-start', minHeight: 36, paddingHorizontal: 14 },
  btnTextSmall: { fontSize: 15 },
  btnText: { fontSize: 17, fontWeight: '600' },
  btnInner: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  tile: { flex: 1, paddingHorizontal: 16, paddingVertical: 16, justifyContent: 'flex-start' },
  tileNum: { fontSize: 24, lineHeight: 28, fontWeight: '700', letterSpacing: -0.5, fontVariant: ['tabular-nums'] },
  tileLbl: { fontSize: 13, lineHeight: 16, marginTop: 4 },
  sh: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginTop: 8, minHeight: 32 },
  shTitle: { fontSize: 17, fontWeight: '600', flexShrink: 1 },
  shAction: { fontSize: 17 },
  listCard: { overflow: 'visible' },
  sep: { height: StyleSheet.hairlineWidth },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 8, minHeight: 56, gap: 16 },
  rowIcon: { width: 32, height: 32, borderRadius: 10, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center' },
  rowText: { flex: 1, minWidth: 0 },
  rowTitle: { fontSize: 17 },
  rowTitleBig: { fontWeight: '600' },
  rowBig: { minHeight: 68, paddingVertical: 12 },
  rowSub: { fontSize: 13, lineHeight: 18 },
  rowRightLarge: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 8 },
});

/** iOS switch in theme colours: on = accent, off = a visible neutral, white knob. */
export function SoftSwitch({ value, onValueChange, disabled, label }: { value: boolean; onValueChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  const t = useTheme();
  return (
    <Switch
      value={value}
      onValueChange={onValueChange}
      disabled={disabled}
      trackColor={{ true: t.colors.accent, false: t.colors.switchOff }}
      ios_backgroundColor={t.colors.switchOff}
      thumbColor="#FFFFFF"
      accessibilityLabel={label}
    />
  );
}
