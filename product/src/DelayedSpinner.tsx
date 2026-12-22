import { useEffect, useState } from 'react';
import { ActivityIndicator } from 'react-native';

/** Says "still reading" only when it takes longer than the move to the folder. */
export function DelayedSpinner({ delay = 500 }: { delay?: number }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), delay);
    return () => clearTimeout(timer);
  }, [delay]);
  return shown ? <ActivityIndicator /> : null;
}
