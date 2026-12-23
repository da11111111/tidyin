import { useEffect, useState, type ReactNode } from 'react';
import { Animated, LayoutAnimation, StyleSheet, View } from 'react-native';

import { useAppear } from './useAppear';

const duration = 250;

/** A button's place in the row. It comes out from under the button to its right, and goes back
 * under it, while the row beside it takes or gives back the room.
 * Both movements run off the JavaScript thread, which is busy while a folder opens. */
export function SlidingSlot({ shown, width, reduceMotion, children }: {
  shown: boolean; width: number; reduceMotion: boolean; children: ReactNode;
}) {
  const { mounted, progress } = useAppear(shown, reduceMotion, duration, duration);
  const [room, setRoom] = useState(shown);
  useEffect(() => {
    if (room === shown) return;
    // In the frame after, so that only this change of width is animated and nothing else in the commit.
    const frame = requestAnimationFrame(() => {
      if (!reduceMotion) LayoutAnimation.configureNext({ duration, update: { type: LayoutAnimation.Types.easeInEaseOut } });
      setRoom(shown);
    });
    return () => cancelAnimationFrame(frame);
  }, [reduceMotion, room, shown]);
  if (!mounted) return null;
  return <View pointerEvents={shown ? 'auto' : 'none'} accessibilityElementsHidden={!shown}
    style={[styles.slot, { width: room ? width : 0 }]}>
    {/* Keeps its own width, so it travels instead of being squeezed. */}
    <Animated.View style={{ width, opacity: progress,
      transform: [{ translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [width, 0] }) }] }}>
      {children}
    </Animated.View>
  </View>;
}

const styles = StyleSheet.create({ slot: { overflow: 'hidden' } });
