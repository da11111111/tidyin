import { useIsFocused } from 'expo-router';
import { useTheme } from 'expo-router/react-navigation';
import { useEffect, useState } from 'react';
import { Animated, Easing, Image, Pressable, StyleSheet, Text } from 'react-native';

/** The one button of the first screen. It springs in, gives under the finger, and floats while
 * nothing is happening. The float stops when the screen is left, so it costs nothing elsewhere. */
export function StartButton({ reduceMotion, onPress }: { reduceMotion: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  const [shown] = useState(() => new Animated.Value(reduceMotion ? 1 : 0));
  const [pressed] = useState(() => new Animated.Value(1));
  useEffect(() => {
    if (reduceMotion) { shown.setValue(1); return undefined; }
    const entry = Animated.spring(shown, { toValue: 1, friction: 5, tension: 60, delay: 120, useNativeDriver: true });
    entry.start();
    return () => entry.stop();
  }, [reduceMotion, shown]);
  const [float] = useState(() => new Animated.Value(0));
  const focused = useIsFocused();
  useEffect(() => {
    if (reduceMotion || !focused) return undefined;
    const step = (toValue: number) => Animated.timing(float,
      { toValue, duration: 1400, easing: Easing.inOut(Easing.sin), useNativeDriver: true });
    const idle = Animated.loop(Animated.sequence([step(1), step(0)]));
    idle.start();
    return () => { idle.stop(); float.setValue(0); };
  }, [reduceMotion, focused, float]);
  const give = (toValue: number) => {
    if (!reduceMotion) Animated.spring(pressed, { toValue, speed: 40, bounciness: 8, useNativeDriver: true }).start();
  };
  return <Animated.View style={{ opacity: shown.interpolate({ inputRange: [0, 1], outputRange: [0, 1], extrapolate: 'clamp' }),
    transform: [{ scale: shown.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }, { scale: pressed },
      { translateY: float.interpolate({ inputRange: [0, 1], outputRange: [0, -10] }) }] }}>
    <Pressable accessibilityRole="button" accessibilityLabel="Let's tidyin" testID="library.start" onPress={onPress}
      onPressIn={() => give(0.93)} onPressOut={() => give(1)} style={[styles.button, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <Text style={[styles.label, { color: colors.text }]}>Let&apos;s</Text>
      <Image source={require('../assets/icon.png')} style={styles.icon} />
    </Pressable>
  </Animated.View>;
}

const styles = StyleSheet.create({
  button: { minWidth: 140, minHeight: 140, padding: 16, borderRadius: 30, borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center', justifyContent: 'center', gap: 12 },
  icon: { width: 88, height: 88, borderRadius: 20 },
  label: { fontSize: 22, fontWeight: '700' },
});
