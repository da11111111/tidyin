import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Animated, Easing } from 'react-native';

import { swipeCommits } from './directoryNavigation.ts';

export type SwipeDirection = 'left' | 'right';
export type FolderPeek<Item> = { key: string; direction: SwipeDirection; path: readonly string[]; files: readonly Item[]; offset: number };

/** Moves the folder under the finger, with the folder it leads to drawn beside it.
 * That folder is drawn from what was last shown there; without it nothing moves and
 * the swipe behaves as a plain one. */
export function useSwipeSlide<Item>({ root, path, files, ready, width, reduceMotion, targetOf, commit }: {
  root: string; path: readonly string[]; files: readonly Item[]; ready: boolean; width: number; reduceMotion: boolean;
  targetOf: (direction: SwipeDirection) => readonly string[] | null;
  commit: (direction: SwipeDirection) => void;
}) {
  const [x] = useState(() => new Animated.Value(0));
  const [peek, setPeek] = useState<FolderPeek<Item> | null>(null);
  const shown = useRef<FolderPeek<Item> | null>(null);
  const seen = useRef(new Map<string, { files: readonly Item[]; offset: number }>());
  const settling = useRef(false);
  const arriving = useRef<string | null>(null);
  const fallback = useRef<ReturnType<typeof setTimeout>>(undefined);
  const keyOf = useCallback((segments: readonly string[]) => JSON.stringify([root, segments]), [root]);
  const key = keyOf(path);

  useEffect(() => {
    if (ready) seen.current.set(key, { files, offset: seen.current.get(key)?.offset ?? 0 });
  }, [key, files, ready]);
  const rememberOffset = useCallback((segments: readonly string[], offset: number) => {
    const entry = seen.current.get(keyOf(segments));
    if (entry) entry.offset = offset;
  }, [keyOf]);

  const rest = useCallback(() => {
    clearTimeout(fallback.current);
    arriving.current = null;
    settling.current = false;
    shown.current = null;
    x.setValue(0);
    setPeek(null);
  }, [x]);
  useEffect(() => () => clearTimeout(fallback.current), []);
  // Keep the drawn folder in place until the real list has had a frame to appear.
  useEffect(() => {
    if (!ready || arriving.current !== key) return;
    let second = 0;
    const first = requestAnimationFrame(() => { second = requestAnimationFrame(rest); });
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); };
  }, [key, ready, rest]);

  // Opening a folder any other way (a tap) brings it in from the right, over the one left.
  const last = useRef({ key, path });
  useLayoutEffect(() => {
    const previous = last.current;
    last.current = { key, path };
    if (previous.key === key || settling.current || reduceMotion || path.length <= previous.path.length
        || !previous.path.every((part, index) => path[index] === part) || keyOf(previous.path) !== previous.key) return;
    const entry = seen.current.get(previous.key);
    if (!entry) return;
    const under: FolderPeek<Item> = { key: previous.key, direction: 'right', path: previous.path, ...entry };
    shown.current = under;
    settling.current = true;
    x.setValue(width);
    setPeek(under);
    Animated.timing(x, { toValue: 0, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start(rest);
  }, [key, keyOf, path, reduceMotion, rest, width, x]);

  const show = useCallback((direction: SwipeDirection) => {
    if (shown.current?.direction === direction) return shown.current;
    const target = reduceMotion ? null : targetOf(direction);
    const entry = target && seen.current.get(keyOf(target));
    const next = target && entry ? { key: keyOf(target), direction, path: target, ...entry } : null;
    shown.current = next;
    setPeek(next);
    return next;
  }, [keyOf, reduceMotion, targetOf]);

  const slide = useCallback((toValue: number, done: () => void) => {
    settling.current = true;
    Animated.timing(x, { toValue, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start(done);
  }, [x]);

  const finish = useCallback((next: FolderPeek<Item>) => {
    slide(next.direction === 'right' ? width : -width, () => {
      arriving.current = next.key;
      // A refused or failed load must not leave the folder off screen.
      fallback.current = setTimeout(rest, 1500);
      commit(next.direction);
    });
  }, [commit, rest, slide, width]);

  const drag = useCallback((translationX: number) => {
    if (settling.current || !translationX) return;
    x.setValue(show(translationX > 0 ? 'right' : 'left') ? translationX : 0);
  }, [show, x]);

  const release = useCallback((translationX: number, velocityX: number, canceled: boolean) => {
    if (settling.current) return;
    const direction = translationX > 0 ? 'right' : 'left';
    const next = shown.current?.direction === direction ? shown.current : null;
    if (!next) {
      rest();
      if (!canceled && Math.abs(translationX) >= 55) commit(direction);
      return;
    }
    if (!canceled && swipeCommits(translationX, velocityX, width)) finish(next);
    else slide(0, rest);
  }, [commit, finish, rest, slide, width]);

  /** The same movement for the back button. */
  const back = useCallback(() => {
    if (settling.current) return;
    const next = show('right');
    if (next) finish(next); else commit('right');
  }, [commit, finish, show]);

  return { x, peek, drag, release, back, rememberOffset };
}
