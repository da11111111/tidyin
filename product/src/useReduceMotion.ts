import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

import { reportException } from './diagnostics';

export function useReduceMotion() {
  const [reduced, setReduced] = useState(true);
  useEffect(() => {
    let active = true;
    let changed = false;
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (value) => {
      changed = true;
      if (active) setReduced(value);
    });
    void AccessibilityInfo.isReduceMotionEnabled().then((value) => {
      if (active && !changed) setReduced(value);
    }).catch((error) => { reportException('useReduceMotion', 'readPreference', error); });
    return () => { active = false; subscription.remove(); };
  }, []);
  return reduced;
}
