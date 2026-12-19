import { usePanGesture } from 'react-native-gesture-handler';

export function useDirectorySwipes(enabled: boolean, onSwipe: (direction: 'left' | 'right') => void) {
  return usePanGesture({
    enabled,
    runOnJS: true,
    maxPointers: 1,
    activeOffsetX: [-12, 12],
    failOffsetY: [-18, 18],
    onDeactivate: (gesture) => {
      if (gesture.canceled || Math.abs(gesture.translationX) < 55
        || Math.abs(gesture.translationX) <= Math.abs(gesture.translationY) * 1.25) return;
      onSwipe(gesture.translationX > 0 ? 'right' : 'left');
    },
  });
}
