import { useMemo } from 'react';
import { Platform } from 'react-native';

import { useLanguage } from './language';
import { labelsFor } from './localization';

export function useLabels() {
  const { language } = useLanguage();
  return useMemo(() => {
    const labels = labelsFor(language);
    // "Face ID" is the iPhone's own name; other systems differ by device.
    return Platform.OS === 'ios' ? labels
      : { ...labels, biometric: labels.biometricOther, allowBiometric: labels.allowBiometricOther };
  }, [language]);
}
