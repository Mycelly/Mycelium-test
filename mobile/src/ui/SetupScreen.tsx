import { router } from 'expo-router';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '../theme/Text';

import { captureNotice, checkMyceliumProfile, fetchContacts, HOTSPOT_NOTICE, INSTALL_STEPS, isMyceliumConfig, MYCELIUM_SERVER, myceliumInstallUrl, type ProfileCheck } from '../capture';
import { deleteAppLinks } from '../capture/appLinkStore';
import { addDevice, adoptRecoveryKey, type Device, deviceConfig, ensureThisDevice, inspectRecoveryKey, listDevices, onDevicesChanged, removeDevice, resetThisDevice, shareDeviceProfile, THIS_PHONE } from '../capture/devices';
import { useTheme } from '../theme';
import { softTokens } from '../theme/soft';
import type { CaptureConfig } from '../types';
import { SHIELD_NOTE, useBlocking } from './blocking';
import { usePrefs } from './prefs';
import { Card } from './soft/Card';
import { ListCard, ListRow, Pill, SoftButton, SoftSwitch } from './soft/parts';

type Check = { kind: 'idle' } | { kind: 'busy' } | { kind: 'error'; message: string } | { kind: 'ok'; lookups: number };
type Wait = { since: number; config: CaptureConfig; deviceId: string };

const POLL_MS = 5_000;
const HINT_AFTER_MS = 30_000;
const S = { s: 8, m: 16, l: 24, xl: 32 };
const open = (url: string) => void Linking.openURL(url);
const errText = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);
const short = (id: string) => id.slice(0, 4);
const profileLabel = (id: string) => `Mycelium DNS · ${short(id)}`;
const NOT_CLEARED = 'Done on this phone, but the block list on the server could not be removed (no connection?). Remove that profile so the list is no longer used.';

