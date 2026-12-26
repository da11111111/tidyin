import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Animated, Easing } from 'react-native';

import {
  CARD_HEIGHT, CARD_WIDTH, CLOSE_HOLD, CORNER_START, EXPAND_MS, HOLD, MARK_CENTER,
  SHRINK_FOLLOW_START, SHRINK_MS, VERTICAL_START,
} from './statusCardMotion';

/** Motion of the small header card only; the detail panel has its own motion. */
export function useStatusCardMotion(present: boolean, markSize: number, onHidden: () => void) {
  const hidden = useRef(onHidden);
  useLayoutEffect(() => { hidden.current = onHidden; }, [onHidden]);
  const [values] = useState(() => ({
    stage: new Animated.Value(0), markScale: new Animated.Value(0),
    left: new Animated.Value(0), right: new Animated.Value(0), vertical: new Animated.Value(0),
    corner: new Animated.Value(0), reveal: new Animated.Value(0),
  }));
  useEffect(() => {
    // Layout stays on the JS driver. Independent values also preserve the current shape on reversal.
    const to = (value: Animated.Value, toValue: number, duration: number) =>
      Animated.timing(value, { toValue, duration, easing: Easing.out(Easing.cubic), useNativeDriver: false });
    const after = (delay: number, animation: Animated.CompositeAnimation) =>
      Animated.sequence([Animated.delay(delay), animation]);
    const followDelay = SHRINK_MS * SHRINK_FOLLOW_START;
    const shrink = () => Animated.sequence([
      Animated.parallel([
        to(values.right, 0, SHRINK_MS),
        after(followDelay, Animated.parallel([
          to(values.left, 0, SHRINK_MS - followDelay),
          to(values.vertical, 0, SHRINK_MS - followDelay),
          to(values.corner, 0, SHRINK_MS - followDelay),
        ])),
      ]),
      // Keep drawing the frame all the way to the circle, then hide it without fading.
      to(values.reveal, 0, 0),
    ]);
    const expand = () => Animated.parallel([
      to(values.left, 1, EXPAND_MS), to(values.right, 1, EXPAND_MS), to(values.reveal, 1, EXPAND_MS),
      after(EXPAND_MS * VERTICAL_START, to(values.vertical, 1, EXPAND_MS * (1 - VERTICAL_START))),
      after(EXPAND_MS * CORNER_START, to(values.corner, 1, EXPAND_MS * (1 - CORNER_START))),
    ]);
    // stage remains solely the original label timing, independent of the new frame curves.
    const animation = Animated.sequence(present
      ? [Animated.parallel([to(values.markScale, 1, 200), to(values.stage, 1, 200), shrink()]),
        Animated.delay(HOLD), Animated.parallel([expand(), to(values.stage, 2, EXPAND_MS)])]
      : [Animated.parallel([shrink(), to(values.stage, 1, SHRINK_MS), to(values.markScale, 1, SHRINK_MS)]),
        Animated.delay(CLOSE_HOLD), to(values.markScale, 1.12, 30), to(values.markScale, 0, 120)]);
    let active = true;
    animation.start(({ finished }) => { if (active && finished && !present) hidden.current(); });
    return () => { active = false; animation.stop(); };
  }, [present, values]);
  const between = (value: Animated.Value, from: number, to: number) =>
    value.interpolate({ inputRange: [0, 1], outputRange: [from, to] });
  const left = between(values.left, MARK_CENTER - markSize / 2, 0);
  const right = between(values.right, MARK_CENTER + markSize / 2, CARD_WIDTH);
  const height = between(values.vertical, markSize, CARD_HEIGHT);
  const halfHeight = Animated.divide(height, 2);
  // Capsule until 60%, then blend its live radius toward 10. On shrink, never exceed half-height.
  const cornerInset = Animated.multiply(Animated.subtract(halfHeight, 10), values.corner)
    .interpolate({ inputRange: [-CARD_HEIGHT, 0, CARD_HEIGHT], outputRange: [0, 0, CARD_HEIGHT], extrapolate: 'clamp' });
  return {
    frame: {
      left, top: between(values.vertical, (CARD_HEIGHT - markSize) / 2, 0),
      width: Animated.subtract(right, left), height, borderRadius: Animated.subtract(halfHeight, cornerInset),
      opacity: values.reveal.interpolate({ inputRange: [0, 0.00000001, 1], outputRange: [0, 1, 1], extrapolate: 'clamp' }),
    },
    markScale: values.markScale,
    labelOpacity: values.stage.interpolate({ inputRange: [0, 1.4, 2], outputRange: [0, 0, 1] }),
  };
}
