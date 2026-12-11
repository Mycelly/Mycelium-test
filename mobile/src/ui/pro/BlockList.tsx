// Block list (Tools > Block list): your own entries with Undo, add a domain by hand, and Allow exceptions.
import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '../../theme/Text';

import { useTheme } from '../../theme';
import { SPACE, TYPE } from '../../theme/soft';
import { BLOCK_NOTE, confirmBlock, useBlocking } from '../blocking';
import { cleanDomain } from '../model';
import { Card } from '../soft/Card';
import { copyText, useToast } from '../soft/kit';
import { SectionHeader, SoftButton } from '../soft/parts';
import { SoftPushedScreen } from '../soft/Screen';
import { Copied } from './parts';

export function BlockListScreen() {
  const t = useTheme();
  const c = t.colors;
  const b = useBlocking();
  const [text, setText] = useState('');
  const [bad, setBad] = useState(false);
  const [copied, setCopied] = useToast();
  const pending = new Set(b.domains.filter((d) => d.status === 'pending').flatMap((d) => [d.domain, d.blockedBy, d.allowedBy]));

  if (!b.available) {
    return (
      <SoftPushedScreen>
        <Card style={styles.card}>
          <Text style={[TYPE.body, { color: c.muted }]}>{b.reason}</Text>
          <Text style={[TYPE.footnote, { color: c.muted }]}>Once This phone is monitored, the domains you block show here with Undo.</Text>
          {b.reason.startsWith('Start') || b.reason.startsWith('Demo') ? <SoftButton label="Start monitoring" icon="play.fill" primary onPress={() => router.push('/setup')} /> : null}
        </Card>
      </SoftPushedScreen>
    );
  }

  const add = () => {
    const d = cleanDomain(text);
    if (!d) return setBad(true);
    setBad(false);
    confirmBlock(d, 'the company that runs it', () => {
      setText('');
      void b.block(d);
    });
  };

  const entry = (domain: string, action: string, a11y: string, run: () => void, last: boolean) => (
    <Pressable
      key={domain}
      onLongPress={() => void copyText(domain).then(() => setCopied(domain))}
      accessibilityHint="Long-press to copy"
      style={({ pressed }) => [styles.row, { borderColor: c.separator, borderBottomWidth: last ? 0 : StyleSheet.hairlineWidth, backgroundColor: pressed ? c.separator : 'transparent' }]}
    >
      <Text style={[TYPE.mono, { color: c.text, fontFamily: t.fonts.mono, flex: 1 }]} numberOfLines={1} ellipsizeMode="middle">{domain}</Text>
      {pending.has(domain) ? (
        <ActivityIndicator color={c.muted} />
      ) : (
        <Pressable accessibilityRole="button" accessibilityLabel={a11y} hitSlop={8} onPress={run} style={({ pressed }) => [styles.btn, { borderColor: c.separator, opacity: pressed ? 0.6 : 1 }]}>
          <Text style={[TYPE.footnote, { color: c.accent, fontWeight: '600' }]}>{action}</Text>
        </Pressable>
      )}
    </Pressable>
  );

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={100}>
      <SoftPushedScreen>
        <Card style={styles.card}>
          <Text style={[TYPE.headline, { color: c.text }]}>Block a domain</Text>
          <TextInput
            value={text}
            onChangeText={(v) => { setText(v); setBad(false); }}
            placeholder="tracker.example.com"
            placeholderTextColor={c.faint}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            returnKeyType="done"
            onSubmitEditing={add}
            style={[styles.input, { color: c.text, backgroundColor: c.track, fontFamily: t.fonts.mono }]}
            accessibilityLabel="Domain to block"
          />
          {bad ? <Text style={[TYPE.footnote, { color: c.danger }]}>That is not a domain. Type it like static.example.com.</Text> : null}
          <SoftButton label="Block" primary onPress={add} />
          <Text style={[TYPE.footnote, { color: c.muted }]}>A domain also covers its subdomains. Blocking a domain an app needs can break that app.</Text>
        </Card>

        <SectionHeader title={b.loaded ? `Your block list · ${b.list.length}` : 'Your block list'} />
        {!b.loaded ? (
          <Card style={styles.card}>{b.error ? <Text style={[TYPE.body, { color: c.danger }]}>{b.error}</Text> : <ActivityIndicator color={c.muted} accessibilityLabel="Reading the block list" />}</Card>
        ) : b.list.length === 0 ? (
          <Card><Text style={[TYPE.body, { color: c.muted }]}>Empty. Block a domain here or on a company page.</Text></Card>
        ) : (
          <Card padded={false}>{b.list.map((d, i) => entry(d, 'Undo', `Undo block of ${d}`, () => void b.undo(d), i === b.list.length - 1))}</Card>
        )}

        {b.shield ? (
          <>
            <SectionHeader title={`Allowed · ${b.shield.allow.length}`} />
            {b.shield.allow.length === 0 ? (
              <Card><Text style={[TYPE.body, { color: c.muted }]}>{b.shield.on ? 'No exceptions. Allow a tracker on its company page.' : 'Block known trackers is off, so exceptions do nothing now.'}</Text></Card>
            ) : (
              <Card padded={false}>{b.shield.allow.map((d, i, all) => entry(d, 'Refuse', `Refuse ${d} again`, () => void b.unallow(d), i === all.length - 1))}</Card>
            )}
          </>
        ) : null}

        {b.error && b.loaded ? <Text style={[TYPE.footnote, { color: c.danger }]}>{b.error}</Text> : null}
        {b.notice ? <Text style={[TYPE.footnote, { color: c.muted }]} accessibilityLiveRegion="polite">{b.notice}</Text> : null}
        <Text style={[TYPE.footnote, { color: c.muted }]}>{BLOCK_NOTE}</Text>
      </SoftPushedScreen>
      <Copied domain={copied} />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  card: { gap: SPACE.m - 4, padding: SPACE.l - 4 },
  input: { fontSize: 15, minHeight: 44, borderRadius: 10, borderCurve: 'continuous', paddingHorizontal: SPACE.m },
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACE.s, paddingHorizontal: SPACE.m, minHeight: 48 },
  btn: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, minHeight: 30, justifyContent: 'center' },
});