export function SetupScreen() {
  const t = useTheme();
  const c = t.colors;
  const prefs = usePrefs();
  const ios = Platform.OS === 'ios';
  const [useNextDns, setUseNextDns] = useState(!ios || (!!prefs.config && !isMyceliumConfig(prefs.config)));

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={ios ? 'padding' : undefined}>
      <ScrollView contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" style={{ backgroundColor: c.bg }} contentContainerStyle={styles.content}>
        {!MYCELIUM_SERVER ? (
          <Card padded={false} style={styles.card}>
            <Text style={[styles.body, { color: c.danger }]}>The Mycelium server is not set up in this version of the app. Use NextDNS for now.</Text>
          </Card>
        ) : ios ? (
          <ThisPhone />
        ) : (
          <Card padded={false} style={styles.card}>
            <Text style={[styles.title, { color: c.text }]}>{THIS_PHONE}</Text>
            <Text style={[styles.body, { color: c.muted }]}>
              Android's Private DNS setting only accepts DNS-over-TLS servers, and the Mycelium server speaks DNS-over-HTTPS. Use NextDNS for this phone. You can still add an iPhone, iPad or Mac below.
            </Text>
          </Card>
        )}
        {ios && !!MYCELIUM_SERVER && <Text style={[styles.small, { color: c.muted }]}>{HOTSPOT_NOTICE}</Text>}

        {!!MYCELIUM_SERVER && <OtherDevices />}

        <View style={styles.section}>
          {ios && <TextLink label={useNextDns ? 'Hide NextDNS' : 'Use NextDNS instead'} onPress={() => setUseNextDns((v) => !v)} />}
          {useNextDns && <NextDnsSteps />}
        </View>

        {!!MYCELIUM_SERVER && <Text style={[styles.small, { color: c.muted }]}>{captureNotice('mycelium')}</Text>}
        <Text style={[styles.small, { color: c.faint }]}>You can change or remove this later in Settings.</Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

/**
 * Not in use: the lookups don't reach this server's log. One fix for every cause: install again. It replaces a
 * same-named profile from another Mycelium server (same identifier), which Settings can't tell apart.
 */
const WRONG_PROFILE = 'Lookups from this iPhone are not reaching the Mycelium server. Tap Install profile and follow the steps.';
const wrongProfileHint = (id: string) =>
  `This also replaces a ${profileLabel(id)} from another server. If Settings > General > VPN & Device Management > DNS then lists more than one, choose ${profileLabel(id)}.`;

/**
 * One button: create ID if needed, open the profile, wait for lookups, open Live. Or use the website's recovery key:
 * same ID, profile, Shield and block list, no second profile.
 */
function ThisPhone() {
  const t = useTheme();
  const c = t.colors;
  const prefs = usePrefs();
  const [wait, setWait] = useState<Wait | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [activeSince, setActiveSince] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [me, setMe] = useState<Device | null>(null);
  const [inUse, setInUse] = useState<ProfileCheck | 'checking' | null>(null);
  const [keyOpen, setKeyOpen] = useState(false);
  const [keyText, setKeyText] = useState('');
  const checking = useRef(false);
  const lastCheck = useRef(0);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  const loadMe = useCallback(async () => setMe((await listDevices()).find((d) => d.self) ?? null), []);
  useEffect(() => {
    void loadMe();
    return onDevicesChanged(() => void loadMe());
  }, [loadMe]);

  const cfg = prefs.config;
  const monitoring = !!me && cfg?.profileId === me.id;
  const viewingOther = !!me && !!cfg && isMyceliumConfig(cfg) && cfg.profileId !== me.id;

  /** Which DNS profile iOS really uses (only one counts). */
  const checkInUse = useCallback(async (config: CaptureConfig): Promise<ProfileCheck> => {
    lastCheck.current = Date.now();
    setInUse('checking');
    const r = await checkMyceliumProfile(config);
    setInUse(r);
    return r;
  }, []);

  // Showing this phone: check on open and when back from Settings (at most every 20 s).
  useEffect(() => {
    if (!monitoring || wait || !cfg) return;
    if (Date.now() - lastCheck.current > 20_000) void checkInUse(cfg);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active' && Date.now() - lastCheck.current > 20_000) void checkInUse(cfg);
    });
    return () => sub.remove();
  }, [monitoring, wait, cfg, checkInUse]);

  async function show(config: CaptureConfig) {
    await prefs.saveConfig(config);
    prefs.setDemo(false);
  }

  /** `reinstall`: always open the install page. Otherwise a saved ID whose profile already works goes straight to Live. */
  async function start(reinstall = false) {
    setBusy(true);
    setError(undefined);
    try {
      const had = !!me;
      const { device, config } = await ensureThisDevice();
      if (had && !reinstall && (await checkInUse(config)) === 'active') {
        await show(config);
        router.replace('/live');
        return;
      }
      setWait({ since: Date.now() - 5_000, config, deviceId: device.id });
      setActiveSince(Date.now());
      await Linking.openURL(myceliumInstallUrl(device.id));
    } catch (e) {
      setError(errText(e, 'Could not start. Try again.'));
    } finally {
      setBusy(false);
    }
  }

  async function applyKey() {
    setBusy(true);
    setError(undefined);
    try {
      const got = await adoptRecoveryKey(keyText);
      setKeyText('');
      setKeyOpen(false);
      setWait(null);
      await show(got.config);
      if (!got.cleared) setError(NOT_CLEARED);
      await checkInUse(got.config);
    } catch (e) {
      setError(errText(e, 'Could not use this key. Try again.'));
    } finally {
      setBusy(false);
    }
  }

  /** A wrong key is well-formed too, so check that the server has anything for it before replacing this phone's ID. */
  async function submitKey() {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    let known = false;
    try {
      known = (await inspectRecoveryKey(keyText)).known;
    } catch (e) {
      setError(errText(e, 'Could not check this key. Try again.'));
      return;
    } finally {
      setBusy(false);
    }
    if (known) return confirmReplace();
    Alert.alert(
      'Nothing found for this key',
      'The server has no lookups from the last 24 hours, no block list and no Block known trackers for this key. A wrong or incomplete key looks like this. Copy it again on the website.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Use anyway', onPress: confirmReplace },
      ],
    );
  }

  function confirmReplace() {
    if (!me || me.fromWebsite) return void applyKey();
    Alert.alert(
      "Use the website's key?",
      `This phone's own ID (${short(me.id)}…) is replaced. Its block list is removed from the server. Afterwards remove the profile "${profileLabel(me.id)}" in Settings > General > VPN & Device Management.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Use key', onPress: () => void applyKey() },
      ],
    );
  }

  async function viewThisPhone() {
    if (!me) return;
    const config = await deviceConfig(me.id);
    if (!config) return;
    await show(config);
    router.dismissTo('/');
  }

  useEffect(() => {
    if (!wait) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      if (checking.current) return;
      checking.current = true;
      clearTimeout(timer);
      try {
        const got = await fetchContacts(wait.config, new Date(wait.since).toISOString());
        if (stopped) return;
        if (got.length > 0) {
          await prefsRef.current.saveConfig(wait.config);
          prefsRef.current.setDemo(false);
          setWait(null);
          router.replace('/live');
          return;
        }
        setError(undefined);
      } catch (e) {
        if (!stopped) setError(errText(e, 'Could not check for lookups.'));
      } finally {
        checking.current = false;
      }
      if (!stopped) timer = setTimeout(() => void check(), POLL_MS);
    };
    void check();
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') return;
      setActiveSince(Date.now());
      void check();
    });
    const tick = setInterval(() => setNow(Date.now()), 1_000);
    return () => {
      stopped = true;
      clearTimeout(timer);
      sub.remove();
      clearInterval(tick);
    };
  }, [wait]);

  function reset() {
    const web = !!me?.fromWebsite;
    Alert.alert(
      web ? 'Remove the website key from this phone?' : "Reset this phone's ID?",
      web
        ? 'The recovery key is deleted from this phone. The website keeps its lookups, Block known trackers and block list, and its profile keeps working. Copy the key on the website to use it here again. App links (which app uses which domain) on this phone are deleted too.'
        : "The secret is deleted from this phone and Block known trackers and the block list are removed from the server. Lookups saved under the old ID can no longer be read; the server deletes them after 24 hours. Remove the old profile in Settings > General > VPN & Device Management, then tap Start monitoring again. App links (which app uses which domain) on this phone are deleted too.",
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: web ? 'Remove' : 'Reset',
          style: 'destructive',
          onPress: () =>
            void (async () => {
              setWait(null);
              setError(undefined);
              setInUse(null);
              const showingMe = !!me && prefs.config?.profileId === me.id;
              let linksGone = true;
              await deleteAppLinks().catch(() => { linksGone = false; });
              const cleared = await resetThisDevice();
              if (showingMe) await prefs.clearConfig();
              if (!cleared) setError(NOT_CLEARED);
              else if (!linksGone) setError('Done, but the app links could not be deleted. Try Delete app links in Settings.');
            })(),
        },
      ],
    );
  }

  const showHint = !!wait && now - activeSince >= HINT_AFTER_MS;
  const pill = wait ? (
    <Pill label="Waiting" tone="neutral" />
  ) : monitoring ? (
    inUse === 'inactive' ? <Pill label="Not in use" tone="danger" /> : inUse === 'active' ? <Pill label="On" tone="good" /> : <Pill label={inUse === 'checking' ? 'Checking…' : 'On'} tone="neutral" />
  ) : viewingOther ? (
    <Pill label="Not shown" tone="neutral" />
  ) : null;
  const input = [styles.input, { color: c.text, backgroundColor: c.bg, borderColor: c.separator, fontFamily: t.fonts.mono }];

  return (
    <Card padded={false} style={styles.card}>
      <View style={styles.head}>
        <Text style={[styles.title, { color: c.text }]} accessibilityRole="header">{THIS_PHONE}</Text>
        {pill}
      </View>

      {wait ? (
        <>
          <Text style={[styles.body, { color: c.muted }]}>Safari opened the install page. Follow its steps:</Text>
          <View style={styles.steps}>
            {INSTALL_STEPS.map((s, i) => (
              <NumberedStep key={s} n={i + 1} text={s} />
            ))}
          </View>
          <View style={styles.waitRow}>
            <ActivityIndicator color={c.muted} />
            <Text style={[styles.body, { color: c.muted, flex: 1 }]}>Waiting for lookups. Live opens by itself.</Text>
          </View>
          {showHint && (
            <Text style={[styles.body, { color: c.text }]}>
              {`Nothing yet. Open Settings > General > VPN & Device Management. If it shows a downloaded profile, tap it and tap Install. Under DNS, ${profileLabel(wait.deviceId)} must be selected.\n\nIf another DNS profile is installed (like NextDNS or one from the Mycelium website), open Settings > General > VPN & Device Management > DNS and choose ${profileLabel(wait.deviceId)}. Then use any app for a moment.\n\nA downloaded profile that is not installed within 8 minutes is deleted. Then tap Open install page again.`}
            </Text>
          )}
          <SoftButton label="Open install page again" onPress={() => open(myceliumInstallUrl(wait.deviceId))} />
          <TextLink label="Stop waiting" onPress={() => setWait(null)} />
        </>
      ) : monitoring ? (
        <>
          <Text style={[styles.body, { color: inUse === 'inactive' ? c.text : c.muted }]}>
            {inUse === 'inactive'
              ? WRONG_PROFILE
              : `Monitoring is on. ${inUse === 'active' ? 'This iPhone uses' : 'Profile:'} ${profileLabel(me!.id)}.${me!.fromWebsite ? ' Shared with the website: same Block known trackers and block list.' : ''}`}
          </Text>
          {inUse === 'inactive' && <Text style={[styles.small, { color: c.muted }]}>{wrongProfileHint(me!.id)}</Text>}
          {inUse === 'unknown' && <Text style={[styles.body, { color: c.muted }]}>Could not check which DNS profile is in use. No connection?</Text>}
          {inUse === 'inactive' ? (
            <SoftButton label={busy ? 'Opening…' : 'Install profile'} primary onPress={() => !busy && void start(true)} />
          ) : (
            <SoftButton label="Open Live" primary onPress={() => router.replace('/live')} />
          )}
          {inUse !== 'checking' && <TextLink label="Check again" onPress={() => cfg && void checkInUse(cfg)} />}
          <ShieldRow shared={!!me!.fromWebsite} />
        </>
      ) : viewingOther ? (
        <>
          <Text style={[styles.body, { color: c.muted }]}>The app is showing another device. Switch back to this phone's lookups.</Text>
          <SoftButton label="View this phone" primary onPress={() => void viewThisPhone()} />
        </>
      ) : (
        <>
          <Text style={[styles.body, { color: c.muted }]}>Installs a DNS profile so Mycelium can show which trackers this phone contacts. No account needed.</Text>
          <SoftButton label={busy ? 'Starting…' : 'Start monitoring'} primary onPress={() => !busy && void start()} />
        </>
      )}

      {!wait && (
        <>
          <TextLink label={keyOpen ? 'Hide recovery key' : me?.fromWebsite ? 'Use another recovery key' : 'Already use the Mycelium website? Use its recovery key'} onPress={() => setKeyOpen((v) => !v)} />
          {keyOpen && (
            <View style={styles.section}>
              <Text style={[styles.body, { color: c.muted }]}>
                On the website, open Privacy and settings and tap Copy recovery key. Paste it here. This phone then uses the website's ID, DNS profile, Block known trackers and block list. No second profile.
              </Text>
              <TextInput
                value={keyText}
                onChangeText={setKeyText}
                placeholder="Paste recovery key"
                placeholderTextColor={c.faint}
                autoCapitalize="none"
                autoCorrect={false}
                secureTextEntry
                textContentType="none"
                style={input}
                accessibilityLabel="Recovery key from the website"
              />
              <SoftButton label={busy ? 'Checking…' : 'Use this key'} primary onPress={() => void submitKey()} />
              <Text style={[styles.small, { color: c.muted }]}>The key stays on this phone, in the secure store. It is sent only to the Mycelium server, to read your lookups and change your lists.</Text>
            </View>
          )}
        </>
      )}

      {error && <Text style={[styles.body, { color: c.danger }]}>{error}</Text>}

      {me && !wait && (
        <View style={[styles.links, { borderTopColor: c.separator }]}>
          <TextLink label="Install profile again" onPress={() => !busy && void start(true)} />
          <TextLink label={me.fromWebsite ? 'Remove key' : `Reset ID (${short(me.id)}…)`} danger onPress={reset} />
        </View>
      )}
    </Card>
  );
}

/** Block known trackers for the ID shown (shared with the website when it uses the website's key). */
function ShieldRow({ shared }: { shared: boolean }) {
  const c = useTheme().colors;
  const b = useBlocking();
  if (!b.shield) return null;
  return (
    <View style={[styles.shield, { borderTopColor: c.separator }]}>
      <View style={styles.head}>
        <Text style={[styles.label, { color: c.text, flex: 1, fontSize: 15 }]}>Block known trackers</Text>
        <SoftSwitch value={b.shield.on} disabled={b.shieldBusy} onValueChange={(on) => void b.setShield(on)} label="Block known trackers" />
      </View>
      <Text style={[styles.small, { color: c.muted }]}>
        {`${b.shield.on ? SHIELD_NOTE : 'Off: only domains on your block list are blocked.'}${shared ? ' Same setting as on the website.' : ''}`}
      </Text>
      {b.error ? <Text style={[styles.small, { color: c.danger }]}>{b.error}</Text> : null}
    </View>
  );
}

/** Other devices with their own profile and own list. Only the profile link is shared. */
function OtherDevices() {
  const t = useTheme();
  const c = t.colors;
  const prefs = usePrefs();
  const [others, setOthers] = useState<Device[]>([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const load = useCallback(async () => setOthers((await listDevices()).filter((d) => !d.self)), []);
  useEffect(() => {
    void load();
    return onDevicesChanged(() => void load());
  }, [load]);

  async function add() {
    setBusy(true);
    setError(undefined);
    try {
      const d = await addDevice(name);
      setName('');
      await shareDeviceProfile(d);
    } catch (e) {
      setError(errText(e, 'Could not add the device.'));
    } finally {
      setBusy(false);
    }
  }

  async function view(d: Device) {
    const cfg = await deviceConfig(d.id);
    if (!cfg) return;
    await prefs.saveConfig(cfg);
    prefs.setDemo(false);
    router.dismissTo('/');
  }

  function remove(d: Device) {
    Alert.alert(
      `Remove ${d.name}?`,
      `Its secret is deleted from this phone and its block list is removed from the server. Its saved lookups are deleted after 24 hours. Also remove the profile "${profileLabel(d.id)}" on that device, or it keeps sending lookups.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: () =>
            void (async () => {
              setError(undefined);
              if (prefs.config?.profileId === d.id) await prefs.clearConfig();
              if (!(await removeDevice(d.id))) setError(NOT_CLEARED);
            })(),
        },
      ],
    );
  }

  function actions(d: Device) {
    const showing = prefs.config?.profileId === d.id;
    Alert.alert(d.name, profileLabel(d.id), [
      ...(showing ? [] : [{ text: 'View', onPress: () => void view(d) }]),
      { text: 'Share link', onPress: () => void shareDeviceProfile(d).catch(() => undefined) },
      { text: 'Remove', style: 'destructive' as const, onPress: () => remove(d) },
      { text: 'Cancel', style: 'cancel' as const },
    ]);
  }

  const input = [styles.input, { color: c.text, backgroundColor: c.bg, borderColor: c.separator }];

  return (
    <View style={styles.section}>
      <Text style={[styles.title, { color: c.text }]} accessibilityRole="header">Other devices</Text>
      <Text style={[styles.body, { color: c.muted }]}>Add an iPhone, iPad or Mac. Each gets its own profile and its own list.</Text>

      {others.length > 0 && (
        <ListCard>
          {others.map((d) => (
            <ListRow
              key={d.id}
              title={d.name}
              subtitle={`${profileLabel(d.id)}${prefs.config?.profileId === d.id ? ' · showing' : ''}`}
              onPress={() => actions(d)}
              chevron
            />
          ))}
        </ListCard>
      )}

      <Card padded={false} style={styles.card}>
        <Text style={[styles.label, { color: c.text }]}>Add a device</Text>
        <TextInput value={name} onChangeText={setName} placeholder="Name, like MacBook" placeholderTextColor={c.faint} autoCorrect={false} style={input} maxLength={40} accessibilityLabel="Device name" />
        <SoftButton label={busy ? 'Adding…' : 'Add and share link'} onPress={() => !busy && void add()} />
        {error && <Text style={[styles.body, { color: c.danger }]}>{error}</Text>}
      </Card>
      <Text style={[styles.small, { color: c.muted }]}>
        Windows and Linux can't install the DNS profile. Devices on this phone's Personal Hotspot without their own profile are mixed into this phone's list; turn the hotspot off to keep them out.
      </Text>

      {others.length > 0 && (
        <>
          <Text style={[styles.body, { color: c.muted }]}>
            {'iPhone or iPad: open the link in Safari, tap Download profile and follow the steps on that page.\n\nMac (not tested yet): open the link in Safari and click Download profile. Then System Settings > General > Device Management, double-click the profile under Downloaded and click Install. To remove it, select it there and click Remove.'}
          </Text>
          <Text style={[styles.small, { color: c.muted }]}>Only the link is shared. The secret that reads a device's lookups stays on this phone. Tap a device to view its lookups in this app.</Text>
        </>
      )}
    </View>
  );
}

