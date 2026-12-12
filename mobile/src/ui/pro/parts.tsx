// Pro building blocks: dense stat grid, monospace domain row with long-press copy and an inline block control.
import { router } from 'expo-router';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../../theme/Text';

import { useTheme } from '../../theme';
import { TYPE } from '../../theme/soft';
import { confirmBlock, useBlocking } from '../blocking';
import { categoryLabel } from '../data';
import { FromApp } from '../FromApp';
import { isBlockedStatus, num, statusLabel, type TableRow } from '../model';
import { Card } from '../soft/Card';
import { copyText } from '../soft/kit';

export const hhmm = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** Grid of small numbers, 3 per row. */
export function StatGrid({ items }: { items: { label: string; value: string | number; tone?: 'danger' | 'good' }[] }) {
  const t = useTheme();
  const c = t.colors;
  return (
    <Card padded={false} style={styles.grid}>
      {items.map((it) => (
        <View key={it.label} style={[styles.cell, { borderColor: c.separator }]} accessible accessibilityLabel={`${it.label}: ${it.value}`}>
          <Text style={[styles.cellNum, { color: it.tone === 'danger' ? c.danger : it.tone === 'good' ? c.good : c.text, fontVariant: ['tabular-nums'] }]} numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.3}>
            {typeof it.value === 'number' ? num(it.value) : it.value}
          </Text>
          <Text style={[TYPE.footnote, { color: c.muted }]} numberOfLines={2}>{it.label}</Text>
        </View>
      ))}
    </Card>
  );
}

/**
 * One domain, nothing truncated: domain (mono, wraps) with its action; company and category; lookups and
 * first-last seen; status on its own line. Tap opens the company, long-press copies the domain.
 */
export function DomainLine({ r, onCopied, showCompany = true, flush }: { r: TableRow; onCopied: (d: string) => void; showCompany?: boolean; /** No side padding (hairline tables). */ flush?: boolean }) {
  const t = useTheme();
  const c = t.colors;
  const b = useBlocking();
  const st = statusLabel(r.status, b.available);
  const stColor = isBlockedStatus(r.status) ? c.good : r.status === 'needs' && b.available ? c.danger : c.muted;
  const mono = { fontVariant: ['tabular-nums' as const], color: c.text };
  const open = showCompany && r.company ? () => router.push({ pathname: '/company/[name]', params: { name: r.company! } }) : undefined;
  return (
    <Pressable
      onPress={open}
      onLongPress={() => void copyText(r.domain).then(() => onCopied(r.domain))}
      delayLongPress={350}
      accessibilityRole={open ? 'button' : undefined}
      accessibilityLabel={`${r.domain}${r.company ? `, ${r.company}` : ''}, ${r.hits} lookups, first ${hhmm(r.firstSeen)}, last ${hhmm(r.lastSeen)}${st ? `, ${st}` : ''}`}
      accessibilityHint={open ? 'Opens the company. Long-press to copy the domain' : 'Long-press to copy the domain'}
      style={({ pressed }) => [styles.line, !flush && styles.inset, { backgroundColor: pressed ? c.track : 'transparent' }]}
    >
      <View style={styles.top}>
        <Text style={[styles.domain, { color: c.text, fontFamily: t.fonts.mono }]}>{r.domain}</Text>
        <Action r={r} />
      </View>
      {showCompany && r.company ? (
        <Text style={[styles.meta, { color: c.muted }]}>{`${r.company}${r.category ? ` · ${categoryLabel(r.category)}` : ''}`}</Text>
      ) : null}
      <Text style={[styles.meta, { color: c.muted }]}>
        <Text style={mono}>{num(r.hits)}</Text>
        {r.hits === 1 ? ' lookup · ' : ' lookups · '}
        <Text style={mono}>{hhmm(r.firstSeen) === hhmm(r.lastSeen) ? hhmm(r.lastSeen) : `${hhmm(r.firstSeen)}–${hhmm(r.lastSeen)}`}</Text>
      </Text>
      {st ? (
        <Text style={[styles.meta, { color: stColor }]}>
          {st}
          {r.refused > 0 ? ` · ${num(r.refused)} refused` : ''}
        </Text>
      ) : null}
      <FromApp domain={r.domain} />
    </Pressable>
  );
}

/** Block (confirm) / Undo / Allow / Refuse again; nothing where blocking is not available. */
function Action({ r }: { r: TableRow }) {
  const t = useTheme();
  const c = t.colors;
  const b = useBlocking();
  if (r.status === 'pending') return <ActivityIndicator color={c.muted} accessibilityLabel={`Updating ${r.domain}`} />;
  if (!b.available) return null;
  const btn = (label: string, a11y: string, run: () => void, danger?: boolean) => (
    <Pressable accessibilityRole="button" accessibilityLabel={a11y} hitSlop={8} onPress={run} style={({ pressed }) => [styles.btn, { borderColor: danger ? c.danger : c.separator, opacity: pressed ? 0.6 : 1 }]}>
      <Text style={[styles.btnText, { color: danger ? c.danger : c.accent }]}>{label}</Text>
    </Pressable>
  );
  if (r.status === 'yours') return btn('Undo', `Undo block of ${r.blockedBy ?? r.domain}`, () => void b.undo(r.blockedBy ?? r.domain));
  if (r.status === 'shield') return btn('Allow', `Allow ${r.domain}`, () => void b.allow(r.domain));
  if (r.status === 'allowed') return btn('Undo', `Refuse ${r.allowedBy ?? r.domain} again`, () => void b.unallow(r.allowedBy ?? r.domain));
  if (r.status === 'needs') return btn('Block', `Block ${r.domain}`, () => confirmBlock(r.domain, r.company ?? r.domain, () => void b.block(r.domain)), true);
  return null;
}

export function Copied({ domain }: { domain: string | null }) {
  const t = useTheme();
  if (!domain) return null;
  return (
    <View style={[styles.toast, { backgroundColor: t.colors.text }]} accessibilityLiveRegion="polite" pointerEvents="none">
      <Text style={[TYPE.footnote, { color: t.colors.bg, fontFamily: t.fonts.mono }]} numberOfLines={1}>{`Copied ${domain}`}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', overflow: 'hidden' },
  cell: { width: '33.333%', paddingHorizontal: 12, paddingVertical: 10, borderRightWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth, gap: 2 },
  cellNum: { fontSize: 20, lineHeight: 24, fontWeight: '600', fontVariant: ['tabular-nums'] },
  line: { paddingVertical: 10, gap: 3 },
  inset: { paddingHorizontal: 12 },
  top: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  domain: { flex: 1, minWidth: 0, fontSize: 14, lineHeight: 19, fontWeight: '500' },
  meta: { fontSize: 13, lineHeight: 18 },
  btn: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, minHeight: 30, minWidth: 64, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  btnText: { fontSize: 13, fontWeight: '600' },
  toast: { position: 'absolute', alignSelf: 'center', bottom: 120, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, maxWidth: '90%' },
});

export const proStyles = StyleSheet.create({ sep: { height: StyleSheet.hairlineWidth } });
