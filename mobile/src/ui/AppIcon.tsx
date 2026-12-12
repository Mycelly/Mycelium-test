// App icon from Apple, or a letter when there is none (setting off, unknown app, no connection).
import { Image } from 'expo-image';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useTheme } from '../theme';
import { Text } from '../theme/Text';
import { useApp } from './useApp';

/** com.example.photo -> P, "Instagram" -> I */
const letter = (name: string, named: boolean) => {
  const word = named ? name : name.split('.').filter(Boolean).pop() ?? name;
  return (word.match(/[\p{L}\p{N}]/u)?.[0] ?? '?').toUpperCase();
};

/** Decorative: the app name is always next to it as text. */
export function AppIcon({ id, size = 32 }: { id: string; size?: number }) {
  const t = useTheme();
  const { name, named, icon } = useApp(id);
  const [broken, setBroken] = useState<string | null>(null);
  const box = { width: size, height: size, borderRadius: size * 0.225 };
  if (icon && icon !== broken) {
    return (
      <View style={[styles.box, box, { borderColor: t.colors.separator }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Image source={icon} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="disk" onError={() => setBroken(icon)} />
      </View>
    );
  }
  return (
    <View style={[styles.box, box, { backgroundColor: t.colors.track, borderColor: t.colors.separator }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Text style={{ color: t.colors.muted, fontSize: size * 0.48, fontWeight: '700' }} maxFontSizeMultiplier={1}>{letter(name, named)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, borderCurve: 'continuous' },
});
