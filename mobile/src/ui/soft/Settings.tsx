import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '../../theme/Text';

import { type Device, listDevices, onDevicesChanged, THIS_PHONE } from '../../capture/devices';
import { useTheme } from '../../theme';
import { confirmDeleteLinks } from '../appLinks';
import { ViewCards } from '../ViewChooser';
import { saveBrainUrl } from '../brain';
import { useViewDevice } from '../device';
import { LaptopSetup } from '../DeviceSwitch';
import { useNextDnsForm } from '../nextdnsForm';
import { usePrefs } from '../prefs';
import { AppearanceSettings } from './Appearance';
import { useBrainUrl } from './BrainCard';
import { InfoNote } from './InfoNote';
import { Card } from './Card';
import { ListCard, ListRow, SectionHeader, SoftButton, SoftSwitch } from './parts';
import { SoftScreen } from './Screen';

function BrainSettings({ input }: { input: object[] }) {
  const c = useTheme().colors;
  const saved = useBrainUrl();
  const [text, setText] = useState('');
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => { if (saved) setText(saved); }, [saved]);
  const save = async () => {
    try {
      const url = await saveBrainUrl(text);
      setNote(url ? `Saved: ${url}` : text.trim() ? 'That is not an address. Example: 192.168.1.20:8787' : 'Removed.');
      if (url) setText(url);
    } catch (e) {
      setNote(e instanceof Error ? e.message : 'Could not save.');
    }
  };
  return (
    <Card index={3} style={styles.form}>
      <Text style={[styles.cardTitle, { color: c.text }]}>Jetson brain</Text>
      <Text style={[styles.small, { color: c.muted }]}>Address of the brain on your Jetson. When you tap Analyze or Ask on Home, the shown lookups, your block list and any imported App Privacy Report (apps, domains, permission uses) go to this address over plain HTTP, not encrypted. The brain keeps the last analyzed domain names to spot new ones. Use only a Jetson you control.</Text>
      <View style={styles.field}>
        <Text style={[styles.label, { color: c.text }]}>Address</Text>
        <TextInput value={text} onChangeText={setText} placeholder="192.168.55.1:8787" placeholderTextColor={c.faint} autoCapitalize="none" autoCorrect={false} keyboardType="url" style={input} onSubmitEditing={() => void save()} />
      </View>
      <SoftButton label="Save" small onPress={() => void save()} />
      {note ? <Text style={[styles.small, { color: c.muted }]}>{note}</Text> : null}
    </Card>
  );
}

function useDevices(): Device[] {
  const [list, setList] = useState<Device[]>([]);
  useEffect(() => {
    let live = true;
    const load = () => void listDevices().then((d) => live && setList(d), () => live && setList([]));
    load();
    const off = onDevicesChanged(load);
    return () => { live = false; off(); };
  }, []);
  return list;
}

