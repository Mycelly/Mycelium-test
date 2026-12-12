// Simple Activity: what This phone looks up right now, in plain words. Domains only behind "Show details".
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../../theme/Text';
import Animated from 'react-native-reanimated';

import { DEMO_LABEL } from '../../mocks';
import { useTheme } from '../../theme';
import { SPACE, TYPE } from '../../theme/soft';
import type { Contact } from '../../types';
import { useAppLinks } from '../appLinks';
import { timeAgo } from '../data';
import { InfoNote } from '../soft/InfoNote';
import { clock, feedLine, rowKey, useNewRows } from '../soft/Live';
import { useSource } from '../live';
import { useLiveFeed } from '../liveFeed';
import { Card } from '../soft/Card';
import { DeviceLine, plural } from '../soft/Home';
import { CountUp } from '../soft/kit';
import { enter, listLayout } from '../soft/motion';
import { ListCard, ListRow, SoftButton } from '../soft/parts';
import { SoftScreen } from '../soft/Screen';

const SHOWN = 20;

export function SimpleActivity() {
  const t = useTheme();
  const c = t.colors;
  const src = useSource();
  const { feed, stop, resume, canRun } = useLiveFeed();
  const [details, setDetails] = useState(false);
  const isNew = useNewRows(feed.rows);

  useFocusEffect(
    useCallback(() => {
      if (!canRun) return;
      resume();
      return stop;
    }, [canRun, resume, stop]),
  );

  const tools = (
    <ListCard index={3}>
      <ListRow key="check" title="Check one app" subtitle="Start, use one app, stop" icon="stopwatch" glyph="◷" chevron big onPress={() => router.push('/app-check')} />
      <ListRow key="apps" title="App Privacy Report" subtitle="Import the iPhone's report" icon="app.badge" glyph="▢" chevron big onPress={() => router.push('/apps')} />
    </ListCard>
  );

  if (!canRun) {
    return (
      <SoftScreen title="Activity" subtitle={<DeviceLine status="Not set up" tone="neutral" />}>
        <Card index={0} style={styles.card}>
          <Text style={[TYPE.headline, { color: c.text }]}>See lookups as they happen</Text>
          <Text style={[TYPE.body, { color: c.muted }]}>Start monitoring once. Then this page shows the tracking companies This phone contacts.</Text>
          <SoftButton label="Start monitoring" icon="play.fill" primary onPress={() => router.push('/setup')} />
        </Card>
        {tools}
      </SoftScreen>
    );
  }

  const trackers = feed.rows.filter((r) => r.company);
  const rows = (details ? feed.rows : trackers).slice(0, SHOWN);
  const status: [string, 'good' | 'danger' | 'neutral'] = feed.error ? ['Not reachable', 'danger'] : feed.running ? ['Watching', 'good'] : ['Paused', 'neutral'];

  return (
    <SoftScreen title="Activity" subtitle={<DeviceLine status={status[0]} tone={status[1]} />}>
      {feed.demo ? <Text style={[TYPE.footnote, { color: c.demoText }]}>{DEMO_LABEL}</Text> : null}
      {feed.error ? <Text style={[TYPE.footnote, { color: c.danger }]}>{feedLine(feed)}</Text> : null}

      <Card index={0} hero style={styles.card}>
        <Text style={[TYPE.callout, { color: c.muted }]}>{feed.startedAt ? `Tracker lookups since ${clock(feed.startedAt).slice(0, 5)}` : 'Tracker lookups'}</Text>
        <CountUp value={feed.trackers} style={[TYPE.display, { color: c.text }]} />
        <Text style={[TYPE.body, { color: c.muted }]}>{`of ${plural(feed.total, 'lookup', 'lookups')}. New ones appear at the top.`}</Text>
      </Card>

      {rows.length === 0 ? (
        <Card index={1}>
          <Text style={[TYPE.body, { color: c.muted }]}>
            {!feed.checkedAt ? 'Loading…' : details || feed.total === 0 ? 'Nothing yet. Use another app for a moment, then come back.' : 'No tracking companies in this time.'}
          </Text>
        </Card>
      ) : (
        <Card index={1} padded={false}>
          {rows.map((r, i) => (
            <Animated.View key={rowKey(r)} entering={isNew(r) ? enter(0) : undefined} layout={listLayout}>
              {i > 0 ? <View style={[styles.sep, { backgroundColor: c.separator }]} /> : null}
              <Row c={r} details={details} />
            </Animated.View>
          ))}
        </Card>
      )}
      <SoftButton label={details ? 'Hide details' : 'Show details'} icon={details ? 'eye.slash' : 'eye'} onPress={() => setDetails((v) => !v)} />

      {tools}
      <InfoNote src={src} />
    </SoftScreen>
  );
}

function Row({ c, details }: { c: Contact; details: boolean }) {
  const t = useTheme();
  const { thisPhone, pick } = useAppLinks();
  const canPick = details && thisPhone;
  const tracker = !!c.company;
  const blocked = c.status === 'blocked';
  const what = tracker ? c.company! : 'Not a tracker';
  return (
    <Pressable
      disabled={!canPick}
      onPress={() => pick(c.domain)}
      accessibilityRole={canPick ? 'button' : undefined}
      accessibilityHint={canPick ? 'Say which app this is from' : undefined}
      accessibilityLabel={`${what}${details ? `, ${c.domain}` : ''}${blocked ? ', refused' : ''}, ${timeAgo(c.timestamp)}`}
      style={({ pressed }) => [styles.row, { opacity: pressed ? 0.6 : 1 }]}
    >
      <View style={[styles.dot, { backgroundColor: tracker && !blocked ? t.colors.danger : t.colors.faint }]} />
      <View style={styles.rowText}>
        <Text style={[TYPE.headline, { color: t.colors.text }]} numberOfLines={1}>{what}</Text>
        {details ? <Text style={[TYPE.mono, { color: t.colors.muted, fontFamily: t.fonts.mono }]} numberOfLines={1}>{c.domain}</Text> : null}
      </View>
      <Text style={[TYPE.footnote, { color: t.colors.muted }]}>{blocked ? 'Refused' : timeAgo(c.timestamp)}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { gap: SPACE.s, padding: SPACE.l },
  sep: { height: StyleSheet.hairlineWidth, marginLeft: 40 },
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACE.m, paddingHorizontal: SPACE.m, minHeight: 60, paddingVertical: 10 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  rowText: { flex: 1, minWidth: 0, gap: 2 },
});
