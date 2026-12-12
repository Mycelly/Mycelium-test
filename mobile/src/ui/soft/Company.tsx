import { useMemo } from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../../theme/Text';

import { actionsFor } from '../../capture/companyActions';
import { DEMO_LABEL } from '../../mocks';
import { useTheme } from '../../theme';
import type { CompanySummary, Contact } from '../../types';
import { appName } from '../apps';
import { BLOCK_NOTE, confirmBlock, SHIELD_NOTE, useBlocking } from '../blocking';
import { type BlockDomain, proofText } from '../blockingView';
import { categoryBlurb, categoryLabel, timeAgo } from '../data';
import { FromApp } from '../FromApp';
import { hourSlots } from '../model';
import { Card } from './Card';
import { HeroCard } from './HeroCard';
import { iconFor, plural } from './Home';
import { ListCard, ListRow, Pill, SectionHeader } from './parts';
import { SoftPushedScreen } from './Screen';

interface Props { company: CompanySummary; contacts: Contact[]; demo: boolean; updatedAt: string }

/** Company detail in Soft. The native header shows the company name and the back button. */
export function SoftCompany({ company, contacts, demo, updatedAt }: Props) {
  const t = useTheme();
  const blocking = useBlocking();
  const series = useMemo(
    () => hourSlots(contacts.filter((c) => c.company === company.company), demo ? Date.parse(updatedAt) : Date.now()),
    [contacts, company.company, demo, updatedAt],
  );
  const domains = blocking.forCompany(company.company);
  const needs = domains.filter((d) => d.status === 'needs').length;
  const anyYours = domains.some((d) => d.status === 'yours');
  const anyShield = domains.some((d) => d.status === 'shield' || d.status === 'allowed');
  const { icon, glyph } = iconFor(company.category);

  return (
    <SoftPushedScreen>
      {demo ? <Text style={[styles.small, { color: t.colors.demoText }]}>{DEMO_LABEL}</Text> : null}

      <HeroCard
        index={0}
        label={`${categoryLabel(company.category)} · last 24 hours`}
        value={company.hits}
        caption={`${company.hits === 1 ? 'lookup' : 'lookups'} · last seen ${timeAgo(company.lastSeen)}`}
        slots={series}
        hideOther
        highlight={[23]}
      />

      <Card index={1} style={styles.about}>
        <Text style={[styles.cardTitle, { color: t.colors.text }]}>{categoryLabel(company.category)}</Text>
        <Text style={[styles.body, { color: t.colors.muted }]}>{categoryBlurb(company.category)}</Text>
      </Card>

      <SectionHeader title={blocking.available && needs > 0 ? `Domains · ${needs} not blocked` : `Domains · ${domains.length}`} />
      <ListCard index={2}>
        {domains.map((d) => (
          <ListRow
            key={d.domain}
            title={d.domain}
            subtitle={domainLine(d)}
            icon={icon}
            glyph={glyph}
            tone={blocking.available && d.status === 'needs' ? 'danger' : d.status === 'yours' || d.status === 'shield' ? 'good' : 'neutral'}
            right={<DomainControl d={d} />}
            footer={<FromApp domain={d.domain} />}
          />
        ))}
      </ListCard>
      {blocking.error ? <Text style={[styles.small, { color: t.colors.danger }]}>{blocking.error}</Text> : null}
      {blocking.notice ? <Text style={[styles.small, { color: t.colors.muted }]} accessibilityLiveRegion="polite">{blocking.notice}</Text> : null}
      {anyShield ? <Text style={[styles.small, { color: t.colors.muted }]}>{SHIELD_NOTE}</Text> : null}
      {anyYours ? <Text style={[styles.small, { color: t.colors.muted }]}>{BLOCK_NOTE}</Text> : null}

      <SectionHeader title="Take action" />
      <ListCard index={3}>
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
      <Text style={[styles.small, { color: t.colors.muted }]}>Links open the company's own page in Safari. Mycelium can't change these settings for you.</Text>

      {company.apps.length > 0 ? (
        <>
          <SectionHeader title="Apps (from App Privacy Report)" />
          <ListCard index={4}>
            {company.apps.map((a) => (
              <ListRow key={a} title={appName(a) ?? a} subtitle={appName(a) ? a : undefined} icon="app.fill" glyph="▢" />
            ))}
          </ListCard>
        </>
      ) : null}
    </SoftPushedScreen>
  );
}

function SmallAction({ label, a11y, onPress, filled }: { label: string; a11y: string; onPress: () => void; filled?: boolean }) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11y}
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => [styles.action, { backgroundColor: filled ? t.colors.danger : 'transparent', opacity: pressed ? 0.6 : 1 }]}
    >
      <Text style={[styles.actionText, { color: filled ? t.colors.bg : t.colors.accent }]}>{label}</Text>
    </Pressable>
  );
}

/** Lookups, last seen, which list entry covers it, and the proof from the logs. */
export function domainLine(d: BlockDomain): string {
  const via = d.blockedBy && d.blockedBy !== d.domain ? ` · blocked with ${d.blockedBy}` : d.allowedBy && d.allowedBy !== d.domain ? ` · allowed with ${d.allowedBy}` : '';
  const proof = proofText(d);
  return `${proof ? `${proof}\n` : ''}${plural(d.hits, 'lookup', 'lookups')} · ${timeAgo(d.lastSeen)}${via}`;
}

/**
 * Per-domain status: red "Block" (with confirm), "Blocked" + Undo (your list), "Blocked" + Allow (Block known
 * trackers), "Allowed" + Undo (your exception), or the DNS service's own block.
 */
export function DomainControl({ d }: { d: BlockDomain }) {
  const t = useTheme();
  const b = useBlocking();
  if (d.status === 'pending') return <ActivityIndicator color={t.colors.muted} accessibilityLabel={`Updating ${d.domain}`} />;
  if (d.status === 'blocked') return <Pill label="Blocked by DNS" tone="good" dot={false} />;
  const pair = (label: string, tone: 'good' | 'neutral', action: string, a11y: string, run: () => void) => (
    <View style={styles.controls}>
      <Pill label={label} tone={tone} dot={false} />
      <SmallAction label={action} a11y={a11y} onPress={run} />
    </View>
  );
  if (d.status === 'yours') return pair('Blocked', 'good', 'Undo', `Undo block of ${d.blockedBy ?? d.domain}`, () => void b.undo(d.blockedBy ?? d.domain));
  if (d.status === 'shield') return pair('Blocked', 'good', 'Allow', `Allow ${d.domain}`, () => void b.allow(d.domain));
  if (d.status === 'allowed') return pair('Allowed', 'neutral', 'Undo', `Refuse ${d.allowedBy ?? d.domain} again`, () => void b.unallow(d.allowedBy ?? d.domain));
  if (!b.available) return null;
  return <SmallAction label="Block" a11y={`Block ${d.domain}`} filled onPress={() => confirmBlock(d.domain, d.company, () => void b.block(d.domain))} />;
}

const styles = StyleSheet.create({
  controls: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  action: { borderRadius: 999, borderCurve: 'continuous', paddingHorizontal: 14, minHeight: 32, alignItems: 'center', justifyContent: 'center' },
  actionText: { fontSize: 13, fontWeight: '600' },
  small: { fontSize: 13, lineHeight: 18 },
  about: { gap: 8, padding: 24 },
  cardTitle: { fontSize: 17, fontWeight: '600' },
  body: { fontSize: 17, lineHeight: 22 },
});
