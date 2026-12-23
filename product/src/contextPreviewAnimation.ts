import { Animated, Easing } from 'react-native';

import { beginLibraryInterval } from './libraryInteractionTrace';
import type { ContextPreviewPlacement } from './contextMenuLayout';

// A single native progress value drives the preview and the shade together.
export function createContextPreviewAnimation() {
  const progress = new Animated.Value(0);
  const scaleDelta = new Animated.Value(0);
  const xDelta = new Animated.Value(0);
  const yDelta = new Animated.Value(0);
  return {
    progress, scaleDelta, xDelta, yDelta,
    scale: Animated.add(1, Animated.multiply(progress, scaleDelta)),
    x: Animated.multiply(progress, xDelta),
    y: Animated.multiply(progress, yDelta),
  };
}

export type ContextPreviewAnimation = ReturnType<typeof createContextPreviewAnimation>;

export function setContextPreviewDestination(values: ContextPreviewAnimation, placement: ContextPreviewPlacement) {
  values.scaleDelta.setValue(placement.scale - 1);
  values.xDelta.setValue(placement.translateX);
  values.yDelta.setValue(placement.translateY);
}

export function animateContextPreview(values: ContextPreviewAnimation, toValue: 0 | 1, duration: number,
  reduceMotion: boolean, complete?: () => void) {
  const end = beginLibraryInterval(toValue ? 'previewStart' : 'previewClose', { value: toValue });
  if (reduceMotion || duration <= 0) {
    values.progress.setValue(toValue);
    end(true);
    complete?.();
    return;
  }
  Animated.timing(values.progress, { toValue, // Opening moves at once and settles; closing eases both ways.
    duration, easing: toValue ? Easing.out(Easing.cubic) : Easing.inOut(Easing.cubic), useNativeDriver: true })
    .start(({ finished }) => { end(finished); if (finished) complete?.(); });
}
