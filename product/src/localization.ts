import catalog from './localization.generated.json' with { type: 'json' };

export const languages = ['ja', 'en'] as const;
export type Language = (typeof languages)[number];
export function languageFrom(value: unknown): Language | undefined {
  return languages.find((language) => language === value);
}

export function formatMessage(template: string, values: readonly number[]): string {
  let index = 0;
  return template.replace(/%%|%(?:(\d+)\$)?lld/g, (token, position: string | undefined) => {
    if (token === '%%') return '%';
    const value = values[position ? Number(position) - 1 : index++];
    if (value === undefined || !Number.isFinite(value)) throw new Error('Invalid localization argument');
    return String(Math.trunc(value));
  });
}

function pluralMessage(language: Language, key: 'itemCount' | 'trashDays' | 'trashHours', count: number) {
  const forms = (catalog.plurals[language] as Record<string, { one?: string; other: string }>)[key];
  const template = count === 1 && forms?.one ? forms.one : (forms?.other ?? catalog[language][key]);
  return formatMessage(template, [count]);
}

export function labelsFor(language: Language) {
  const strings = catalog[language];
  const format = (key: keyof typeof strings, ...values: number[]) => formatMessage(strings[key], values);
  return {
    ...strings,
    gridColumns: (columns: number) => format('gridColumns', columns),
    moveCount: (count: number) => format('moveCount', count),
    moveLocation: (place: string) => strings.moveLocation.replace('%@', () => place),
    itemCount: (count: number) => pluralMessage(language, 'itemCount', count),
    trashDays: (days: number) => pluralMessage(language, 'trashDays', days),
    trashHours: (hours: number) => pluralMessage(language, 'trashHours', hours),
    originalRemovalResult: (removed: number, total: number) =>
      format('originalRemovalResult', removed, total - removed),
    compressProgress: (percent: number) => format('compressProgress', percent),
    extractProgress: (percent: number) => format('extractProgress', percent),
    importProgress: (file: number, count: number, percent: number) => format('importProgress', file, count, percent),
    partialAddFailed: (count: number, failed: number) => format('partialAddFailed', count, failed),
    failureCount: (count: number) => format('failureCount', count),
    importResult: (saved: number, skipped: number, issues: number, cancelled: boolean) =>
      format(cancelled ? 'importResultCancelled' : 'importResult', saved, skipped, issues),
  };
}
