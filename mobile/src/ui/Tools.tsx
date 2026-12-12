// Tools tab (Detailed and Pro): Block known trackers, App check, App Privacy Report, block list, export, monitoring.
import { router } from 'expo-router';
import { ActionSheetIOS, Alert, Platform, Share, StyleSheet, View } from 'react-native';
import { Text } from '../theme/Text';

import { useTheme } from '../theme';
import { SPACE, TYPE } from '../theme/soft';
import { SHIELD_NOTE, useBlocking } from './blocking';
import { useData, useSource } from './live';
import { domainTable, toCsv, toText } from './model';
import { usePrefs } from './prefs';
import { Card } from './soft/Card';
import { DeviceLine, plural, useHomeStatus } from './soft/Home';
import { ListCard, ListRow, Pill, SoftSwitch } from './soft/parts';
import { SoftScreen } from './soft/Screen';

export function ToolsScreen() {
  const t = useTheme();
  const c = t.colors;
  const { view } = usePrefs();
  const { status } = useHomeStatus();
  const b = useBlocking();
  const src = useSource();
  const exportData = useExport();
  const pro = view === 'pro';

  return (
    <SoftScreen title="Tools" subtitle={<DeviceLine status={status[0]} tone={status[1]} />}>
      <Card index={0} style={styles.shield}>
        <View style={styles.head}>
          <Text style={[TYPE.headline, { color: c.text, flex: 1 }]}>Block known trackers</Text>
          {b.shield ? (
            <SoftSwitch value={b.shield.on} disabled={b.shieldBusy} onValueChange={(on) => void b.setShield(on)} label="Block known trackers" />
          ) : (
            <Pill label={src === 'demo' ? 'Demo' : 'Not available'} tone="neutral" dot={false} />
          )}
        </View>
        <Text style={[TYPE.footnote, { color: c.muted }]}>
          {b.shield
            ? b.shield.on ? SHIELD_NOTE : 'Off: only domains on your block list are blocked.'
            : src === 'demo' ? 'Demo data: nothing is blocked for real.'
            : src === 'nextdns' ? 'Only with the Mycelium server. With NextDNS, block domains one by one or use its own blocklists.'
            : b.available ? 'Reading the setting…' : 'Start monitoring with the Mycelium server first.'}
        </Text>
        {b.error ? <Text style={[TYPE.footnote, { color: c.danger }]}>{b.error}</Text> : null}
      </Card>

      <ListCard index={1}>
        <ListRow key="check" title="Check one app" subtitle="Start, use one app, stop: companies looked up in that time" icon="stopwatch" glyph="◷" chevron onPress={() => router.push('/app-check')} />
        <ListRow key="apps" title="App Privacy Report" subtitle="Import the iPhone's report: apps, trackers, permissions" icon="app.badge" glyph="▢" chevron onPress={() => router.push('/apps')} />
        <ListRow
          key="list"
          title="Block list"
          subtitle={b.available ? `${plural(b.list.length, 'entry', 'entries')}${b.shield?.allow.length ? ` · ${plural(b.shield.allow.length, 'allowed domain', 'allowed domains')}` : ''}` : 'Domains you block, with Undo'}
          icon="hand.raised.fill"
          glyph="✋"
          chevron
          onPress={() => router.push('/blocklist')}
        />
      </ListCard>

      {pro ? (
        <ListCard index={2}>
          <ListRow key="csv" title="Export as CSV" subtitle="Every domain of the last 24 hours, through the share sheet" icon="tablecells" glyph="▤" chevron onPress={() => exportData('csv')} />
          <ListRow key="txt" title="Export as text" subtitle="Readable list, through the share sheet" icon="doc.plaintext" glyph="≡" chevron onPress={() => exportData('text')} />
        </ListCard>
      ) : null}

      <ListCard index={3}>
        <ListRow key="setup" title="Monitoring and devices" subtitle="Profile install, recovery key, other devices" icon="antenna.radiowaves.left.and.right" glyph="≋" chevron onPress={() => router.push('/setup')} />
      </ListCard>
    </SoftScreen>
  );
}

/** Share the domain table (CSV or text) only when tapped. Says so when there is nothing to export. */
export function useExport(): (kind: 'csv' | 'text') => void {
  const { state } = useData();
  const b = useBlocking();
  return (kind) => {
    if (state.kind !== 'ready') {
      Alert.alert('Nothing to export', 'There are no lookups loaded yet.');
      return;
    }
    const rows = domainTable(state.contacts, b.domains, new Set(b.list)).sort((x, y) => y.hits - x.hits);
    const title = `Mycelium${state.demo ? ' (demo data)' : ''} · last 24 hours · ${new Date(state.summary.updatedAt).toLocaleString()}`;
    const message = kind === 'csv' ? toCsv(rows, b.available) : toText(rows, b.available, title);
    void Share.share({ message, title: kind === 'csv' ? 'mycelium-domains.csv' : 'Mycelium domains' }).catch(() => undefined);
  };
}

/** iOS action sheet (Android alert) to pick CSV or text. */
export function askExport(run: (kind: 'csv' | 'text') => void) {
  if (Platform.OS === 'ios') {
    ActionSheetIOS.showActionSheetWithOptions({ title: 'Export domains', options: ['CSV', 'Text', 'Cancel'], cancelButtonIndex: 2 }, (i) => {
      if (i === 0) run('csv');
      if (i === 1) run('text');
    });
  } else {
    Alert.alert('Export domains', undefined, [{ text: 'CSV', onPress: () => run('csv') }, { text: 'Text', onPress: () => run('text') }, { text: 'Cancel', style: 'cancel' }]);
  }
}

const styles = StyleSheet.create({
  shield: { gap: SPACE.s, padding: SPACE.l - 4 },
  head: { flexDirection: 'row', alignItems: 'center', gap: SPACE.s },
});
