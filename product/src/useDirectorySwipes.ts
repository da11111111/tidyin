import { usePanGesture } from 'react-native-gesture-handler';

export function useDirectorySwipes(
  enabled: boolean,
  onDrag: (translationX: number) => void,
  onRelease: (translationX: number, velocityX: number, canceled: boolean) => void,
) {
  return usePanGesture({
    enabled,
    runOnJS: true,
    maxPointers: 1,
    activeOffsetX: [-12, 12],
    failOffsetY: [-18, 18],
    onUpdate: (gesture) => onDrag(gesture.translationX),
    onDeactivate: (gesture) => onRelease(gesture.translationX, gesture.velocityX,
      gesture.canceled || Math.abs(gesture.translationX) <= Math.abs(gesture.translationY) * 1.25),
  });
}
