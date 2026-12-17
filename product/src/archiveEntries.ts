type ArchiveEntry = {
  name: string;
  kind: 'file' | 'directory' | 'link' | 'other';
  bytes: number;
  encrypted?: boolean;
};

type PlannedEntry = {
  entry: ArchiveEntry;
  segments: string[];
};

type ExtractionPlan =
  | { status: 'ready'; entries: PlannedEntry[]; bytes: number }
  | { status: 'rejected'; reason: 'unsafe_path' | 'unsupported_entry' | 'encrypted' | 'collision' | 'capacity' };

export function archiveLeafName(name: string): boolean {
  if (!name || /[\/\\:\u0000-\u001f\u007f]/.test(name)) return false;
  const trimmed = name.trim();
  return trimmed !== '' && trimmed !== '.' && trimmed !== '..';
}

function outputKey(segment: string): string {
  return segment.normalize('NFC').toLowerCase();
}

type PlannedNode = { name: string; explicit: boolean; directories: Map<string, PlannedNode>; files: Set<string> };

function directory(name: string): PlannedNode {
  return { name, explicit: false, directories: new Map(), files: new Set() };
}

/** Validate the complete manifest before any output is created. The writer must still use
 * exclusive, no-follow operations with these segments inside its own staging directory.
 */
export function planExtraction(entries: Iterable<ArchiveEntry>, availableBytes: number): ExtractionPlan {
  if (!Number.isSafeInteger(availableBytes) || availableBytes < 0) return { status: 'rejected', reason: 'capacity' };
  const root = directory('');
  const planned: PlannedEntry[] = [];
  let bytes = 0;
  for (const entry of entries) {
    if (entry.encrypted) return { status: 'rejected', reason: 'encrypted' };
    if (entry.kind !== 'file' && entry.kind !== 'directory') return { status: 'rejected', reason: 'unsupported_entry' };
    const path = entry.kind === 'directory' && entry.name.endsWith('/') ? entry.name.slice(0, -1) : entry.name;
    const segments = path.split('/');
    if (!segments.every(archiveLeafName)) return { status: 'rejected', reason: 'unsafe_path' };
    if (!Number.isSafeInteger(entry.bytes) || entry.bytes < 0 || (entry.kind === 'directory' && entry.bytes !== 0)
        || !Number.isSafeInteger(bytes + entry.bytes) || bytes + entry.bytes > availableBytes) {
      return { status: 'rejected', reason: 'capacity' };
    }
    let parent = root;
    for (let index = 0; index < segments.length; index++) {
      const segment = segments[index];
      const key = outputKey(segment);
      const final = index === segments.length - 1;
      if (parent.files.has(key)) return { status: 'rejected', reason: 'collision' };
      let node = parent.directories.get(key);
      if (final && entry.kind === 'file') {
        if (node) return { status: 'rejected', reason: 'collision' };
        parent.files.add(key);
        break;
      }
      if (node && (node.name !== segment || (final && node.explicit))) return { status: 'rejected', reason: 'collision' };
      if (!node) {
        node = directory(segment);
        parent.directories.set(key, node);
      }
      if (final) node.explicit = true;
      parent = node;
    }
    bytes += entry.bytes;
    planned.push({ entry, segments });
  }
  return { status: 'ready', entries: planned, bytes };
}
