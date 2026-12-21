export type DirectoryRequest = { id: string; signal: AbortSignal };

// A cancelled or superseded request cannot publish its results or finish a newer one.
export function createDirectoryRequestLifetime() {
  let generation = 0;
  let active: AbortController | null = null;
  return {
    begin(): DirectoryRequest {
      active?.abort();
      active = new AbortController();
      return { id: String(++generation), signal: active.signal };
    },
    isCurrent(id: string) { return id === String(generation); },
    finish(id: string) {
      if (id !== String(generation)) return false;
      active = null;
      return true;
    },
    cancel() {
      ++generation;
      active?.abort();
      active = null;
    },
  };
}
