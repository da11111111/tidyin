import { useEffect, useState } from 'react';
import { Animated, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useTheme } from 'expo-router/react-navigation';

import { useLabels } from './labels';
import type { ConnectStep } from './rootFiles';
import { stepLabels } from './smbText';

/** `step` is set while a share is still being connected to; the counts belong to organizing. */
export type OptimizationProgress = { completed?: number; total?: number; step?: ConnectStep; server?: string };

const steps: readonly ConnectStep[] = ['connect', 'signin', 'read'];

export function FolderOptimizationModal({ progress, title, checking, cancelLabel, onCancel }: {
  progress: OptimizationProgress | null; title: string; checking: string; cancelLabel: string; onCancel?: () => void;
}) {
  const { colors } = useTheme();
  const text = useLabels();
  const step = progress?.step;
  // Each finished part fills a third; the bar keeps moving because a part has no length of its own.
  const done = step ? steps.indexOf(step) : 0;
  const [trackWidth, setTrackWidth] = useState(0);
  const [motion] = useState(() => new Animated.Value(0));
  const percent = progress?.total && progress.completed !== undefined
    ? Math.min(100, Math.floor(progress.completed * 100 / progress.total)) : null;
  const indeterminate = progress !== null && percent === null;
  useEffect(() => {
    if (!indeterminate || !trackWidth) return;
    const animation = Animated.loop(Animated.timing(motion, {
      toValue: 1, duration: 1100, useNativeDriver: true, isInteraction: false,
    }));
    animation.start();
    return () => { animation.stop(); motion.setValue(0); };
  }, [indeterminate, motion, trackWidth]);
  return <Modal transparent visible={progress !== null} animationType="fade" onRequestClose={() => onCancel?.()}>
    <View style={styles.backdrop}>
      <View accessibilityViewIsModal style={[styles.card, { backgroundColor: colors.card }]}>
        <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>{step ? text[stepLabels[step]] : title}</Text>
        {percent === null ? <>
          {step ? <Text style={{ color: colors.text }}>{progress?.server}</Text>
            : <Text style={{ color: colors.text }}>{checking}</Text>}
          <View onLayout={(event) => setTrackWidth(event.nativeEvent.layout.width)}
            accessibilityRole="progressbar" accessibilityValue={step ? { min: 0, max: 3, now: done } : undefined}
            style={[styles.track, { backgroundColor: colors.border }]}>
            {done > 0 && <View style={[styles.done, { width: `${done * 100 / 3}%`, backgroundColor: colors.primary }]} />}
            <Animated.View style={[styles.indeterminate, { backgroundColor: colors.primary,
              opacity: step ? 0.6 : 1, transform: [{ translateX: motion.interpolate({ inputRange: [0, 1], outputRange: [-trackWidth / 3, trackWidth] }) }],
            }]} />
          </View>
        </> : <>
          <Text style={{ color: colors.text }}>{percent}%</Text>
          <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: percent }}
            style={[styles.track, { backgroundColor: colors.border }]}>
            <View style={[styles.fill, { width: `${percent}%`, backgroundColor: colors.primary }]} />
          </View>
        </>}
        {onCancel && <Pressable accessibilityRole="button" onPress={onCancel} hitSlop={8}>
          <Text style={{ color: colors.primary }}>{cancelLabel}</Text>
        </Pressable>}
      </View>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.35)' },
  card: { width: '78%', maxWidth: 360, borderRadius: 18, padding: 20, gap: 12, alignItems: 'center' },
  title: { fontSize: 18, fontWeight: '600' },
  track: { width: '100%', height: 6, borderRadius: 3, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 3 },
  done: { position: 'absolute', left: 0, top: 0, bottom: 0 },
  indeterminate: { width: '33.333%', height: '100%', borderRadius: 3 },
});
