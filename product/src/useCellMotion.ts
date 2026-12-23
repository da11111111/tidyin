import { useEffect, useLayoutEffect, useState } from 'react';
import { Animated, type LayoutChangeEvent } from 'react-native';

import { leaveDuration, type Reflow } from './reflow';

/** One entry of the list shrinking away, or sliding to its new place. */
export function useCellMotion({ reflow, id, index, columns, fading, reduceMotion }: {
  reflow: Reflow; id: string; index: number; columns: number; fading: boolean; reduceMotion: boolean;
}) {
  const [offset] = useState(() => new Animated.ValueXY());
  const [gone] = useState(() => new Animated.Value(0));
  useLayoutEffect(() => {
    const from = reflow.place(id, index, columns);
    if (!from || reduceMotion) return;
    offset.setValue(from);
    const slide = Animated.timing(offset, { toValue: { x: 0, y: 0 }, duration: 260, useNativeDriver: true });
    slide.start();
    return () => { slide.stop(); offset.setValue({ x: 0, y: 0 }); };
  }, [reflow, id, index, columns, reduceMotion, offset]);
  useEffect(() => {
    if (!fading) { gone.setValue(0); return; }
    const shrink = Animated.timing(gone, { toValue: 1, duration: leaveDuration, useNativeDriver: true });
    shrink.start();
    return () => shrink.stop();
  }, [fading, gone]);
  return {
    onLayout: (event: LayoutChangeEvent) => {
      reflow.measure(id, event.nativeEvent.layout.width, event.nativeEvent.layout.height);
    },
    transform: [...offset.getTranslateTransform(), { scale: gone.interpolate({ inputRange: [0, 1], outputRange: [1, 0.3] }) }],
    opacity: gone.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }),
  };
}
