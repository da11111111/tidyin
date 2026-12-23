import { useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import { Animated, Easing, StyleSheet, View, type ColorValue } from 'react-native';

/** How far the top screen has moved while iOS is taking it away. */
export type ScreenMotion = { key: string; progress: Animated.Value; closing: Animated.Value };

const still = new Animated.Value(0);

type Title = { node: ReactNode; back: boolean; counts: ReactNode };

/** The folder name and its counts travel sideways with the list, inside a box that stays put.
 * It follows the finger during a swipe back, and slides on its own for every other move.
 * The back button stays in place, and fades with the name when the move leaves none. */
export function DirectoryTitle({ path, motion, swiped, onSettled, back, hasBack, cover, counts, children }: {
  path: readonly string[]; motion: ScreenMotion | null;
  /** The folder iOS has finished swiping away, while the path has not followed yet. */
  swiped: string | null; onSettled: () => void;
  back: ReactNode; hasBack: boolean;
  /** Behind the back button, so a passing name does not show through it. */
  cover: ColorValue;
  /** The folder's counts, under its name. */
  counts: ReactNode; children: ReactNode;
}) {
  const key = JSON.stringify(path);
  const [width, setWidth] = useState(0);
  const [entering] = useState(() => new Animated.Value(0));
  // What each folder's title looked like, to slide it out or bring it back.
  const [seen, setSeen] = useState<ReadonlyMap<string, Title>>(() => new Map());
  const [move, setMove] = useState<{ key: string; from: string | null; side: 1 | -1 }>({ key, from: null, side: 1 });
  const [arrived] = useState(() => new Animated.Value(1));
  if (move.key !== key) {
    const deeper = path.length > (JSON.parse(move.key) as string[]).length;
    // A finished swipe already brought the name here: sliding again would repeat it.
    setMove({ key, from: swiped === move.key ? null : move.key, side: deeper || swiped === move.key ? 1 : -1 });
  }

  useLayoutEffect(() => {
    if (move.from === null) return;
    entering.setValue(move.side);
    const animation = Animated.timing(entering, { toValue: 0, duration: 350,
      easing: Easing.out(Easing.cubic), useNativeDriver: true });
    animation.start(({ finished }) => { if (finished) setMove({ key: move.key, from: null, side: 1 }); });
    return () => animation.stop();
  }, [entering, move.from, move.key, move.side]);
  // Once the path has followed a swipe, there is nothing left to hold.
  useEffect(() => { if (swiped !== null && swiped !== key) onSettled(); }, [swiped, key, onSettled]);

  const current = motion?.key === key ? motion : null;
  // The swiped screen takes its movement with it, so the name is held where it arrived.
  const gone = swiped === key;
  useEffect(() => {
    if (!gone) return;
    // The move was refused and the folder comes back.
    const timer = setTimeout(onSettled, 3000);
    return () => clearTimeout(timer);
  }, [gone, onSettled]);

  const known = seen.get(key);
  if (move.from === null && (!known || known.node !== children || known.back !== hasBack || known.counts !== counts)) {
    setSeen(new Map(seen).set(key, { node: children, back: hasBack, counts }));
  }
  const other = seen.get(move.from ?? JSON.stringify(path.slice(0, -1)));
  const away = gone ? arrived : current ? Animated.multiply(current.progress, current.closing) : still;
  const at = Animated.add(entering, away);
  const x = (offset: number) => Animated.multiply(Animated.add(at, offset), width);
  const fade = (values: number[]) => at.interpolate({ inputRange: [-1, 0, 1], outputRange: values, extrapolate: 'clamp' });

  return <View style={styles.box} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
    <Animated.View style={[styles.layer, { transform: [{ translateX: x(0) }] }]}>
      {hasBack && <View style={styles.backSpace} />}
      <View style={styles.names}>{children}{counts}</View>
    </Animated.View>
    {other !== undefined && <Animated.View pointerEvents="none" accessibilityElementsHidden
      style={[StyleSheet.absoluteFill, styles.layer, { transform: [{ translateX: x(-move.side) }] }]}>
      {other.back && <View style={styles.backSpace} />}
      <View style={styles.names}>{other.node}{other.counts}</View>
    </Animated.View>}
    {/* Always animated: swapping the native-driven value for a plain number leaves it invisible. */}
    {(hasBack || other?.back) && <Animated.View pointerEvents={hasBack ? 'auto' : 'none'}
      style={[styles.back, { backgroundColor: cover },
        { opacity: fade(hasBack && other?.back !== false ? [1, 1, 1] : hasBack ? [0, 1, 0] : [1, 0, 1]) }]}>
      {back}
    </Animated.View>}
  </View>;
}

const styles = StyleSheet.create({
  box: { flex: 1, overflow: 'hidden', minHeight: 44, justifyContent: 'center' },
  layer: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  names: { flex: 1 },
  // The button's width and the row's gap, kept free for the button above.
  backSpace: { width: 44 },
  back: { position: 'absolute', left: 0, top: 0, bottom: 0, justifyContent: 'center' },
});
