import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { DEMO_LABEL } from '../../mocks';
import { appName } from '../apps';
import { usePrefs } from '../prefs';
import { byApp, dateRange, type Report, useReport } from '../privacyReport';
import { plural } from '../soft/Home';
import { PixButton, PixList, PixPanel, PixRow, PixScreen, PixSection, usePix } from './kit';

const STEPS = [
  'On the iPhone open Settings > Privacy & Security > App Privacy Report and turn it on. Use your phone for a day or more.',
  'Tap Save App Activity at the bottom and save the file to Files.',
  'Tap Choose report file below and pick it. It ends in .ndjson.',
];
const PRIVACY = 'The file is read on this phone and not kept. Only which app uses which domain, and when last, is saved on this phone for the Apps tab, until you delete it in Settings. The report is sent only if you set a Jetson address and tap Analyze or Ask on Home: then its apps, domains and permission uses go to that Jetson.';

/** Pixel Apps: App Privacy Report import. Apps also appear as islands on Home. */
export function PixelApps() {
  const { c, text } = usePix();
  const { demo } = usePrefs();
  const { state, pick, loadSample, clear } = useReport();
  const sub = <Text style={text(14, c.muted)}>Which apps contact trackers, from the App Privacy Report</Text>;

  if (state.kind === 'ready') {
    return (
      <PixScreen title="Apps" subtitle={sub}>
        <Results report={state.report} />
        <View style={styles.btns}>
          <PixButton label="Choose another file" onPress={() => void pick()} />
          <PixButton label="Clear" onPress={clear} />
        </View>
        <Text style={text(12, c.muted)}>{PRIVACY}</Text>
      </PixScreen>
    );
  }

  return (
    <PixScreen title="Apps" subtitle={sub}>
      <PixButton label="Choose report file" primary onPress={() => void pick()} />
      {demo ? <PixButton label="Try sample report" onPress={loadSample} /> : null}
      {state.kind === 'reading' ? <ActivityIndicator color={c.muted} accessibilityLabel="Reading the report" /> : null}
      {state.kind === 'error' ? <Text style={text(14, c.danger)}>{state.message}</Text> : null}
      <PixPanel>
        <Text style={text(18)}>How to get the report</Text>
        {STEPS.map((s, i) => (
          <View key={i} style={styles.step} accessible accessibilityLabel={`Step ${i + 1}: ${s}`}>
            <Text style={text(16, c.accent)}>{`${i + 1}.`}</Text>
            <Text style={[text(14), styles.flex]}>{s}</Text>
          </View>
        ))}
        <Text style={text(12, c.muted)}>iPhone only. Android has no App Privacy Report; use monitoring on Home.</Text>
      </PixPanel>
      <Text style={text(12, c.muted)}>{PRIVACY}</Text>
    </PixScreen>
  );
}

function Results({ report }: { report: Report }) {
  const { c, text } = usePix();
  const apps = byApp(report.contacts);
  const trackerApps = apps.filter((a) => a.trackerHits > 0);
  const quiet = apps.length - trackerApps.length;
  const { summary } = report;
  return (
    <>
      <Text style={text(13, report.demo ? c.demoText : c.muted)}>
        {report.demo ? DEMO_LABEL : `From ${report.fileName} · ${dateRange(report.contacts)} · ${plural(report.contacts.length, 'lookup', 'lookups')}`}
      </Text>
      <PixPanel tone="dark">
        <View accessible accessibilityLabel={`${trackerApps.length} of ${apps.length} apps contacted trackers`}>
          <Text style={text(14, c.bg)}>Apps that contacted trackers</Text>
          <Text style={text(40, c.bg)} maxFontSizeMultiplier={1.3}>{trackerApps.length}</Text>
          <Text style={text(14, c.bg)}>{`of ${plural(apps.length, 'app', 'apps')} · ${plural(summary.companies.length, 'company', 'companies')} · ${plural(summary.trackerRequests, 'tracker lookup', 'tracker lookups')}`}</Text>
        </View>
      </PixPanel>
      <PixSection title="Apps" />
      {trackerApps.length === 0 ? (
        <PixPanel><Text style={text(14, c.muted)}>No known trackers in this report.</Text></PixPanel>
      ) : (
        <PixList>
          {trackerApps.map((a) => {
            const name = appName(a.app);
            return (
              <PixRow
                key={a.app}
                title={name ?? a.app}
                subtitle={`${name ? `${a.app} · ` : ''}${a.companies.join(', ')}`}
                tone="danger"
                icon="app.fill"
                right={<Text style={text(15, c.muted)}>{a.trackerHits.toLocaleString()}</Text>}
              />
            );
          })}
        </PixList>
      )}
      <Text style={text(12, c.muted)}>
        {`Numbers are tracker lookups. Apps with trackers also appear as islands on Home.${quiet > 0 ? ` ${plural(quiet, 'other app', 'other apps')} contacted no known trackers.` : ''}`}
      </Text>
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  btns: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  step: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
});
