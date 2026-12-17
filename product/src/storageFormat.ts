import type { Language } from './localization.ts';

export function formatBytes(bytes: number, language: Language) {
  if (!Number.isFinite(bytes) || bytes < 0) throw new RangeError('Invalid byte count');
  const units = ['B', 'MB', 'GB'] as const;
  const index = bytes >= 1_000_000_000 ? 2 : bytes >= 1_000_000 ? 1 : 0;
  const divisor = [1, 1_000_000, 1_000_000_000][index];
  return new Intl.NumberFormat(language, { maximumFractionDigits: index ? 1 : 0 }).format(bytes / divisor) + ' ' + units[index];
}
