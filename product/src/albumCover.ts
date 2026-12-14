type CoverEntry = {
  id: string;
  name: string;
  kind: 'folder' | 'photo' | 'video' | 'archive' | 'other';
};

export function chooseAutomaticCover(
  folderId: string,
  children: (id: string) => readonly CoverEntry[],
): CoverEntry | undefined {
  const queue = [folderId];
  const seen = new Set(queue);
  for (let index = 0; index < queue.length; index++) {
    const contents = children(queue[index]);
    const explicit = contents.find(({ kind, name }) => kind === 'photo'
      && /^(cover|folder)(\.[^.]+)?$/i.test(name));
    if (explicit) return explicit;
    const photo = contents.find(({ kind }) => kind === 'photo');
    if (photo) return photo;
    const video = contents.find(({ kind }) => kind === 'video');
    if (video) return video;
    for (const child of contents) {
      if (child.kind === 'folder' && !seen.has(child.id)) {
        seen.add(child.id);
        queue.push(child.id);
      }
    }
  }
  return undefined;
}
