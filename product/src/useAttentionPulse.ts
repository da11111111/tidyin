import { useEffect, useState } from 'react';
import { Animated } from 'react-native';

/** The list scrolls to the entry first. */
const startDelay = 600;

/** One soft pop that says "this one"; a fade instead when motion is reduced. */
export function useAttentionPulse(active: boolean, reduceMotion: boolean, peak: number) {
  const [value] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!active) return;
    const step = (toValue: number) => Animated.timing(value, { toValue, duration: 260, useNativeDriver: true });
    const pulse = Animated.sequence([Animated.delay(startDelay), step(1), step(0)]);
    pulse.start();
    return () => { pulse.stop(); value.setValue(0); };
  }, [active, value]);
  return reduceMotion
    ? { opacity: value.interpolate({ inputRange: [0, 1], outputRange: [1, 0.4] }) }
    : { transform: [{ scale: value.interpolate({ inputRange: [0, 1], outputRange: [1, peak] }) }] };
}
