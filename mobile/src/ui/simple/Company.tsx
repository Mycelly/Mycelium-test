// Simple company page: what this company does, how often, its status in plain words. Domains and per-domain
// Block / Allow / Undo sit behind "Show details".
import { useMemo, useState } from 'react';
import { Alert, Linking, StyleSheet, View } from 'react-native';
import { Text } from '../../theme/Text';

import { actionsFor } from '../../capture/companyActions';
import { DEMO_LABEL } from '../../mocks';
import { useTheme } from '../../theme';
import { SPACE, TYPE } from '../../theme/soft';
import type { CompanySummary, Contact } from '../../types';
import { appName } from '../apps';
import { BLOCK_NOTE, SHIELD_NOTE, useBlocking } from '../blocking';
import { categoryBlurb, categoryLabel, timeAgo } from '../data';
import { FromApp } from '../FromApp';
import { hourSlots } from '../model';
import { Card } from '../soft/Card';
import { DomainControl, domainLine } from '../soft/Company';
import { HeroCard } from '../soft/HeroCard';
import { iconFor, plural } from '../soft/Home';
import { ListCard, ListRow, Pill, SoftButton } from '../soft/parts';
import { SoftPushedScreen } from '../soft/Screen';

interface Props { company: CompanySummary; contacts: Contact[]; demo: boolean; updatedAt: string }

export function SimpleCompany({ company, contacts, demo, updatedAt }: Props) {
  const t = useTheme();
  const c = t.colors;
  const b = useBlocking();
  const [details, setDetails] = useState(false);
  const series = useMemo(
    () => hourSlots(contacts.filter((x) => x.company === company.company), demo ? Date.parse(updatedAt) : Date.now()),
    [contacts, company.company, demo, updatedAt],
  );
  const domains = b.forCompany(company.company);
  const needs = domains.filter((d) => d.status === 'needs').length;
  const { icon, glyph } = iconFor(company.category);

  const allowed = domains.filter((d) => d.status === 'allowed').length;
  const state = !b.available || !b.loaded ? null
    : needs > 0 ? { tone: 'danger' as const, label: 'Not blocked', text: `${plural(needs, 'domain is', 'domains are')} not blocked. Open the details to block ${needs === 1 ? 'it' : 'them'}.` }
    : allowed > 0 ? { tone: 'neutral' as const, label: 'Allowed by you', text: `You let ${allowed === 1 ? 'one domain' : `${allowed} domains`} through. Undo it under Show details.` }
    : { tone: 'good' as const, label: 'Blocked', text: domains.length === 1 ? 'Its domain is blocked.' : `All ${domains.length} domains are blocked.` };

  return (
    <SoftPushedScreen>
      {demo ? <Text style={[TYPE.footnote, { color: c.demoText }]}>{DEMO_LABEL}</Text> : null}
      <HeroCard
        index={0}
        big
        label="Lookups in the last 24 hours"
        value={company.hits}
        caption={`Last one ${timeAgo(company.lastSeen)}.`}
        slots={series}
        hideOther
        highlight={[23]}
      />

      <Card index={1} style={styles.card}>
        <Text style={[TYPE.headline, { color: c.text }]}>{`What ${company.company} does here`}</Text>
        <Text style={[TYPE.body, { color: c.muted }]}>{`${categoryLabel(company.category)}. ${categoryBlurb(company.category)}`}</Text>
      </Card>

      {state ? (
        <Card index={2} style={styles.card}>
          <Pill label={state.label} tone={state.tone} />
          <Text style={[TYPE.body, { color: c.text }]}>{state.text}</Text>
        </Card>
      ) : !b.available ? (
        <Text style={[TYPE.footnote, { color: c.muted }]}>{b.reason}</Text>
      ) : b.error ? (
        <Text style={[TYPE.footnote, { color: c.danger }]}>{b.error}</Text>
      ) : null}

      <SoftButton label={details ? 'Hide details' : `Show details · ${plural(domains.length, 'domain', 'domains')}`} icon={details ? 'eye.slash' : 'eye'} primary={needs > 0 && b.available} onPress={() => setDetails((v) => !v)} />
      {details ? (
        <>
          <ListCard>
            {domains.map((d) => (
              <ListRow key={d.domain} title={d.domain} subtitle={domainLine(d)} icon={icon} glyph={glyph} tone={b.available && d.status === 'needs' ? 'danger' : 'neutral'} right={<DomainControl d={d} />} footer={<FromApp domain={d.domain} />} />
            ))}
          </ListCard>
          {b.error ? <Text style={[TYPE.footnote, { color: c.danger }]}>{b.error}</Text> : null}
          {b.notice ? <Text style={[TYPE.footnote, { color: c.muted }]} accessibilityLiveRegion="polite">{b.notice}</Text> : null}
          {domains.some((d) => d.status === 'shield' || d.status === 'allowed') ? <Text style={[TYPE.footnote, { color: c.muted }]}>{SHIELD_NOTE}</Text> : null}
          {domains.some((d) => d.status === 'yours') ? <Text style={[TYPE.footnote, { color: c.muted }]}>{BLOCK_NOTE}</Text> : null}
        </>
      ) : null}

      <Text style={[TYPE.title, { color: c.text, marginTop: SPACE.s }]} accessibilityRole="header">Take action</Text>
      <ListCard index={3}>
        {actionsFor(company.company, company.category).map((a) => (
          <ListRow
            key={a.label}
            title={a.label}
            subtitle={a.url ? new URL(a.url).hostname : 'Steps on this iPhone'}
            icon={a.url ? 'arrow.up.right.square' : 'iphone'}
            glyph={a.url ? '↗' : '▯'}
            chevron
            big
            onPress={() => (a.url ? void Linking.openURL(a.url) : Alert.alert(a.label, a.steps))}
          />
        ))}
      </ListCard>
      <Text style={[TYPE.footnote, { color: c.muted }]}>Links open the company's own page in Safari. Mycelium can't change these settings for you.</Text>

      {company.apps.length > 0 ? (
        <View style={{ gap: SPACE.s }}>
          <Text style={[TYPE.headline, { color: c.text }]}>Apps in your App Privacy Report</Text>
          <Text style={[TYPE.body, { color: c.muted }]}>{company.apps.map((a) => appName(a) ?? a).join(', ')}</Text>
        </View>
      ) : null}
    </SoftPushedScreen>
  );
}

const styles = StyleSheet.create({
  card: { gap: SPACE.s, padding: SPACE.l },
});
