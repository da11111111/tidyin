import { useEffect, useRef, useState } from 'react';
import { Animated, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';

import { rowLift, withinList } from './hideOnScroll';

/** A row laid over the top of a list that leaves and returns with the finger. `list` names what is
 * listed: another one starts with the row shown, as does `held`. */
export function useHideOnScroll(list: string, held: boolean) {
  const [height, setHeight] = useState(58);
  const [translateY] = useState(() => new Animated.Value(0));
  const place = useRef({ lift: 0, offset: 0, dragged: false });
  useEffect(() => {
    place.current = { lift: 0, offset: 0, dragged: false };
    translateY.setValue(0);
  }, [list, translateY]);
  // Selecting brings the row back where the list is: the offset stays, so the next move counts from it.
  useEffect(() => {
    if (!held) return;
    place.current.lift = 0;
    translateY.setValue(0);
  }, [held, translateY]);
  return {
    height, translateY,
    onLayout: (event: LayoutChangeEvent) => setHeight(event.nativeEvent.layout.height),
    // Positions restored or set by the app leave the row alone.
    onDrag: () => { place.current.dragged = true; },
    onScroll: ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
      const offset = withinList({ offset: nativeEvent.contentOffset.y,
        content: nativeEvent.contentSize.height, viewport: nativeEvent.layoutMeasurement.height });
      const at = place.current;
      if (at.dragged && !held) {
        at.lift = rowLift(at.lift, offset - at.offset, offset, height);
        translateY.setValue(-at.lift);
      }
      at.offset = offset;
    },
  };
}
