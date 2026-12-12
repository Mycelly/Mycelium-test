// One app: its tracker companies and domains, each "Confirmed" or "Probably", with the shared Block / Allow controls.
// UnknownApps: the same list for tracker lookups no app is known for.
import { Stack } from 'expo-router';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import type { AppDomain } from '../../capture/appLinks';
import { DEMO_LABEL } from '../../mocks';
import { useTheme } from '../../theme';
import { SPACE, TYPE } from '../../theme/soft';
import { Text } from '../../theme/Text';
import type { Contact } from '../../types';
import { AppIcon } from '../AppIcon';
import { useAppLinks } from '../appLinks';
import { BLOCK_NOTE, useBlocking } from '../blocking';
import { categoryLabel, timeAgo } from '../data';
import { FromLink } from '../FromApp';
import { idLine, useApp } from '../useApp';
import { trackerLine, UNKNOWN_WHY } from './ByApp';
import { Card } from './Card';
import { DomainControl } from './Company';
import { openCompany, plural } from './Home';
import { Pill, SectionHeader, useLargeText } from './parts';
import { SoftPushedScreen } from './Screen';

interface Item { domain: string; company: string; category: string; lines: string[]; link?: AppDomain['link'] }

const WHY: Record<AppDomain['link']['from'], string> = { user: 'your choice', report: 'App Privacy Report', timing: '' };

function domainItem(d: AppDomain): Item {
  const why = d.link.from === 'timing' ? `Looked up together with this app ${d.link.together} of ${d.link.seen} times` : `From ${WHY[d.link.from]}`;
  const when = d.lastSeen ? `Last seen ${timeAgo(d.lastSeen)}` : null;
  const also = d.alsoUsedBy ? `${plural(d.alsoUsedBy, 'other app also uses', 'other apps also use')} it` : null;
  return { domain: d.domain, company: d.company, category: d.category, link: d.link, lines: [why, [when, also].filter(Boolean).join(' · ')].filter(Boolean) };
}

export function AppDetail({ id }: { id: string }) {
  const c = useTheme().colors;
  const { view, demo } = useAppLinks();
  const { name, named } = useApp(id);
  const app = view.apps.find((a) => a.app === id);

  return (
    <SoftPushedScreen>
      <Stack.Screen options={{ title: name }} />
      {demo ? <Text style={[TYPE.footnote, { color: c.demoText }]}>{DEMO_LABEL}</Text> : null}
      <Card index={0} style={styles.head}>
        <AppIcon id={id} size={56} />
        <View style={styles.flex}>
          <Text style={[TYPE.headline, { color: c.text }]}>{name}</Text>
          {idLine(id, named) ? <Text style={[TYPE.footnote, { color: c.muted }]} selectable>{id}</Text> : null}
          <Text style={[TYPE.footnote, { color: c.muted }]}>{app ? `${trackerLine(app)}${app.lastSeen ? ` · last seen ${timeAgo(app.lastSeen)}` : ''}` : 'No domains are linked to this app any more.'}</Text>
        </View>
      </Card>
      {app ? <Companies items={app.domains.map(domainItem)} /> : null}
      {app?.otherDomains ? <Text style={[TYPE.footnote, { color: c.muted }]}>{`${plural(app.otherDomains, 'other domain is', 'other domains are')} linked to this app and not on the tracker list.`}</Text> : null}
      <Text style={[TYPE.footnote, { color: c.muted }]}>Confirmed: an App Privacy Report or you linked this domain to the app. Probably: a guess, because both keep being looked up at the same time.</Text>
    </SoftPushedScreen>
  );
}

export function UnknownApps() {
  const c = useTheme().colors;
  const { view, demo } = useAppLinks();
  return (
    <SoftPushedScreen>
      <Stack.Screen options={{ title: 'Unknown app' }} />
      {demo ? <Text style={[TYPE.footnote, { color: c.demoText }]}>{DEMO_LABEL}</Text> : null}
      <Card index={0} style={styles.card}>
        <Text style={[TYPE.headline, { color: c.text }]}>{UNKNOWN_WHY}</Text>
        <Text style={[TYPE.body, { color: c.muted }]}>Import a newer App Privacy Report to link more of them, or tap “This is from…” if you know the app.</Text>
      </Card>
      {view.unknown.length === 0 ? <Text style={[TYPE.body, { color: c.muted }]}>No unknown tracker lookups in the last 24 hours.</Text> : null}
      <Companies
        items={[...view.unknown].sort((a, b) => a.company.localeCompare(b.company)).map((u) => ({ domain: u.domain, company: u.company, category: u.category, lines: [`${plural(u.hits, 'lookup', 'lookups')} · last ${timeAgo(u.lastSeen)}`] }))}
      />
    </SoftPushedScreen>
  );
}

