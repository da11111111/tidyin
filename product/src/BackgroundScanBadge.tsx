import { useEffect, useState, useSyncExternalStore } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import { useTheme } from 'expo-router/react-navigation';

import { folderScan } from './optimizeSelectedDirectory';

function useFolderScanState() {
  return useSyncExternalStore(folderScan.subscribe, folderScan.state);
}

function ProgressRing({ percent }: { percent: number }) {
  const { colors } = useTheme();
  const [turn] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const animation = Animated.loop(Animated.timing(turn, {
      toValue: 1, duration: 900, easing: Easing.linear, useNativeDriver: true, isInteraction: false,
    }));
    animation.start();
    return () => animation.stop();
  }, [turn]);
  return <View style={styles.ring}>
    <Animated.View style={[StyleSheet.absoluteFill, styles.arc, { borderColor: colors.border, borderTopColor: colors.primary,
      transform: [{ rotate: turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }] }]} />
    <Text allowFontScaling={false} style={[styles.percent, { color: colors.text }]}>{percent}%</Text>
  </View>;
}

export function BackgroundScanBadge({ label }: { label: string }) {
  const { colors } = useTheme();
  const running = useFolderScanState() === 'running';
  const percent = useSyncExternalStore(folderScan.subscribe, folderScan.percent);
  if (!running) return null;
  return <View accessible accessibilityLabel={`${label} ${percent}%`} style={[styles.badge, { backgroundColor: colors.card, borderColor: colors.border }]}>
    <ProgressRing percent={percent} />
    <Text numberOfLines={1} style={[styles.label, { color: colors.text }]}>{label}</Text>
  </View>;
}

const styles = StyleSheet.create({
  badge: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8, paddingVertical: 4,
    borderRadius: 10, borderWidth: StyleSheet.hairlineWidth },
  ring: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  arc: { borderRadius: 14, borderWidth: 2 },
  percent: { fontSize: 8, fontVariant: ['tabular-nums'] },
  label: { fontSize: 12 },
});
