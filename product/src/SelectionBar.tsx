import { SymbolView, type SFSymbol } from 'expo-symbols';
import { useTheme } from 'expo-router/react-navigation';
import { useState } from 'react';
import { Animated, PlatformColor, Pressable, StyleSheet, Text, View, type ColorValue } from 'react-native';

import { useAppear } from './useAppear';

type Action = { symbol: SFSymbol; label: string; onPress: () => void; testID?: string; destructive?: boolean };

/** Floating capsule shown over the list while items are being selected. */
export function SelectionBar({ open, count, countLabel, actions, reduceMotion }: {
  open: boolean; count: number; countLabel: (count: number) => string; actions: readonly Action[]; reduceMotion: boolean;
}) {
  const { colors } = useTheme();
  const { mounted, progress } = useAppear(open, reduceMotion, 260, 180, { bounce: true });
  // The number stays as it was while the bar goes away.
  const [kept, setKept] = useState(count);
  if (open && kept !== count) setKept(count);
  if (!mounted) return null;
  const shown = open ? count : kept;
  return <Animated.View pointerEvents={open ? 'auto' : 'none'} style={[styles.bar,
    { backgroundColor: colors.card, borderColor: colors.border, opacity: progress,
      transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [80, 0] }) }] }]}>
    <View accessible accessibilityLabel={countLabel(shown)} style={[styles.count, { backgroundColor: colors.primary }]}>
      <Text style={styles.countText}>{shown}</Text>
    </View>
    {actions.map(({ symbol, label, onPress, testID, destructive }) => {
      const color: ColorValue = destructive ? PlatformColor('systemRed') : colors.primary;
      return <Pressable key={symbol} accessibilityRole="button" accessibilityLabel={label} testID={testID}
        accessibilityState={{ disabled: count === 0 }} disabled={count === 0} onPress={onPress}
        style={({ pressed }) => [styles.action, (pressed || count === 0) && styles.dimmed]}>
        <SymbolView name={symbol} size={24} tintColor={color} />
      </Pressable>;
    })}
  </Animated.View>;
}

const styles = StyleSheet.create({
  bar: { position: 'absolute', left: 24, right: 24, bottom: 12, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 32,
    borderWidth: StyleSheet.hairlineWidth, shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 } },
  count: { minWidth: 30, height: 30, paddingHorizontal: 8, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  countText: { color: '#fff', fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
  action: { width: 52, height: 44, alignItems: 'center', justifyContent: 'center' },
  dimmed: { opacity: 0.35 },
});
