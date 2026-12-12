// "Instagram · This is from…" under a domain. Nothing is shown for another device's lookups.
import { Pressable, StyleSheet, View } from 'react-native';

import type { AppLink } from '../capture/appLinks';
import { useTheme } from '../theme';
import { TYPE } from '../theme/soft';
import { Text } from '../theme/Text';
import { useAppLinks } from './appLinks';
import { useApp } from './useApp';

/** Text button that opens the app picker. */
export function FromLink({ domain }: { domain: string }) {
  const c = useTheme().colors;
  const { pick } = useAppLinks();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Say which app ${domain} is from`} onPress={() => pick(domain)} hitSlop={{ top: 4, bottom: 4, right: 16 }} style={({ pressed }) => [styles.link, { opacity: pressed ? 0.6 : 1 }]}>
      <Text style={[TYPE.footnote, styles.strong, { color: c.accent }]}>This is from…</Text>
    </Pressable>
  );
}

/** Known or probable app in plain words, then the link to change it. */
export function FromApp({ domain }: { domain: string }) {
  const { thisPhone, linksOf } = useAppLinks();
  if (!thisPhone) return null;
  const list = linksOf(domain);
  return (
    <View style={styles.line}>
      {list.length ? <Names list={list} /> : <Note text="App unknown" />}
      <FromLink domain={domain} />
    </View>
  );
}

function Names({ list }: { list: AppLink[] }) {
  const { name } = useApp(list[0].app);
  const more = list.length > 1 ? ` and ${list.length - 1} more` : '';
  return <Note text={list[0].confirmed ? `Used by ${name}${more}` : `Probably ${name}`} />;
}

function Note({ text }: { text: string }) {
  const c = useTheme().colors;
  return <Text style={[TYPE.footnote, styles.shrink, { color: c.muted }]}>{text}</Text>;
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 10 },
  link: { minHeight: 36, justifyContent: 'center', alignSelf: 'flex-start' },
  strong: { fontWeight: '600' },
  shrink: { flexShrink: 1 },
});
