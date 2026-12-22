import { memo, useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, type ColorValue } from 'react-native';
import { ScreenStack, ScreenStackItem, useTransitionProgress } from 'react-native-screens';

import type { ScreenMotion } from './DirectoryTitle';

// A covered folder keeps what it last drew, so going back to it builds nothing.
const Kept = memo(function Kept({ children }: { active: boolean; children: ReactNode }) {
  return <>{children}</>;
}, (_, next) => !next.active);

/** Hands the top screen's movement to whatever sits outside it. */
function Motion({ id, onMotion }: { id: string; onMotion: (motion: ScreenMotion) => void }) {
  const { progress, closing } = useTransitionProgress();
  useEffect(() => { onMotion({ key: id, progress, closing }); }, [id, onMotion, progress, closing]);
  return null;
}

/** One native screen per folder level, so iOS itself moves between them and swipes back.
 * Only the top one is live; the screen's state stays with its single owner. */
export function FolderStack({ root, path, nativeBack, background, render, onBack, onMotion, onSwiped, onLeaving }: {
  root: string; path: readonly string[];
  /** Whether "back" from here means the parent folder, which the native swipe can do. */
  nativeBack: boolean; background: ColorValue; render: () => ReactNode; onBack: () => void;
  onMotion: (motion: ScreenMotion) => void; onSwiped: (path: string) => void;
  /** iOS has started taking the top folder away, or has put it back. */
  onLeaving: (path: string | null) => void;
}) {
  const keys = [...path.map((_, depth) => path.slice(0, depth)), path].map((part) => JSON.stringify([root, part]));
  const top = keys[keys.length - 1];
  // A screen iOS has already swiped away, until the folder itself has followed.
  const [dismissed, setDismissed] = useState<string | null>(null);
  if (dismissed !== null && dismissed !== top) setDismissed(null);
  useEffect(() => {
    if (dismissed === null) return;
    // The load was refused: bring the folder back rather than leave a stale one showing.
    const timer = setTimeout(() => setDismissed(null), 3000);
    return () => clearTimeout(timer);
  }, [dismissed]);
  return <ScreenStack style={styles.stack}>
    {keys.filter((key) => key !== dismissed).map((key) => <ScreenStackItem key={key} screenId={key}
      headerConfig={{ hidden: true }} style={StyleSheet.absoluteFill} contentStyle={[styles.stack, { backgroundColor: background }]}
      gestureEnabled={nativeBack && key === top} fullScreenSwipeEnabled={nativeBack && key === top}
      onWillDisappear={() => { if (key === top) onLeaving(JSON.stringify((JSON.parse(key) as [string, string[]])[1])); }}
      onWillAppear={() => { if (key === top) onLeaving(null); }}
      onDismissed={() => {
        if (key !== top) return;
        onSwiped(JSON.stringify((JSON.parse(key) as [string, string[]])[1]));
        setDismissed(key);
        onBack();
      }}>
      <Kept active={key === top}>{key === top ? render() : null}</Kept>
      {key === top && <Motion id={JSON.stringify((JSON.parse(key) as [string, string[]])[1])} onMotion={onMotion} />}
    </ScreenStackItem>)}
  </ScreenStack>;
}

const styles = StyleSheet.create({ stack: { flex: 1 } });
