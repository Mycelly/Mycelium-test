// Pro Domains: every domain of the last 24 hours. Search, filter with counts, sort, inline Block / Undo / Allow,
// long-press to copy, export through the share sheet.
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../../theme/Text';

import { DEMO_LABEL } from '../../mocks';
import { useTheme } from '../../theme';
import { SPACE, TYPE } from '../../theme/soft';
import { useBlocking } from '../blocking';
import { Refresh } from '../common';
import { domainTable, filterCounts, filterRows, hourLabel, inSlot, type RowFilter, type RowSort, sortRows } from '../model';
import { Card } from '../soft/Card';
import { DeviceLine, HomeNotReady, useHomeStatus } from '../soft/Home';
import { SearchField, Segmented, SortMenu, useToast } from '../soft/kit';
import { SoftButton } from '../soft/parts';
import { SoftListScreen, SoftScreen } from '../soft/Screen';
import { askExport, useExport } from '../Tools';
import { Copied, DomainLine } from './parts';

export function ProDomains() {
  const t = useTheme();
  const c = t.colors;
  const { state, status, showStart } = useHomeStatus();
  const b = useBlocking();
  const exportData = useExport();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<RowFilter>('all');
  const [sort, setSort] = useState<RowSort>('hits');
  const [copied, setCopied] = useToast();
  // Links from Overview insights: ?filter=, ?q=, ?from=<hour start ms> (one hour). Applied when they change.
  const params = useLocalSearchParams<{ filter?: string; q?: string; from?: string }>();
  const [hour, setHour] = useState<number | null>(null);
  useEffect(() => {
    if (params.filter === 'all' || params.filter === 'trackers' || params.filter === 'needs' || params.filter === 'blocked') setFilter(params.filter);
    setQ(params.q ?? '');
    setHour(params.from ? Number(params.from) : null);
  }, [params.filter, params.q, params.from]);
  const all = useMemo(() => {
    if (state.kind !== 'ready') return [];
    const contacts = hour === null ? state.contacts : inSlot(state.contacts, hour);
    return domainTable(contacts, b.domains, new Set(b.list));
  }, [state, hour, b.domains, b.list]);
  const counts = useMemo(() => filterCounts(all), [all]);
  const rows = useMemo(() => sortRows(filterRows(all, filter, q), sort), [all, filter, q, sort]);

  if (state.kind !== 'ready') {
    return (
      <SoftScreen title="Domains" subtitle={<DeviceLine status={status[0]} tone={status[1]} />} refreshControl={<Refresh />}>
        {showStart ? <SoftButton label="Start monitoring" icon="play.fill" primary onPress={() => router.push('/setup')} /> : null}
        <HomeNotReady state={state} />
      </SoftScreen>
    );
  }

  const header = (
    <>
      {state.demo ? <Text style={[TYPE.footnote, { color: c.demoText }]}>{DEMO_LABEL}</Text> : null}
      <View style={styles.bar}>
        <View style={{ flex: 1 }}><SearchField value={q} onChange={setQ} placeholder="Search domain or company" /></View>
        <Pressable accessibilityRole="button" accessibilityLabel="Export domains" onPress={() => askExport(exportData)} hitSlop={6} style={({ pressed }) => [styles.export, { borderColor: c.separator, opacity: pressed ? 0.6 : 1 }]}>
          <Text style={[TYPE.footnote, { color: c.accent, fontWeight: '600' }]}>Export</Text>
        </Pressable>
      </View>
      <Segmented
        dense
        value={filter}
        onChange={setFilter}
        options={[
          { id: 'all', label: 'All', count: counts.all },
          { id: 'trackers', label: 'Trackers', count: counts.trackers },
          ...(b.available ? [{ id: 'needs' as const, label: 'Not blocked', count: counts.needs }] : []),
          { id: 'blocked', label: 'Blocked', count: counts.blocked },
        ]}
      />
      <SortMenu value={sort} onChange={setSort} options={[{ id: 'hits', label: 'Most lookups' }, { id: 'last', label: 'Last seen' }, { id: 'first', label: 'First seen' }, { id: 'name', label: 'Name' }]} />
      {hour !== null ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Show all hours" onPress={() => { setHour(null); router.setParams({ from: undefined }); }} style={({ pressed }) => [styles.export, styles.hourChip, { borderColor: c.separator, opacity: pressed ? 0.6 : 1 }]}>
          <Text style={[TYPE.footnote, { color: c.text }]}>{`Only ${hourLabel(new Date(hour).getHours())}–${hourLabel((new Date(hour).getHours() + 1) % 24)} · show all hours ×`}</Text>
        </Pressable>
      ) : null}
      {b.error ? <Text style={[TYPE.footnote, { color: c.danger }]}>{b.error}</Text> : null}
      {b.notice ? <Text style={[TYPE.footnote, { color: c.muted }]} accessibilityLiveRegion="polite">{b.notice}</Text> : null}
    </>
  );

  return (
    <View style={{ flex: 1 }}>
      <SoftListScreen
        title="Domains"
        subtitle={<DeviceLine status={status[0]} tone={status[1]} />}
        header={header}
        data={rows}
        keyExtractor={(r) => r.domain}
        refreshControl={<Refresh />}
        renderItem={({ item, index }) => (
          <View style={[styles.cell, { backgroundColor: c.surface, borderColor: c.separator }, index === 0 && { borderTopLeftRadius: t.radius, borderTopRightRadius: t.radius }, index === rows.length - 1 && { borderBottomLeftRadius: t.radius, borderBottomRightRadius: t.radius }, index > 0 && { borderTopWidth: StyleSheet.hairlineWidth }]}>
            <DomainLine r={item} onCopied={setCopied} />
          </View>
        )}
        empty={<Card><Text style={[TYPE.body, { color: c.muted }]}>{all.length ? 'Nothing matches. Clear the search or pick All.' : 'No lookups in the last 24 hours.'}</Text></Card>}
        footer={<Text style={[TYPE.footnote, { color: c.muted }]}>{`${rows.length} of ${all.length} domains · last 24 hours · first–last seen in local time. Long-press to copy.`}</Text>}
      />
      <Copied domain={copied} />
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: SPACE.s },
  export: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, minHeight: 40, justifyContent: 'center' },
  hourChip: { alignSelf: 'flex-start', minHeight: 32 },
  cell: { overflow: 'hidden' },
  first: { borderTopLeftRadius: 12, borderTopRightRadius: 12 },
  last: { borderBottomLeftRadius: 12, borderBottomRightRadius: 12 },
});
