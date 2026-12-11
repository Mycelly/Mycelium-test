import { router } from 'expo-router';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { BLOCK_NOTE, confirmBlock, SHIELD_NOTE, useBlocking } from '../blocking';
import { proofText } from '../blockingView';
import { categoryBlurb, categoryLabel, timeAgo } from '../data';
import { hash } from './scene';
import { PixButton, usePix } from './kit';
import { Sprite } from './Sprite';
import type { SpriteName } from './atlas';

interface Props { company: string | null; category?: string; inLive: boolean; onClose: () => void }

/** Pixel company card: needs-blocking info from the shared hook, Block (with confirm) and Undo per domain. */
export function CompanyCard({ company, category, inLive, onClose }: Props) {
  const { c, k, text } = usePix();
  const PIX = { bg: c.bg, panel: c.track, ink: c.text, muted: c.muted, red: c.danger, green: c.good, line: k.border };
  const b = useBlocking();
  const reduce = useReducedMotion();
  const domains = company ? b.forCompany(company) : [];
  const needs = domains.filter((d) => d.status === 'needs').length;
  const f = (size: number, color: string = PIX.ink) => text(size, color);

  let status: string;
  if (!inLive || domains.length === 0) status = 'Seen only in the App Privacy Report, not in live monitoring, so there is nothing to block here.';
  else if (!b.available) status = b.reason;
  else if (needs > 0) status = `${needs} of ${domains.length} tracker ${domains.length === 1 ? 'domain' : 'domains'} not blocked.`;
  else if (domains.some((d) => d.status === 'allowed')) status = 'No tracker domain needs blocking. Some are allowed by you.';
  else status = 'All its tracker domains are blocked.';

  return (
    <Modal visible={company !== null} transparent animationType={reduce ? 'none' : 'fade'} onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" accessibilityRole="button">
        <Pressable style={[styles.panel, { backgroundColor: PIX.bg, borderColor: PIX.line }]} onPress={() => {}} accessible={false}>
          {company ? (
            <ScrollView contentContainerStyle={styles.content}>
              <View style={styles.head}>
                <View style={[styles.portrait, { backgroundColor: PIX.panel, borderColor: PIX.line }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                  <View style={{ width: 18, height: 16 }}>
                    <Sprite name={`snoop_${(hash(company) % 3) + 1}` as SpriteName} x={0} y={0} anchored={false} />
                  </View>
                </View>
                <View style={styles.headText}>
                  <Text style={f(20)} accessibilityRole="header">{company}</Text>
                  {category ? <Text style={f(13, PIX.muted)}>{categoryLabel(category)}</Text> : null}
                </View>
              </View>
              {category ? <Text style={f(14, PIX.muted)}>{categoryBlurb(category)}</Text> : null}
              <Text style={f(14, b.available && needs > 0 ? PIX.red : PIX.ink)}>{status}</Text>

              {inLive && domains.length > 0 ? (
                <View style={[styles.list, { borderColor: PIX.line }]}>
                  {domains.map((d) => (
                    <View key={d.domain} style={[styles.row, { borderColor: PIX.line }]}>
                      <View style={styles.rowText} accessible accessibilityLabel={[d.domain, `${d.hits} lookups`, timeAgo(d.lastSeen), proofText(d)].filter(Boolean).join(', ')}>
                        <Text style={f(13)} numberOfLines={1}>{d.domain}</Text>
                        <Text style={f(11, PIX.muted)}>{`${d.hits} ${d.hits === 1 ? 'lookup' : 'lookups'} · ${timeAgo(d.lastSeen)}`}</Text>
                        {proofText(d) ? <Text style={f(11, d.refused > 0 ? PIX.green : PIX.muted)}>{proofText(d)}</Text> : null}
                      </View>
                      {d.status === 'pending' ? <ActivityIndicator color={PIX.muted} accessibilityLabel={`Updating ${d.domain}`} /> : null}
                      {d.status === 'blocked' ? <Text style={f(12, PIX.green)}>Blocked by DNS</Text> : null}
                      {d.status === 'yours' ? (
                        <PixButton label="Undo" a11y={`Undo block of ${d.blockedBy ?? d.domain}`} onPress={() => void b.undo(d.blockedBy ?? d.domain)} />
                      ) : null}
                      {d.status === 'shield' ? <PixButton label="Allow" a11y={`Allow ${d.domain}`} onPress={() => void b.allow(d.domain)} /> : null}
                      {d.status === 'allowed' ? (
                        <PixButton label="Undo" a11y={`Refuse ${d.allowedBy ?? d.domain} again`} onPress={() => void b.unallow(d.allowedBy ?? d.domain)} />
                      ) : null}
                      {d.status === 'needs' && b.available ? (
                        <PixButton label="Block" a11y={`Block ${d.domain}`} danger onPress={() => confirmBlock(d.domain, company, () => void b.block(d.domain))} />
                      ) : null}
                    </View>
                  ))}
                </View>
              ) : null}
              {b.error ? <Text style={f(12, PIX.red)}>{b.error}</Text> : null}
              {b.notice ? <Text style={f(12, PIX.muted)} accessibilityLiveRegion="polite">{b.notice}</Text> : null}
              {domains.some((d) => d.status === 'shield' || d.status === 'allowed') ? <Text style={f(12, PIX.muted)}>{SHIELD_NOTE}</Text> : null}
              {domains.some((d) => d.status === 'yours') ? <Text style={f(12, PIX.muted)}>{BLOCK_NOTE}</Text> : null}

              <View style={styles.buttons}>
                {inLive ? (
                  <PixButton label="Details" a11y={`Open ${company} details`} onPress={() => { onClose(); router.push({ pathname: '/company/[name]', params: { name: company } }); }} />
                ) : null}
                <PixButton label="Close" a11y="Close" onPress={onClose} />
              </View>
            </ScrollView>
          ) : null}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(20,12,22,0.6)', justifyContent: 'center', padding: 16 },
  panel: { maxHeight: '80%', borderWidth: 3 },
  content: { padding: 16, gap: 12 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  portrait: { width: 40, height: 36, alignItems: 'center', justifyContent: 'center', borderWidth: 2 },
  headText: { flex: 1 },
  list: { borderTopWidth: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, borderBottomWidth: 2, minHeight: 48 },
  rowText: { flex: 1, minWidth: 0 },
  buttons: { flexDirection: 'row', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' },
});
