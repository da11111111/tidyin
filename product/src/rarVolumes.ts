import { archiveLeafName } from './archiveEntries.ts';

type RarVolume = {
  name: string;
  // Supplied by the reader after inspecting the archive, independently of the name.
  header: 'standalone' | 'first' | 'continuation' | 'unreadable';
};

type NumberedVolume = {
  family: string;
  volume: number;
  padding: number;
  digits?: string;
  fileName: (volume: number, padding: number) => string;
};

type RarGroup =
  | { status: 'ready'; first: string; volumes: string[] }
  | { status: 'missing'; names: Iterable<string> }
  | { status: 'unreadable' };

function numberVolume({ name, header }: RarVolume): NumberedVolume | undefined {
  const match = /^(.*?)(\.(?:part)?)(\d+)(\.rar)$/i.exec(name);
  if (match && (header !== 'first' || Number(match[3]) === 1)) {
    const [, base, marker, digits, extension] = match;
    const volume = Number(digits);
    if (!base || !Number.isSafeInteger(volume) || volume < 1) return undefined;
    const width = digits.startsWith('0') ? digits.length : 0;
    return {
      family: JSON.stringify([base, marker.toLowerCase()]),
      volume,
      padding: width,
      digits,
      fileName: (part, padding) => base + marker + String(part).padStart(padding, '0') + extension,
    };
  }
  const legacy = /^(.*)\.([r-z])(\d\d)$/i.exec(name);
  const first = /^(.*)\.rar$/i.exec(name);
  const base = legacy?.[1] ?? first?.[1];
  if (!base) return undefined;
  const volume = legacy ? 1 + (legacy[2].toLowerCase().charCodeAt(0) - 114) * 100 + Number(legacy[3]) : 0;
  return {
    family: JSON.stringify([base, 'legacy']),
    volume: volume + 1,
    padding: 0,
    fileName: (part) => part === 1 ? base + '.rar'
      : base + '.' + String.fromCharCode(114 + Math.floor((part - 2) / 100)) + String((part - 2) % 100).padStart(2, '0'),
  };
}

const seriesName = (name: string) => name.replace(/(\.(part)?\d+)?\.(rar|[r-z]\d\d)$/i, '');

/** Whether two files can be parts of one set, judged by name alone, so no other file needs opening. */
export function sameRarSeries(selected: string, other: string) {
  return seriesName(selected) === seriesName(other);
}

/** Plan the known volumes in the selected file's directory. The extractor also checks
 * any subsequent volume names requested by UnRAR.
 */
export function planRarGroup(selected: RarVolume, siblings: readonly RarVolume[]): RarGroup {
  if (!archiveLeafName(selected.name) || selected.header === 'unreadable') return { status: 'unreadable' };
  if (selected.header === 'standalone') {
    return { status: 'ready', first: selected.name, volumes: [selected.name] };
  }
  const series = numberVolume(selected);
  if (!series) return { status: 'unreadable' };
  const { fileName } = series;
  const candidates = [...siblings, selected].flatMap((candidate) => {
    if (!archiveLeafName(candidate.name) || candidate.header === 'standalone') return [];
    const part = numberVolume(candidate);
    return part?.family === series.family ? [{ candidate, part }] : [];
  });
  const paddingChoices = new Set(candidates.filter(({ part }) => part.volume === 1
    && (series.digits === undefined || series.digits === String(series.volume).padStart(part.padding, '0')))
    .map(({ part }) => part.padding));
  if (!series.padding && paddingChoices.size > 1) return { status: 'unreadable' };
  const padding = series.padding || paddingChoices.values().next().value || 0;
  const known = new Map<number, RarVolume>();
  for (const { candidate, part } of candidates) {
    if (part.digits !== undefined && part.digits !== String(part.volume).padStart(padding, '0')) continue;
    if (known.has(part.volume) && known.get(part.volume)?.name !== candidate.name) return { status: 'unreadable' };
    known.set(part.volume, candidate);
  }
  const gaps: { start: number; end: number }[] = [];
  const volumes: string[] = [];
  let expected = 1;
  for (const [part, candidate] of [...known].sort(([a], [b]) => a - b)) {
    if (candidate.header !== (part === 1 ? 'first' : 'continuation')) return { status: 'unreadable' };
    if (part > expected) gaps.push({ start: expected, end: part - 1 });
    volumes.push(candidate.name);
    expected = part + 1;
  }
  if (gaps.length === 0) return { status: 'ready', first: volumes[0], volumes };
  return {
    status: 'missing',
    names: {
      *[Symbol.iterator]() {
        for (const { start, end } of gaps) {
          for (let part = start; part <= end; part++) yield fileName(part, padding);
        }
      },
    },
  };
}
