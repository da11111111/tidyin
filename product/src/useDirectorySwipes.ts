import { useMemo } from 'react';
import { PanResponder } from 'react-native';

export function useDirectorySwipes(enabled: boolean, width: number, onSwipe: (direction: 'left' | 'right') => void) {
  return useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, gesture) => enabled
      && gesture.numberActiveTouches === 1 && gesture.x0 > 24 && gesture.x0 < width - 24
      && Math.abs(gesture.dx) > 12 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.25,
    onPanResponderRelease: (_, gesture) => {
      if (!enabled || gesture.numberActiveTouches > 1 || Math.abs(gesture.dx) < 55
        || Math.abs(gesture.dx) <= Math.abs(gesture.dy) * 1.25) return;
      onSwipe(gesture.dx > 0 ? 'right' : 'left');
    },
    // Keep horizontal navigation once the parent has claimed the gesture.
    // Returning true unconditionally lets the nested FlatList terminate it.
    onPanResponderTerminationRequest: (_, gesture) =>
      Math.abs(gesture.dx) <= Math.abs(gesture.dy) * 1.25,
  }).panHandlers, [enabled, width, onSwipe]);
}
