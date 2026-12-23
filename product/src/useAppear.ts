import { useEffect, useState } from 'react';
import { Animated, Easing } from 'react-native';

/** Something that comes and goes: it stays on screen until its way out has played.
 * progress runs from 0 (gone) to 1 (there). */
export function useAppear(open: boolean, reduceMotion: boolean, inMs: number, outMs: number,
  { bounce = false, native = true }: { bounce?: boolean; native?: boolean } = {}) {
  const [progress] = useState(() => new Animated.Value(open ? 1 : 0));
  const [lingering, setLingering] = useState(open);
  if (open && !lingering) setLingering(true);
  useEffect(() => {
    const animation = Animated.timing(progress, {
      toValue: open ? 1 : 0,
      duration: reduceMotion ? 0 : open ? inMs : outMs,
      easing: !open ? Easing.in(Easing.quad) : bounce ? Easing.bezier(0.3, 1.5, 0.6, 1) : Easing.bezier(0.2, 0.8, 0.2, 1),
      useNativeDriver: native,
    });
    animation.start(({ finished }) => { if (finished && !open) setLingering(false); });
    return () => animation.stop();
  }, [open, reduceMotion, inMs, outMs, bounce, native, progress]);
  return { mounted: open || lingering, progress };
}