function NextDnsSteps() {
  const t = useTheme();
  const c = t.colors;
  const prefs = usePrefs();
  const ios = Platform.OS === 'ios';
  const savedNext = prefs.config && !isMyceliumConfig(prefs.config) ? prefs.config : null;
  const [profileId, setProfileId] = useState(savedNext?.profileId ?? '');
  const [apiKey, setApiKey] = useState('');
  const [check, setCheck] = useState<Check>({ kind: 'idle' });
  const id = profileId.trim();
  const key = apiKey.trim() || savedNext?.apiKey || '';
  const canTest = id.length > 0 && key.length > 0 && check.kind !== 'busy';
  const input = [styles.input, { color: c.text, backgroundColor: c.bg, borderColor: c.separator, fontFamily: t.fonts.mono }];

  async function saveAndTest() {
    if (!canTest) return;
    const config = { profileId: id, apiKey: key };
    setApiKey('');
    setCheck({ kind: 'busy' });
    try {
      const got = await fetchContacts(config, new Date(Date.now() - 10 * 60_000).toISOString());
      await prefs.saveConfig(config);
      prefs.setDemo(false);
      setCheck({ kind: 'ok', lookups: got.length });
    } catch (e) {
      setCheck({ kind: 'error', message: errText(e, 'Could not save. Try again.') });
    }
  }

  return (
    <>
      <Step n={1} title="Make a free NextDNS account">
        <Text style={[styles.body, { color: c.muted }]}>On the Setup page, copy your ID. It is 6 letters and numbers, like abc123.</Text>
        <SoftButton label="Open my.nextdns.io" onPress={() => open('https://my.nextdns.io/signup')} />
      </Step>

      <Step n={2} title="Turn it on for this phone">
        {ios ? (
          <Text style={[styles.body, { color: c.muted }]}>
            Open apple.nextdns.io in Safari, enter your ID and download the profile. Then open Settings, tap Profile Downloaded and install it.
          </Text>
        ) : (
          <Text style={[styles.body, { color: c.muted }]}>
            {`Open Settings > Network & internet > Private DNS, choose "Private DNS provider hostname" and enter ${id || '<your ID>'}.dns.nextdns.io`}
          </Text>
        )}
        {ios && <SoftButton label="Open apple.nextdns.io" onPress={() => open('https://apple.nextdns.io')} />}
      </Step>

      <Step n={3} title="Copy your API key">
        <Text style={[styles.body, { color: c.muted }]}>On the Account page, scroll to API and copy the key.</Text>
        <SoftButton label="Open account page" onPress={() => open('https://my.nextdns.io/account')} />
      </Step>

      <Step n={4} title="Paste both here">
        <Text style={[styles.label, { color: c.text }]}>Profile ID</Text>
        <TextInput value={profileId} onChangeText={setProfileId} placeholder="abc123" placeholderTextColor={c.faint} autoCapitalize="none" autoCorrect={false} style={input} accessibilityLabel="NextDNS profile ID" />
        <Text style={[styles.label, { color: c.text }]}>API key</Text>
        <TextInput
          value={apiKey}
          onChangeText={setApiKey}
          placeholder={savedNext ? 'Saved. Paste to replace' : 'Paste your key'}
          placeholderTextColor={c.faint}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
          textContentType="password"
          style={input}
          accessibilityLabel="NextDNS API key"
        />
        <SoftButton label={check.kind === 'busy' ? 'Checking…' : 'Save and test'} primary onPress={() => void saveAndTest()} />
        <Text style={[styles.body, { color: c.muted }]}>The key stays on this phone, in the secure store.</Text>
        <Result check={check} />
      </Step>
      <Text style={[styles.small, { color: c.muted }]}>{captureNotice('nextdns')}</Text>
    </>
  );
}

