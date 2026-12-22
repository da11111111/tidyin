import { memo, useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, type ColorValue } from 'react-native';
import { ScreenStack, ScreenStackItem } from 'react-native-screens';

// A covered folder keeps what it last drew, so going back to it builds nothing.
const Kept = memo(function Kept({ children }: { active: boolean; children: ReactNode }) {
  return <>{children}</>;
}, (_, next) => !next.active);

/** One native screen per folder level, so iOS itself moves between them and swipes back.
 * Only the top one is live; the screen's state stays with its single owner. */
export function FolderStack({ root, path, nativeBack, background, render, onBack }: {
  root: string; path: readonly string[];
  /** Whether "back" from here means the parent folder, which the native swipe can do. */
  nativeBack: boolean; background: ColorValue; render: () => ReactNode; onBack: () => void;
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
      onDismissed={() => { if (key === top) { setDismissed(key); onBack(); } }}>
      <Kept active={key === top}>{key === top ? render() : null}</Kept>
    </ScreenStackItem>)}
  </ScreenStack>;
}

const styles = StyleSheet.create({ stack: { flex: 1 } });
