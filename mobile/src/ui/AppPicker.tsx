// "This is from...": pick the app a domain belongs to. The choice stays on this phone and wins over guesses.
import { useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, View } from 'react-native';

import { getAppInfo } from '../capture/appInfo';
import type { AppLink } from '../capture/appLinks';
import { useTheme } from '../theme';
import { SPACE, TYPE } from '../theme/soft';
import { Text } from '../theme/Text';
import { AppIcon } from './AppIcon';
import { appName, KNOWN_APPS, typedApp } from './apps';
import { SearchField } from './soft/kit';
import { ListRow } from './soft/parts';
import { idLine, useApp } from './useApp';

const label = (id: string) => appName(id) ?? getAppInfo(id)?.name ?? id;

interface Props {
  domain: string;
  /** Apps already linked to some domain on this phone. */
  apps: string[];
  /** Links of this domain. */
  current: AppLink[];
  onChoose: (app: string | null) => void;
  onClose: () => void;
}

export function AppPicker({ domain, ...rest }: Omit<Props, 'domain'> & { domain: string | null }) {
  return (
    <Modal visible={domain !== null} animationType="slide" presentationStyle="pageSheet" onRequestClose={rest.onClose}>
      {domain !== null ? <Sheet domain={domain} {...rest} /> : null}
    </Modal>
  );
}

function Sheet({ domain, apps, current, onChoose, onClose }: Props) {
  const c = useTheme().colors;
  const [q, setQ] = useState('');
  const mine = current.find((l) => l.from === 'user');

  // Apps of this phone first (this domain's own ones on top), then well-known apps.
  const byLabel = (a: string, b: string) => label(a).localeCompare(label(b));
  const here = new Set([...current.map((l) => l.app), ...[...apps].sort(byLabel)]);
  const all = [...here, ...KNOWN_APPS.filter((a) => !here.has(a)).sort(byLabel)];
  const query = q.trim().toLowerCase();
  const shown = query ? all.filter((a) => label(a).toLowerCase().includes(query) || a.toLowerCase().includes(query)) : all;
  const exact = all.some((a) => label(a).toLowerCase() === query);

  return (
    <View style={[styles.sheet, { backgroundColor: c.bg }]}>
      <View style={styles.head}>
        <Text style={[TYPE.headline, { color: c.text }]} accessibilityRole="header">This is from…</Text>
        <Pressable accessibilityRole="button" onPress={onClose} hitSlop={10}>
          <Text style={[TYPE.headline, { color: c.accent }]}>Cancel</Text>
        </Pressable>
      </View>
      <Text style={[TYPE.body, { color: c.text }]} selectable>{domain}</Text>
      <Text style={[TYPE.footnote, { color: c.muted }]}>Pick the app only if you know it. Your choice stays on this phone.</Text>
      <SearchField value={q} onChange={setQ} placeholder="Search or type an app name" />
      <FlatList
        data={shown}
        keyExtractor={(a) => a}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        style={styles.list}
        contentContainerStyle={styles.listEnd}
        ItemSeparatorComponent={() => <View style={[styles.sep, { backgroundColor: c.separator }]} />}
        ListHeaderComponent={
          <>
            {mine ? <ListRow title="Remove my choice" subtitle="Go back to the report or a guess" icon="arrow.uturn.backward" glyph="↩" onPress={() => onChoose(null)} /> : null}
            {query && !exact ? <ListRow title={`Use “${q.trim()}”`} subtitle="Not on the list: add it by name" icon="plus" glyph="+" tone="accent" onPress={() => onChoose(typedApp(q))} /> : null}
          </>
        }
        renderItem={({ item }) => <AppRow id={item} selected={mine?.app === item} onPress={() => onChoose(item)} />}
      />
    </View>
  );
}

function AppRow({ id, selected, onPress }: { id: string; selected: boolean; onPress: () => void }) {
  const c = useTheme().colors;
  const { name, named } = useApp(id);
  return (
    <ListRow
      title={name}
      subtitle={idLine(id, named)}
      leading={<AppIcon id={id} />}
      selected={selected}
      right={selected ? <Text style={[TYPE.headline, { color: c.accent }]}>✓</Text> : null}
      onPress={onPress}
    />
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1, paddingHorizontal: SPACE.m, paddingTop: SPACE.m, gap: SPACE.s },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 },
  list: { flex: 1, marginHorizontal: -SPACE.m },
  listEnd: { paddingBottom: 48 },
  sep: { height: StyleSheet.hairlineWidth, marginLeft: 64 },
});