export function SoftSettings() {
  const t = useTheme();
  const c = t.colors;
  const prefs = usePrefs();
  const devices = useDevices();
  const viewDevice = useViewDevice();
  const form = useNextDnsForm();
  const shownId = prefs.config?.profileId.trim();
  const check = <SymbolView name="checkmark" size={16} tintColor={c.accent} weight="semibold" fallback={<Text style={{ color: c.accent, fontSize: 16 }}>✓</Text>} />;

  const input = [styles.input, { color: c.text, backgroundColor: c.track }];

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <SoftScreen title="Settings">
        <SectionHeader title="Devices" />
        <ListCard index={0}>
          {devices.length === 0 ? (
            <ListRow key="none" title={THIS_PHONE} subtitle="Not monitored yet" icon="iphone" glyph="▯" />
          ) : (
            devices.map((d) => (
              <ListRow
                key={d.id}
                title={d.self ? THIS_PHONE : d.name}
                subtitle={!prefs.demo && d.id === shownId ? 'Shown in the app' : d.self ? 'Not shown now' : 'Other device'}
                icon={d.self ? 'iphone' : 'laptopcomputer'}
                glyph="▯"
                right={!prefs.demo && d.id === shownId ? check : null}
                selected={!prefs.demo && d.id === shownId}
                onPress={() => void viewDevice(d.id)}
              />
            ))
          )}
          <ListRow
            key="manage"
            title={prefs.config && !prefs.demo ? 'Monitoring and devices' : 'Start monitoring'}
            subtitle={prefs.config && !prefs.demo ? 'Recovery key, add or remove a device' : 'Set up This phone in a few steps'}
            icon={prefs.config && !prefs.demo ? 'antenna.radiowaves.left.and.right' : 'play.fill'}
            glyph="≡"
            tone={prefs.config && !prefs.demo ? 'neutral' : 'accent'}
            chevron
            onPress={() => router.push('/setup')}
          />
        </ListCard>
        {prefs.config && !prefs.demo ? <LaptopSetup /> : null}

        <SectionHeader title="View" />
        <ViewCards compact value={prefs.view} onChange={prefs.setView} />

        <SectionHeader title="Appearance" />
        <AppearanceSettings />

        <SectionHeader title="Apps" />
        <ListCard index={2}>
          <ListRow
            key="icons"
            icon="square.grid.2x2.fill"
            glyph="▢"
            title="Load app icons from Apple"
            subtitle="Sends the app IDs to Apple to get names and icons"
            right={<SoftSwitch value={prefs.appIcons} onValueChange={prefs.setAppIcons} label="Load app icons from Apple" />}
          />
          <ListRow key="delete" icon="trash" glyph="×" tone="danger" title="Delete app links" subtitle="Which app uses which domain, saved on this phone" onPress={confirmDeleteLinks} />
        </ListCard>

        <SectionHeader title="Demo mode" />
        <ListCard index={2}>
          <ListRow
            key="demo"
            icon="theatermasks.fill"
            glyph="◐"
            title="Show demo data"
            subtitle="Made-up example data, labelled on every screen"
            right={<SoftSwitch value={prefs.demo} onValueChange={prefs.setDemo} label="Demo mode" />}
          />
        </ListCard>

        <SectionHeader title="Advanced" />
        <Card index={3} style={styles.form}>
          <Text style={[styles.cardTitle, { color: c.text }]}>NextDNS</Text>
          <Text style={[styles.small, { color: c.muted }]}>
            {form.saved === 'mycelium'
              ? 'Monitoring uses the Mycelium server now. Saving NextDNS details here replaces it.'
              : 'Use your own NextDNS profile instead of the Mycelium server. Find both values at my.nextdns.io (Setup and Account).'}
          </Text>
          <View style={styles.field}>
            <Text style={[styles.label, { color: c.text }]}>NextDNS profile ID</Text>
            <TextInput value={form.profileId} onChangeText={form.setProfileId} placeholder="abc123" placeholderTextColor={c.faint} autoCapitalize="none" autoCorrect={false} style={input} />
          </View>
          <View style={styles.field}>
            <Text style={[styles.label, { color: c.text }]}>NextDNS API key</Text>
            <TextInput
              value={form.apiKey}
              onChangeText={form.setApiKey}
              placeholder={form.canReuseKey ? 'Saved. Type to replace' : 'Paste your key'}
              placeholderTextColor={c.faint}
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
              textContentType="password"
              style={input}
            />
          </View>
          <View style={styles.row}>
            <SoftButton label={form.busy ? 'Saving…' : 'Save'} onPress={() => void form.save()} />
            {form.saved ? (
              <Pressable accessibilityRole="button" onPress={form.remove} hitSlop={8} style={styles.remove}>
                <Text style={[styles.removeText, { color: c.danger }]}>Stop monitoring on this phone</Text>
              </Pressable>
            ) : null}
          </View>
          {!form.canSave && form.profileId.trim() ? <Text style={[styles.small, { color: c.muted }]}>Paste the API key to save.</Text> : null}
        </Card>

        <BrainSettings input={input} />

        <Text style={[styles.small, { color: c.muted }]}>Keys and secrets are stored only on this phone, in the secure store.</Text>
        <InfoNote src={form.saved} />
      </SoftScreen>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  form: { gap: 16, padding: 24 },
  cardTitle: { fontSize: 17, fontWeight: '600' },
  small: { fontSize: 13, lineHeight: 18 },
  field: { gap: 8 },
  label: { fontSize: 13, fontWeight: '600' },
  input: { fontSize: 17, minHeight: 44, borderRadius: 8, borderCurve: 'continuous', paddingHorizontal: 16 },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 16 },
  remove: { minHeight: 44, justifyContent: 'center' },
  removeText: { fontSize: 17 },
});
