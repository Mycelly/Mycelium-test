// Pro company page: counts, first and last seen, every domain with its status and control, actions.
import { useMemo } from 'react';
import { Alert, Linking, StyleSheet, View } from 'react-native';
import { Text } from '../../theme/Text';

import { actionsFor } from '../../capture/companyActions';
import { DEMO_LABEL } from '../../mocks';
import { useTheme } from '../../theme';
import { SPACE, TYPE } from '../../theme/soft';
import type { CompanySummary, Contact } from '../../types';
import { appName } from '../apps';
import { BLOCK_NOTE, SHIELD_NOTE, useBlocking } from '../blocking';
import { categoryBlurb, categoryLabel } from '../data';
import { domainTable, sortRows } from '../model';
import { Card } from '../soft/Card';
import { useToast } from '../soft/kit';
import { ListCard, ListRow, SectionHeader } from '../soft/parts';
import { SoftPushedScreen } from '../soft/Screen';
import { Copied, DomainLine, hhmm, proStyles, StatGrid } from './parts';

interface Props { company: CompanySummary; contacts: Contact[]; demo: boolean; updatedAt: string }

export function ProCompany({ company, contacts, demo }: Props) {
  const t = useTheme();
  const c = t.colors;
  const b = useBlocking();
  const [copied, setCopied] = useToast();
  const own = useMemo(() => contacts.filter((x) => x.company === company.company), [contacts, company.company]);
  const rows = useMemo(() => sortRows(domainTable(own, b.forCompany(company.company), new Set(b.list)), 'hits'), [own, b, company.company]);
  const first = rows.reduce((a, r) => (r.firstSeen < a ? r.firstSeen : a), rows[0]?.firstSeen ?? company.lastSeen);
  const refused = own.filter((x) => x.status === 'blocked').length;
  const needs = rows.filter((r) => r.status === 'needs').length;

  return (
    <View style={{ flex: 1 }}>
      <SoftPushedScreen>
        {demo ? <Text style={[TYPE.footnote, { color: c.demoText }]}>{DEMO_LABEL}</Text> : null}
        <Text style={[TYPE.footnote, { color: c.muted, fontVariant: ['tabular-nums'] }]}>{`${categoryLabel(company.category).toLowerCase()} · ${categoryBlurb(company.category)}`}</Text>
        <StatGrid
          items={[
            { label: 'lookups', value: company.hits },
            { label: 'domains', value: rows.length },
            { label: 'refused', value: refused, tone: refused ? 'good' : undefined },
            { label: 'first', value: hhmm(first) },
            { label: 'last', value: hhmm(company.lastSeen) },
            { label: 'not blocked', value: b.available ? needs : '–', tone: b.available && needs ? 'danger' : undefined },
          ]}
        />

        <SectionHeader title="Domains" />
        <Card padded={false}>
          {rows.map((r, i) => (
            <View key={r.domain}>
              {i > 0 ? <View style={[proStyles.sep, { backgroundColor: c.separator }]} /> : null}
              <DomainLine r={r} onCopied={setCopied} showCompany={false} />
            </View>
          ))}
        </Card>
        {b.error ? <Text style={[TYPE.footnote, { color: c.danger }]}>{b.error}</Text> : null}
        {b.notice ? <Text style={[TYPE.footnote, { color: c.muted }]} accessibilityLiveRegion="polite">{b.notice}</Text> : null}
        {!b.available ? <Text style={[TYPE.footnote, { color: c.muted }]}>{b.reason}</Text> : null}
        {rows.some((r) => r.status === 'shield' || r.status === 'allowed') ? <Text style={[TYPE.footnote, { color: c.muted }]}>{SHIELD_NOTE}</Text> : null}
        {rows.some((r) => r.status === 'yours') ? <Text style={[TYPE.footnote, { color: c.muted }]}>{BLOCK_NOTE}</Text> : null}

        <SectionHeader title="Take action" />
        <ListCard>
          {actionsFor(company.company, company.category).map((a) => (
            <ListRow
              key={a.label}
              title={a.label}
              subtitle={a.url ? new URL(a.url).hostname : 'Steps on this iPhone'}
              icon={a.url ? 'arrow.up.right.square' : 'iphone'}
              glyph={a.url ? '↗' : '▯'}
              chevron
              onPress={() => (a.url ? void Linking.openURL(a.url) : Alert.alert(a.label, a.steps))}
            />
          ))}
        </ListCard>

        {company.apps.length > 0 ? (
          <View style={styles.apps}>
            <Text style={[TYPE.headline, { color: c.text }]}>App Privacy Report</Text>
            <Text style={[TYPE.mono, { color: c.muted, fontFamily: t.fonts.mono }]}>{company.apps.map((a) => appName(a) ?? a).join('\n')}</Text>
          </View>
        ) : null}
      </SoftPushedScreen>
      <Copied domain={copied} />
    </View>
  );
}

const styles = StyleSheet.create({
  apps: { gap: SPACE.xs },
});