function Result({ check }: { check: Check }) {
  const c = useTheme().colors;
  if (check.kind === 'error') return <Text style={[styles.body, { color: c.danger }]}>{check.message}</Text>;
  if (check.kind !== 'ok') return null;
  return (
    <>
      <Text style={[styles.body, { color: c.text }]}>
        {check.lookups > 0
          ? `Connected. NextDNS saw ${check.lookups} lookups from the last 10 minutes. Demo mode is now off.`
          : 'Connected, but no lookups from the last 10 minutes yet. Check step 2, use the phone for a minute, then open Live. Demo mode is now off.'}
      </Text>
      <SoftButton label="Open Live" primary onPress={() => router.replace('/live')} />
      <SoftButton label="Home" onPress={() => router.dismissTo('/')} />
    </>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  const c = useTheme().colors;
  return (
    <Card padded={false} style={styles.card}>
      <View style={styles.head}>
        <Num n={n} />
        <Text style={[styles.stepTitle, { color: c.text }]}>{title}</Text>
      </View>
      {children}
    </Card>
  );
}

function NumberedStep({ n, text }: { n: number; text: string }) {
  const c = useTheme().colors;
  return (
    <View style={styles.numbered}>
      <Num n={n} />
      <Text style={[styles.body, { color: c.text, flex: 1 }]}>{text}</Text>
    </View>
  );
}

function Num({ n }: { n: number }) {
  const t = useTheme();
  return (
    <View style={[styles.num, { backgroundColor: softTokens(t).neutralBg }]}>
      <Text style={[styles.numText, { color: t.colors.accent }]}>{n}</Text>
    </View>
  );
}

function TextLink({ label, onPress, danger }: { label: string; onPress: () => void; danger?: boolean }) {
  const c = useTheme().colors;
  return (
    <Pressable accessibilityRole="button" onPress={onPress} hitSlop={S.s} style={styles.link}>
      <Text style={[styles.linkText, { color: danger ? c.danger : c.accent }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  content: { padding: S.m, paddingBottom: S.xl, gap: S.l },
  card: { padding: S.m, gap: S.m },
  section: { gap: S.m },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: S.s },
  title: { fontSize: 20, fontWeight: '700', letterSpacing: -0.3 },
  stepTitle: { flex: 1, fontSize: 17, fontWeight: '600' },
  body: { fontSize: 15, lineHeight: 21 },
  small: { fontSize: 13, lineHeight: 18 },
  label: { fontSize: 13, fontWeight: '600' },
  steps: { gap: S.s },
  numbered: { flexDirection: 'row', alignItems: 'flex-start', gap: S.s },
  num: { width: S.l, height: S.l, borderRadius: S.l / 2, alignItems: 'center', justifyContent: 'center' },
  numText: { fontSize: 13, fontWeight: '700' },
  waitRow: { flexDirection: 'row', alignItems: 'center', gap: S.s },
  input: { alignSelf: 'stretch', fontSize: 15, paddingHorizontal: S.m, paddingVertical: S.s, minHeight: 48, borderWidth: StyleSheet.hairlineWidth, borderRadius: S.m },
  links: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: S.s, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: S.s },
  link: { minHeight: 44, justifyContent: 'center' },
  shield: { gap: S.s, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: S.s },
  linkText: { fontSize: 15, fontWeight: '500' },
});
