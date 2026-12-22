/** The one sequence for choosing the managed folder, shared by the library and the settings. */
type PickPorts = { activeRoot: () => Promise<string | null>; select: () => Promise<boolean> };

/** Null when the picker was left without choosing. A null root means the choice cannot be opened.
 * What was saved for the folder being left is kept, so coming back needs no new organizing. */
export async function pickFolder(ports: PickPorts, picked?: () => void) {
  const previous = await ports.activeRoot();
  if (!await ports.select()) return null;
  picked?.();
  return { previous, root: await ports.activeRoot() };
}

type OpenPorts<T> = {
  reuse: (root: string) => Promise<T | null>;
  organize: (root: string) => Promise<{ root: T; complete: boolean }>;
  advertise?: () => Promise<void>;
};

/** `returned` marks saved contents of another folder than the one shown before: they may be old. */
export async function openFolder<T>(previous: string | null, root: string, ports: OpenPorts<T>) {
  const ad = ports.advertise?.() ?? Promise.resolve();
  // The progress window holds the ad: closing it first would close the ad with it.
  try {
    const saved = await ports.reuse(root);
    if (saved) return { root: saved, complete: true, returned: previous !== root };
    return { ...await ports.organize(root), returned: false };
  } finally { await ad; }
}
