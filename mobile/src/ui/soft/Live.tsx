import { router, useFocusEffect } from 'expo-router';
import { type ReactNode, useCallback, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { DEMO_LABEL } from '../../mocks';
import { useTheme } from '../../theme';
import { categoryColor, softTokens, TYPE } from '../../theme/soft';
import { Text } from '../../theme/Text';
import type { Contact } from '../../types';
import { useAppLinks } from '../appLinks';
import { categoryLabel } from '../data';
import { useSource } from '../live';
import { type Feed, RECENT_MIN, useLiveFeed } from '../liveFeed';
import { filterLive, type LiveFilter } from '../model';
import { Card } from './Card';
import { DeviceLine } from './Home';
import { InfoNote } from './InfoNote';
import { Segmented } from './kit';
import { enter, listLayout } from './motion';
import { SoftButton, useLargeText } from './parts';
import { SoftScreen } from './Screen';

const SHOWN = 60;
export const clock = (ms: number | string) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
export const rowKey = (c: Contact) => `${c.timestamp}|${c.domain}|${c.status}`;

/** Keys of the rows that were there on the first load: only rows after that animate in. */
export function useNewRows(rows: Contact[]) {
  const first = useRef<Set<string> | null>(null);
  if (first.current === null && rows.length > 0) first.current = new Set(rows.map(rowKey));
  return (c: Contact) => first.current !== null && !first.current.has(rowKey(c));
}

/** One status line: error, live with last update, or paused. No polling details. */
export function feedLine(feed: Feed): string {
  if (feed.error) return feed.running ? `${feed.error} Trying again in ${feed.retryInSec} s.` : feed.error;
  if (!feed.running) return 'Paused. The list is kept.';
  return feed.checkedAt ? `Live · since ${clock(feed.startedAt ?? feed.checkedAt).slice(0, 5)} · updated ${clock(feed.checkedAt)}` : 'Loading the last few minutes…';
}

/** Starts by itself when the tab opens (with the last 15 minutes), pauses when you leave, catches up on return. */
export function SoftLive({ embedded }: { embedded?: boolean } = {}) {
  const t = useTheme();
  const c = t.colors;
  const src = useSource();
  const { thisPhone } = useAppLinks();
  const { feed, stop, resume, canRun } = useLiveFeed();
  const [filter, setFilter] = useState<LiveFilter>('all');
  const rows = useMemo(() => filterLive(feed.rows, filter), [feed.rows, filter]);
  const isNew = useNewRows(feed.rows);

  useFocusEffect(
    useCallback(() => {
      if (!canRun) return;
      resume();
      return stop;
    }, [canRun, resume, stop]),
  );

  const wrap = (status: [string, 'good' | 'danger' | 'neutral'], body: ReactNode) =>
    embedded ? <View style={styles.embedded}>{body}</View> : <SoftScreen title="Activity" subtitle={<DeviceLine status={status[0]} tone={status[1]} />}>{body}</SoftScreen>;
  if (!canRun) {
    return wrap(['Not set up', 'neutral'],
      <>
        <Card index={0} style={styles.stateCard}>
          <Text style={[TYPE.headline, { color: c.text }]}>See lookups as they happen</Text>
          <Text style={[TYPE.body, { color: c.muted }]}>Start monitoring once, then come back here.</Text>
          <SoftButton label="Start monitoring" icon="play.fill" primary onPress={() => router.push('/setup')} />
        </Card>
      </>,
    );
  }

  const status: [string, 'good' | 'danger' | 'neutral'] = feed.error ? ['Not reachable', 'danger'] : feed.running ? ['Watching', 'good'] : ['Paused', 'neutral'];
  const trackers = feed.rows.filter((r) => r.company).length;
  const refused = feed.rows.filter((r) => r.status === 'blocked').length;

  return wrap(status,
    <>
      {feed.demo ? <Text style={[TYPE.footnote, { color: c.demoText }]}>{DEMO_LABEL}</Text> : null}
      <View style={styles.statusRow}>
        <Text style={[TYPE.footnote, styles.flex, { color: feed.error ? c.danger : c.muted }]}>{feedLine(feed)}</Text>
        <Pressable accessibilityRole="button" onPress={feed.running ? stop : resume} hitSlop={8}>
          <Text style={[TYPE.footnote, { color: c.accent, fontWeight: '600' }]}>{feed.running ? 'Pause' : 'Resume'}</Text>
        </Pressable>
      </View>

      <Segmented
        value={filter}
        onChange={setFilter}
        options={[
          { id: 'all', label: 'All', count: feed.rows.length },
          { id: 'trackers', label: 'Trackers', count: trackers },
          { id: 'blocked', label: 'Refused', count: refused },
        ]}
      />
      {rows.length === 0 ? (
        <Card index={1}>
          <Text style={[TYPE.body, { color: c.muted }]}>
            {!feed.checkedAt ? 'Loading…' : feed.rows.length ? 'Nothing in this filter yet.' : `No lookups in the last ${RECENT_MIN} minutes. New ones appear at the top.`}
          </Text>
        </Card>
      ) : (
        <Card index={1} padded={false}>
          {rows.slice(0, SHOWN).map((x, i) => (
            <Animated.View key={rowKey(x)} entering={isNew(x) ? enter(0) : undefined} layout={listLayout}>
              {i > 0 ? <View style={[styles.sep, { backgroundColor: c.separator }]} /> : null}
              <LookupRow c={x} />
            </Animated.View>
          ))}
        </Card>
      )}
      {rows.length > SHOWN ? <Text style={[TYPE.footnote, { color: c.muted }]}>{`Showing the newest ${SHOWN}.`}</Text> : null}
      {thisPhone && rows.length ? <Text style={[TYPE.footnote, { color: c.muted }]}>Tap a lookup to say which app it is from.</Text> : null}
      <InfoNote src={src} />
    </>,
  );
}

/** Time, domain (full contrast) and, for trackers, the company with its category colour. Got-through trackers get the signal mark. */
export function LookupRow({ c }: { c: Contact }) {
  const t = useTheme();
  const k = softTokens(t);
  const { thisPhone, pick } = useAppLinks();
  const tracker = !!c.company;
  const refused = c.status === 'blocked';
  const large = useLargeText();
  const label = `${clock(c.timestamp)}, ${c.domain}${tracker ? `, tracker: ${c.company}` : ''}${refused ? ', refused' : tracker ? ', got through' : ''}`;
  return (
    <Pressable
      disabled={!thisPhone}
      onPress={() => pick(c.domain)}
      accessibilityRole={thisPhone ? 'button' : undefined}
      accessibilityHint={thisPhone ? 'Say which app this is from' : undefined}
      accessibilityLabel={label}
      style={({ pressed }) => [styles.row, { minHeight: k.row - 8, opacity: pressed ? 0.6 : 1 }, large && styles.rowLarge]}
    >
      <View style={[styles.mark, { backgroundColor: tracker && !refused ? t.colors.danger : 'transparent' }]} />
      <Text style={[styles.time, { color: t.colors.muted }]}>{clock(c.timestamp)}</Text>
      <View style={styles.rowText}>
        <Text numberOfLines={1} ellipsizeMode="middle" style={[styles.domain, { color: t.colors.text, fontFamily: t.fonts.mono }]}>{c.domain}</Text>
        {tracker || refused ? (
          <View style={styles.meta}>
            {tracker ? <View style={[styles.catDot, { backgroundColor: categoryColor(c.category ?? '', t) }]} /> : null}
            <Text style={[TYPE.footnote, { color: t.colors.muted }]} numberOfLines={1}>
              {[c.company, c.category ? categoryLabel(c.category) : null, refused ? 'refused' : null].filter(Boolean).join(' · ')}
            </Text>
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  embedded: { gap: 12 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  stateCard: { gap: 12, padding: 20 },
  sep: { height: StyleSheet.hairlineWidth, marginLeft: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingRight: 16, paddingVertical: 8 },
  rowLarge: { flexDirection: 'column', alignItems: 'flex-start', paddingLeft: 16 },
  mark: { width: 3, alignSelf: 'stretch', borderRadius: 2 },
  time: { fontSize: 12, fontVariant: ['tabular-nums'], width: 62 },
  rowText: { flex: 1, minWidth: 0, gap: 2 },
  domain: { fontSize: 14, lineHeight: 19 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  catDot: { width: 7, height: 7, borderRadius: 4 },
});
