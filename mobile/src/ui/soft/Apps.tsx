import { SymbolView, type SFSymbol } from 'expo-symbols';
import type { ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { Text } from '../../theme/Text';

import { DEMO_LABEL } from '../../mocks';
import { useTheme } from '../../theme';
import { appName } from '../apps';
import { usePrefs } from '../prefs';
import { byPermission } from '../../capture/privacyReport';
import { byApp, dateRange, type Report, useReport } from '../privacyReport';
import { Card } from './Card';
import { HeroCard } from './HeroCard';
import { plural } from './Home';
import { ListCard, ListRow, SectionHeader, SoftButton } from './parts';
import { SoftPushedScreen, SoftScreen } from './Screen';

/** How to get the file, shared with the Apps tab. */
const STEPS = [
  'On the iPhone open Settings > Privacy & Security > App Privacy Report and turn it on. Use your phone for a day or more.',
  'Tap Save App Activity at the bottom and save the file to Files.',
  'Tap the import button here and pick it. It ends in .ndjson.',
];
const PRIVACY = 'The file is read on this phone and not kept. Only which app uses which domain, and when last, is saved on this phone for the Apps tab, until you delete it in Settings. The report is sent only if you set a Jetson address and tap Analyze or Ask on Home: then its apps, domains and permission uses go to that Jetson.';

/** App Privacy Report import and per-app results. The only data in the app that names apps. */
export function SoftApps({ pushed }: { pushed?: boolean }) {
  const t = useTheme();
  // Pushed (Simple Activity, Tools): native header has the title. A plain function, not a component, so nothing remounts.
  const wrap = (sub: ReactNode, children: ReactNode) =>
    pushed ? <SoftPushedScreen>{sub}{children}</SoftPushedScreen> : <SoftScreen title="Apps" subtitle={sub}>{children}</SoftScreen>;
  const { demo } = usePrefs();
  const { state, pick, loadSample, clear } = useReport();
  const sub = <Text style={[styles.subtitle, { color: t.colors.muted }]}>Which apps contact trackers, from the App Privacy Report</Text>;

  if (state.kind === 'ready') {
    const saved = savedLine(state.report);
    return wrap(sub, (
      <>
        <Results report={state.report} />
        {saved ? <Text style={[styles.small, { color: t.colors.muted }]}>{`${saved}${demo ? ' Turn off demo data in Settings to see them there.' : ''}`}</Text> : null}
        <View style={styles.btns}>
          <SoftButton label="Choose another file" icon="doc.badge.plus" onPress={() => void pick()} />
          <SoftButton label="Clear" icon="xmark" onPress={clear} />
        </View>
        <Text style={[styles.small, { color: t.colors.muted }]}>{PRIVACY}</Text>
      </>
    ));
  }

  return wrap(sub, (
    <>
      <SoftButton label="Choose report file" icon="doc.badge.plus" primary onPress={() => void pick()} />
      {demo ? <SoftButton label="Try sample report" icon="doc.text" onPress={loadSample} /> : null}
      {state.kind === 'reading' ? (
        <Card style={styles.center}>
          <ActivityIndicator color={t.colors.muted} />
          <Text style={[styles.body, { color: t.colors.muted }]}>Reading the report…</Text>
        </Card>
      ) : null}
      {state.kind === 'error' ? <Text style={[styles.body, { color: t.colors.danger }]}>{state.message}</Text> : null}

      <ReportSteps />
      <Text style={[styles.small, { color: t.colors.muted }]}>{PRIVACY}</Text>
    </>
  ));
}

export function ReportSteps() {
  const t = useTheme();
  return (
    <Card index={0} style={styles.steps}>
      <Text style={[styles.cardTitle, { color: t.colors.text }]}>How to get the report</Text>
      {STEPS.map((s, i) => (
        <View key={i} style={styles.step} accessible accessibilityLabel={`Step ${i + 1}: ${s}`}>
          <SymbolView name={`${i + 1}.circle.fill` as SFSymbol} size={24} tintColor={t.colors.accent} fallback={<View style={[styles.num, { backgroundColor: t.colors.track }]}><Text style={[styles.numText, { color: t.colors.text }]}>{i + 1}</Text></View>} />
          <Text style={[styles.body, styles.stepText, { color: t.colors.text }]}>{s}</Text>
        </View>
      ))}
      <Text style={[styles.small, { color: t.colors.muted }]}>iPhone only. Android has no App Privacy Report; use monitoring on Home.</Text>
    </Card>
  );
}

/** What an import added to the Apps tab. */
export function savedLine(report: Report): string | null {
  if (report.demo) return null;
  if (report.saved === null) return 'The app links could not be saved on this phone. Import the file again.';
  return report.saved > 0 ? `${plural(report.saved, 'new app link', 'new app links')} saved for the Apps tab.` : 'No new app links: everything in this report was already saved.';
}

function Results({ report }: { report: Report }) {
  const t = useTheme();
  const apps = byApp(report.contacts);
  const trackerApps = apps.filter((a) => a.trackerHits > 0);
  const quiet = apps.length - trackerApps.length;
  const { summary } = report;

  return (
    <>
      <Text style={[styles.small, { color: report.demo ? t.colors.demoText : t.colors.muted }]}>
        {report.demo ? DEMO_LABEL : `From ${report.fileName} · ${dateRange(report.contacts)} · ${plural(report.contacts.length, 'lookup', 'lookups')}`}
      </Text>

      <HeroCard
        index={0}
        label="Apps that contacted trackers"
        value={trackerApps.length}
        caption={`of ${plural(apps.length, 'app', 'apps')} · ${plural(summary.companies.length, 'company', 'companies')} · ${plural(summary.trackerRequests, 'tracker lookup', 'tracker lookups')}`}
      />

      <SectionHeader title="Apps" />
      {trackerApps.length === 0 ? (
        <Card index={1}><Text style={[styles.body, { color: t.colors.muted }]}>No known trackers in this report.</Text></Card>
      ) : (
        <ListCard index={1}>
          {trackerApps.map((a) => {
            const name = appName(a.app);
            return (
              <ListRow
                key={a.app}
                title={name ?? a.app}
                subtitle={`${name ? `${a.app} · ` : ''}${a.companies.join(', ')}`}
                icon="app.fill"
                glyph="▢"
                tone="danger"
                right={<Text style={[styles.count, { color: t.colors.muted }]}>{a.trackerHits.toLocaleString()}</Text>}
              />
            );
          })}
        </ListCard>
      )}
      <Text style={[styles.small, { color: t.colors.muted }]}>
        {`Numbers are tracker lookups. Well-known apps are named; others show their bundle ID.${quiet > 0 ? ` ${plural(quiet, 'other app', 'other apps')} contacted no known trackers.` : ''}`}
      </Text>
      <Permissions report={report} />
    </>
  );
}

const PERM_NAME: Record<string, string> = { location: 'Location', camera: 'Camera', microphone: 'Microphone', contacts: 'Contacts', photos: 'Photos', mediaLibrary: 'Media library', screenRecording: 'Screen recording' };
const permName = (p: string) => PERM_NAME[p] ?? p.charAt(0).toUpperCase() + p.slice(1);
const lastTime = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Per permission: which apps used it, how often, and the last time (phone local time). */
function Permissions({ report }: { report: Report }) {
  const t = useTheme();
  const rows = byPermission(report.access);
  return (
    <>
      <SectionHeader title="Permissions" />
      {rows.length === 0 ? (
        <Card index={2}><Text style={[styles.body, { color: t.colors.muted }]}>No permission use in this report.</Text></Card>
      ) : (
        <ListCard index={2}>
          {rows.map((r) => (
            <ListRow
              key={r.permission}
              title={permName(r.permission)}
              subtitle={`${r.apps.map((a) => `${appName(a.app) ?? a.app}${a.uses > 1 ? ` (${a.uses})` : ''}`).join(', ')} · last ${lastTime(r.last)}`}
              icon="hand.raised.fill"
              glyph="◆"
              right={<Text style={[styles.count, { color: t.colors.muted }]}>{r.uses.toLocaleString()}</Text>}
            />
          ))}
        </ListCard>
      )}
      <Text style={[styles.small, { color: t.colors.muted }]}>Numbers are times an app used the permission. Times are this phone's time.</Text>
    </>
  );
}

const styles = StyleSheet.create({
  subtitle: { fontSize: 17, lineHeight: 22 },
  btns: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  body: { fontSize: 17, lineHeight: 22 },
  small: { fontSize: 13, lineHeight: 18 },
  center: { alignItems: 'center', gap: 16, paddingVertical: 32 },
  steps: { gap: 16, padding: 24 },
  cardTitle: { fontSize: 17, fontWeight: '600' },
  step: { flexDirection: 'row', gap: 16, alignItems: 'flex-start' },
  num: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  numText: { fontSize: 13, fontWeight: '700' },
  stepText: { flex: 1 },
  count: { fontSize: 17, fontVariant: ['tabular-nums'] },
});
