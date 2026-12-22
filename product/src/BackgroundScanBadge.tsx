import { useEffect, useState, useSyncExternalStore } from 'react';
import { Animated, Easing, PlatformColor, StyleSheet, Text, View } from 'react-native';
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

export function BackgroundScanBadge({ label, doneLabel }: { label: string; doneLabel: string }) {
  const { colors } = useTheme();
  const state = useFolderScanState();
  const percent = useSyncExternalStore(folderScan.subscribe, folderScan.percent);
  if (state !== 'running' && state !== 'done') return null;
  const done = state === 'done';
  return <View accessible accessibilityLabel={done ? doneLabel : `${label} ${percent}%`} style={[styles.badge, { backgroundColor: colors.card, borderColor: colors.border }]}>
    {/* The running contents stay laid out so the card keeps its size when done. */}
    <View style={[styles.content, done && styles.hidden]}>
      <ProgressRing percent={percent} />
      <Text numberOfLines={1} style={[styles.label, { color: colors.text }]}>{label}</Text>
    </View>
    {/* The dot sits where the ring was; the label moves left to stay next to it. */}
    {done && <View style={[styles.content, styles.doneContent]}>
      <View style={styles.ring}><View style={styles.dot} /></View>
      <Text numberOfLines={1} style={[styles.label, styles.doneLabel, { color: colors.text }]}>{doneLabel}</Text>
    </View>}
  </View>;
}

const styles = StyleSheet.create({
  content: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  // Same padding as the badge, so both states start at the same point.
  doneContent: { position: 'absolute', left: 8, top: 4 },
  // The 12pt dot leaves 8pt of the 28pt ring box empty on each side.
  doneLabel: { marginLeft: -5 },
  hidden: { opacity: 0 },
  badge: { paddingHorizontal: 8, paddingVertical: 4,
    borderRadius: 10, borderWidth: StyleSheet.hairlineWidth },
  ring: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  arc: { borderRadius: 14, borderWidth: 2 },
  dot: { width: 12, height: 12, borderRadius: 6, backgroundColor: PlatformColor('systemGreen') },
  percent: { fontSize: 8, fontVariant: ['tabular-nums'] },
  label: { fontSize: 12 },
});
