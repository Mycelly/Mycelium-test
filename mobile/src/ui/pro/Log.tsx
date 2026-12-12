// Pro Log: live lookups as a dense, searchable, filterable list (virtualised). Long-press copies a domain.
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../../theme/Text';

import { DEMO_LABEL } from '../../mocks';
import { useTheme } from '../../theme';
import { SPACE, TYPE } from '../../theme/soft';
import type { Contact } from '../../types';
import { InfoNote } from '../soft/InfoNote';
import { clock, feedLine, rowKey, useNewRows } from '../soft/Live';
import { enter } from '../soft/motion';
import Animated from 'react-native-reanimated';
import { useAppLinks } from '../appLinks';
import { categoryLabel } from '../data';
import { useSource } from '../live';
import { RECENT_MIN, useLiveFeed } from '../liveFeed';
import { filterLive, type LiveFilter } from '../model';
import { Card } from '../soft/Card';
import { DeviceLine } from '../soft/Home';
import { copyText, SearchField, Segmented, useToast } from '../soft/kit';
import { SoftButton } from '../soft/parts';
import { SoftListScreen, SoftScreen } from '../soft/Screen';
import { Copied } from './parts';


export function ProLog() {
  const t = useTheme();
  const c = t.colors;
  const src = useSource();
  const { feed, stop, resume, canRun } = useLiveFeed();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<LiveFilter>('all');
  const [copied, setCopied] = useToast();

  useFocusEffect(
    useCallback(() => {
      if (!canRun) return;
      resume();
      return stop;
    }, [canRun, resume, stop]),
  );
  const rows = useMemo(() => filterLive(feed.rows, filter, q), [feed.rows, filter, q]);
  const isNew = useNewRows(feed.rows);

  if (!canRun) {
    return (
      <SoftScreen title="Log" subtitle={<DeviceLine status="Not set up" tone="neutral" />}>
        <Card style={{ gap: SPACE.m, padding: SPACE.l }}>
          <Text style={[TYPE.body, { color: c.muted }]}>Start monitoring to see lookups as they happen.</Text>
          <SoftButton label="Start monitoring" icon="play.fill" primary onPress={() => router.push('/setup')} />
        </Card>
      </SoftScreen>
    );
  }

  const status: [string, 'good' | 'danger' | 'neutral'] = feed.error ? ['Not reachable', 'danger'] : feed.running ? ['Watching', 'good'] : ['Paused', 'neutral'];
  const blocked = feed.rows.filter((r) => r.status === 'blocked').length;
  const header = (
    <>
      {feed.demo ? <Text style={[TYPE.footnote, { color: c.demoText }]}>{DEMO_LABEL}</Text> : null}
      <View style={styles.bar}>
        <Text style={[TYPE.footnote, { flex: 1, color: feed.error ? c.danger : c.muted }]}>{feedLine(feed)}</Text>
        <Pressable accessibilityRole="button" onPress={feed.running ? stop : resume} hitSlop={8}>
          <Text style={[TYPE.footnote, { color: c.accent, fontWeight: '600' }]}>{feed.running ? 'Pause' : 'Resume'}</Text>
        </Pressable>
      </View>
      <SearchField value={q} onChange={setQ} placeholder="Filter domain or company" />
      <Segmented value={filter} onChange={setFilter} options={[{ id: 'all', label: 'All', count: feed.rows.length }, { id: 'trackers', label: 'Trackers', count: feed.rows.filter((r) => r.company).length }, { id: 'blocked', label: 'Refused', count: blocked }]} />
    </>
  );

  return (
    <View style={{ flex: 1 }}>
      <SoftListScreen
        title="Log"
        subtitle={<DeviceLine status={status[0]} tone={status[1]} />}
        header={header}
        data={rows}
        keyExtractor={rowKey}
        renderItem={({ item, index }) => (
          <Animated.View entering={isNew(item) ? enter(0) : undefined}>
            <LogRow c={item} first={index === 0} last={index === rows.length - 1} onCopied={setCopied} />
          </Animated.View>
        )}
        empty={<Card><Text style={[TYPE.body, { color: c.muted }]}>{!feed.checkedAt ? 'Loading…' : feed.rows.length ? 'Nothing matches the filter.' : `No lookups in the last ${RECENT_MIN} minutes. New ones appear at the top.`}</Text></Card>}
        footer={
          <>
            <Text style={[TYPE.footnote, { color: c.muted }]}>Newest first, last 200 kept. Tap a row to say which app it is from, long-press to copy the domain.</Text>
            <InfoNote src={src} />
          </>
        }
      />
      <Copied domain={copied} />
    </View>
  );
}

function LogRow({ c, first, last, onCopied }: { c: Contact; first: boolean; last: boolean; onCopied: (d: string) => void }) {
  const t = useTheme();
  const k = t.colors;
  const { thisPhone, pick } = useAppLinks();
  const blocked = c.status === 'blocked';
  return (
    <Pressable
      onPress={thisPhone ? () => pick(c.domain) : undefined}
      onLongPress={() => void copyText(c.domain).then(() => onCopied(c.domain))}
      delayLongPress={350}
      accessibilityLabel={`${clock(c.timestamp)}, ${c.domain}${c.company ? `, ${c.company}` : ''}${blocked ? ', refused' : ''}`}
      accessibilityHint={`${thisPhone ? 'Tap to say which app this is from. ' : ''}Long-press to copy the domain`}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: pressed ? k.separator : k.surface, borderColor: k.separator },
        first && { borderTopLeftRadius: t.radius, borderTopRightRadius: t.radius },
        last && { borderBottomLeftRadius: t.radius, borderBottomRightRadius: t.radius },
        !first && { borderTopWidth: StyleSheet.hairlineWidth },
      ]}
    >
      <Text style={[styles.time, { color: k.muted, fontVariant: ['tabular-nums'] }]}>{clock(c.timestamp)}</Text>
      <View style={[styles.flag, { backgroundColor: c.company && !blocked ? k.danger : 'transparent' }]} />
      <View style={styles.main}>
        <Text style={[TYPE.mono, { color: k.text, fontFamily: t.fonts.mono }]} numberOfLines={1} ellipsizeMode="middle">{c.domain}</Text>
        {c.company || blocked ? (
          <Text style={[styles.sub, { color: k.muted }]} numberOfLines={1}>
            {[c.company, c.category ? categoryLabel(c.category) : null, blocked ? 'refused' : null].filter(Boolean).join(' · ')}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: SPACE.s },
  pause: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, minHeight: 30, justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 6, minHeight: 40 },
  first: { borderTopLeftRadius: 12, borderTopRightRadius: 12 },
  last: { borderBottomLeftRadius: 12, borderBottomRightRadius: 12 },
  time: { fontSize: 11, width: 64 },
  flag: { width: 3, alignSelf: 'stretch', borderRadius: 2 },
  main: { flex: 1, minWidth: 0 },
  sub: { fontSize: 11, lineHeight: 14 },
});