/** Domains grouped by company (items are already sorted by company). */
function Companies({ items }: { items: Item[] }) {
  const c = useTheme().colors;
  const b = useBlocking();
  const live = new Map(b.domains.map((d) => [d.domain, d]));
  // Domains from an older report were not looked up in the last 24 hours, but can be blocked all the same.
  const rest: Contact[] = items.filter((i) => !live.has(i.domain)).map((i) => ({ domain: i.domain, company: i.company, category: i.category, timestamp: '', status: 'default' }));
  const status = new Map([...b.statusOf(rest).map((d) => [d.domain, d] as const), ...live]);
  const groups = new Map<string, Item[]>();
  for (const i of items) groups.set(i.company, [...(groups.get(i.company) ?? []), i]);
  const inLast24h = new Set(b.domains.map((d) => d.company));

  return (
    <>
      {[...groups].map(([company, list]) => (
        <View key={company} style={styles.group}>
          <SectionHeader title={`${company} · ${categoryLabel(list[0].category)}`} action={inLast24h.has(company) ? { label: 'Details', onPress: () => openCompany(company) } : undefined} />
          <Card padded={false}>
            {list.map((i, n) => {
              const s = status.get(i.domain);
              return (
                <View key={i.domain}>
                  {n > 0 ? <View style={[styles.sep, { backgroundColor: c.separator }]} /> : null}
                  <Row i={i} control={s ? <DomainControl d={s} /> : null} />
                </View>
              );
            })}
          </Card>
        </View>
      ))}
      {items.length ? (
        <>
          {b.error ? <Text style={[TYPE.footnote, { color: c.danger }]}>{b.error}</Text> : null}
          {b.notice ? <Text style={[TYPE.footnote, { color: c.muted }]} accessibilityLiveRegion="polite">{b.notice}</Text> : null}
          <Text style={[TYPE.footnote, { color: c.muted }]}>{b.available ? `Blocking a domain blocks it for every app on this phone. ${items.some((i) => status.get(i.domain)?.status === 'yours') ? BLOCK_NOTE : ''}`.trim() : b.reason}</Text>
        </>
      ) : null}
    </>
  );
}

function Row({ i, control }: { i: Item; control: ReactNode }) {
  const t = useTheme();
  const c = t.colors;
  const large = useLargeText();
  return (
    <View style={styles.row}>
      <View accessible accessibilityLabel={[i.domain, i.link ? (i.link.confirmed ? 'Confirmed' : 'Probably') : null, ...i.lines].filter(Boolean).join(', ')} style={styles.text}>
        <Text style={[styles.domain, { color: c.text, fontFamily: t.fonts.mono }]}>{i.domain}</Text>
        {i.link ? <Pill label={i.link.confirmed ? 'Confirmed' : 'Probably'} tone={i.link.confirmed ? 'accent' : 'neutral'} dot={i.link.confirmed} /> : null}
        {i.lines.map((l) => <Text key={l} style={[TYPE.footnote, { color: c.muted }]}>{l}</Text>)}
      </View>
      <View style={[styles.actions, large && styles.actionsLarge]}>
        <FromLink domain={i.domain} />
        {control}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  head: { flexDirection: 'row', alignItems: 'center', gap: SPACE.m },
  card: { gap: SPACE.s, padding: SPACE.l },
  group: { gap: SPACE.s },
  sep: { height: StyleSheet.hairlineWidth, marginLeft: SPACE.m },
  row: { paddingHorizontal: SPACE.m, paddingTop: 12, paddingBottom: 6 },
  actions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: SPACE.m, minHeight: 40 },
  actionsLarge: { flexDirection: 'column', alignItems: 'flex-start' },
  text: { gap: 4 },
  domain: { fontSize: 15, lineHeight: 20, fontWeight: '500' },
});
