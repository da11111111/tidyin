/** The name an imported or moved entry is saved under: its own, or with the next number when that is taken.
 * Null when what is there cannot be read. */
export async function freeImportName(name: string, state: (candidate: string) => Promise<string>, folder = false) {
  const dot = folder ? -1 : name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const extension = dot > 0 ? name.slice(dot) : '';
  for (let number = 1; number <= 999; number++) {
    const candidate = number === 1 ? name : `${stem} ${number}${extension}`;
    const found = await state(candidate);
    if (found === 'absent') return candidate;
    if (found !== 'present') return null;
  }
  return null;
}
