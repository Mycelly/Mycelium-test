// Apps tab: which apps contact trackers. Apps come from App Privacy Reports, the user's own choices and timing
// guesses (always marked "probably"). Lookups without a known app are in their own group.
import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, View } from 'react-native';

import type { AppEntry } from '../../capture/appLinks';
import { DEMO_LABEL } from '../../mocks';
import { useTheme } from '../../theme';
import { SPACE, TYPE } from '../../theme/soft';
import { Text } from '../../theme/Text';
import { AppIcon } from '../AppIcon';
import { useAppLinks } from '../appLinks';
import { Refresh } from '../common';
import { timeAgo } from '../data';
import { usePrefs } from '../prefs';
import { useReport } from '../privacyReport';
import { useApp } from '../useApp';
import { ReportSteps, savedLine } from './Apps';
import { Card } from './Card';
import { DeviceLine, plural, useHomeStatus } from './Home';
import { ListCard, ListRow, SectionHeader, SoftButton } from './parts';
import { SoftScreen } from './Screen';

/** Plain reason for the Unknown group. */
export const UNKNOWN_WHY = Platform.OS === 'android' ? "The phone doesn't say which app made this lookup." : "iPhone doesn't say which app made this lookup.";

const companies = (n: number) => plural(n, 'tracker company', 'tracker companies');

/** "3 tracker companies · probably 1 more". A guess is never counted as a fact. */
export function trackerLine(a: AppEntry): string {
  if (!a.confirmed.length && !a.probable.length) return 'No known trackers';
  if (!a.confirmed.length) return `Probably ${companies(a.probable.length)}`;
  return `${companies(a.confirmed.length)}${a.probable.length ? ` · probably ${a.probable.length} more` : ''}`;
}

export function AppsTab() {
  const t = useTheme();
  const c = t.colors;
  const { status } = useHomeStatus();
  const { appIcons } = usePrefs();
  const { ready, demo, view, thisPhone } = useAppLinks();
  const report = useReport();
  const [quietOpen, setQuietOpen] = useState(false);
  const withTrackers = view.apps.filter((a) => a.domains.length > 0);
  const quiet = view.apps.filter((a) => a.domains.length === 0);
  const fresh = !demo && report.state.kind === 'ready' ? savedLine(report.state.report) : null;
  const small = [TYPE.footnote, { color: c.muted }];

  return (
    <SoftScreen title="Apps" subtitle={<DeviceLine status={status[0]} tone={status[1]} />} refreshControl={<Refresh />}>
      {demo ? <Text style={[TYPE.footnote, { color: c.demoText }]}>{DEMO_LABEL}</Text> : null}
      {!ready ? (
        <Card index={0} style={styles.center}><ActivityIndicator color={c.muted} /></Card>
      ) : view.apps.length === 0 ? (
        <>
          <Card index={0} style={styles.card}>
            <Text style={[TYPE.headline, { color: c.text }]}>See which apps contact trackers</Text>
            <Text style={[TYPE.body, { color: c.muted }]}>Import an App Privacy Report to get started. It tells this app which domains each of your apps uses.</Text>
            <ImportButton primary />
          </Card>
          <ReportSteps />
        </>
      ) : (
        <>
          {withTrackers.length ? (
            <ListCard index={0}>{withTrackers.map((a) => <AppRow key={a.app} a={a} />)}</ListCard>
          ) : (
            <Card index={0}><Text style={[TYPE.body, { color: c.muted }]}>None of your linked apps contacted a known tracker.</Text></Card>
          )}
          {fresh ? <Text style={small} accessibilityLiveRegion="polite">{fresh}</Text> : null}
        </>
      )}

      {view.unknownLookups > 0 ? (
        <>
          <SectionHeader title="Unknown" />
          <ListCard index={1}>
            <ListRow
              key="unknown"
              title={plural(view.unknownLookups, 'tracker lookup', 'tracker lookups')}
              subtitle={`${UNKNOWN_WHY} ${plural(view.unknown.length, 'domain', 'domains')}, last 24 hours.`}
              icon="questionmark"
              glyph="?"
              chevron
              onPress={() => router.push('/app-detail')}
            />
          </ListCard>
        </>
      ) : null}
      {!thisPhone ? <Text style={small}>You are looking at another device's lookups. They are not matched to this phone's apps.</Text> : null}

      {quiet.length ? (
        <>
          <SectionHeader title={`${plural(quiet.length, 'app', 'apps')} without known trackers`} action={{ label: quietOpen ? 'Hide' : 'Show', onPress: () => setQuietOpen((v) => !v) }} />
          {quietOpen ? <ListCard>{quiet.map((a) => <AppRow key={a.app} a={a} />)}</ListCard> : null}
        </>
      ) : null}

      {ready && view.apps.length > 0 && !demo ? <ImportButton /> : null}
      <Text style={small}>
        {`App links are saved only on this phone. "Probably" is a guess from lookups that keep happening together.${appIcons && !demo ? ' Names and icons come from Apple, which receives the app IDs; turn this off in Settings.' : ''}`}
      </Text>
    </SoftScreen>
  );
}

function ImportButton({ primary }: { primary?: boolean }) {
  const c = useTheme().colors;
  const { state, pick } = useReport();
  return (
    <View style={styles.import}>
      <SoftButton label={state.kind === 'reading' ? 'Reading the report…' : 'Import App Privacy Report'} icon="doc.badge.plus" primary={primary} onPress={() => { if (state.kind !== 'reading') void pick(); }} />
      {state.kind === 'error' ? <Text style={[TYPE.footnote, { color: c.danger }]}>{state.message}</Text> : null}
    </View>
  );
}

function AppRow({ a }: { a: AppEntry }) {
  const { name } = useApp(a.app);
  return (
    <ListRow
      title={name}
      subtitle={`${trackerLine(a)}${a.lastSeen ? `\nLast seen ${timeAgo(a.lastSeen)}` : ''}`}
      leading={<AppIcon id={a.app} />}
      chevron
      onPress={() => router.push({ pathname: '/app-detail', params: { id: a.app } })}
    />
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', paddingVertical: SPACE.xl },
  card: { gap: SPACE.m, padding: SPACE.l },
  import: { gap: SPACE.s },
});
