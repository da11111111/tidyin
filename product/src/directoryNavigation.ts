export type DirectoryPath = readonly string[];
export type DirectoryHistory = readonly DirectoryPath[];

export function currentDirectoryName(rootLabel: string, path: DirectoryPath): string {
  return path.at(-1) ?? rootLabel;
}

export function sameDirectory(a: DirectoryPath, b: DirectoryPath): boolean {
  return a.length === b.length && a.every((part, index) => part === b[index]);
}

export function recordDirectoryVisit(
  previous: DirectoryPath, next: DirectoryPath, forward: DirectoryHistory,
): DirectoryHistory {
  if (sameDirectory(previous, next)) return forward;
  if (next.length === previous.length - 1 && next.every((part, index) => part === previous[index])) {
    return [...forward, previous];
  }
  const last = forward.at(-1);
  if (last && sameDirectory(last, next)) return forward.slice(0, -1);
  return [];
}

export function directorySwipeTarget(
  path: DirectoryPath, direction: 'right' | 'left', forward: DirectoryHistory, hasLastMedia: boolean,
): { type: 'directory'; path: DirectoryPath } | { type: 'lastMedia' } | null {
  if (direction === 'right') {
    return path.length ? { type: 'directory', path: path.slice(0, -1) } : hasLastMedia ? { type: 'lastMedia' } : null;
  }
  const next = forward.at(-1);
  return next ? { type: 'directory', path: next } : null;
}

/** Whether a released drag goes through: far enough, or flicked the same way. */
export function swipeCommits(translationX: number, velocityX: number, width: number) {
  const distance = Math.abs(translationX);
  const flicked = Math.abs(velocityX) > 600 && Math.sign(velocityX) === Math.sign(translationX);
  return distance > width * 0.35 || (flicked && distance > 24);
}
