import { archiveLeafName } from './archiveEntries.ts';

export function extractionFolderName(
  firstVolume: string, format: 'zip' | 'rar', numbering: 'numbered' | 'legacy' | 'standalone', siblings: readonly string[],
) {
  if (!archiveLeafName(firstVolume)) return null;
  const extension = format === 'zip' ? /\.zip$/i : /\.rar$/i;
  if (!extension.test(firstVolume)) return null;
  let base = firstVolume.replace(extension, '');
  if (format === 'rar' && numbering === 'numbered') base = base.replace(/\.(?:part)?0*1$/i, '');
  if (!archiveLeafName(base)) return null;
  const normalize = (value: string) => value.normalize('NFC').toLowerCase();
  const used = new Set(siblings.map(normalize));
  if (!used.has(normalize(base))) return base;
  for (let suffix = 1; suffix <= used.size + 1; suffix++) {
    const candidate = `${base} (${suffix})`;
    if (!used.has(normalize(candidate))) return candidate;
  }
  return null;
}
