// Each mounted item releases only its own lock, including when it unmounts
// while another menu is opening.
export function updateContextMenuOwners(owners: ReadonlySet<symbol>, owner: symbol, open: boolean): ReadonlySet<symbol> {
  if (owners.has(owner) === open) return owners;
  const next = new Set(owners);
  if (open) next.add(owner);
  else next.delete(owner);
  return next;
}
