export type MoveSelection = {
  rootId: string;
  path: readonly string[];
  name: string;
  expectedIdentity: string;
};

export function selectionPath(item: MoveSelection): string {
  return [...item.path, item.name].join('/');
}

export function buildMoveTargets(
  items: readonly MoveSelection[],
  destinationPath: readonly string[],
  renamed?: string,
) {
  if (items.length === 0 || (renamed !== undefined && items.length !== 1)) return null;
  const rootId = items[0].rootId;
  if (items.some((item) => item.rootId !== rootId)) return null;
  const sources = new Set(items.map(selectionPath));
  if (sources.size !== items.length) return null;
  const targets = new Set<string>();
  const result = [];
  for (const entry of items) {
    const name = renamed ?? entry.name;
    if (!name || name === '.' || name === '..' || /[\/\u0000]/.test(name)) return null;
    for (let length = 1; length <= entry.path.length; length++) {
      if (sources.has(entry.path.slice(0, length).join('/'))) return null;
    }
    const destination = [...destinationPath, name].join('/');
    if (sources.has(destination) || targets.has(destination)) return null;
    for (let length = 1; length <= destinationPath.length; length++) {
      if (sources.has(destinationPath.slice(0, length).join('/'))) return null;
    }
    targets.add(destination);
    result.push({ ...entry, source: selectionPath(entry), destination });
  }
  return result;
}
