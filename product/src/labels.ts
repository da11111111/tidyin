import { useMemo } from 'react';

import { useLanguage } from './language';
import { labelsFor } from './localization';

export function useLabels() {
  const { language } = useLanguage();
  return useMemo(() => labelsFor(language), [language]);
}
