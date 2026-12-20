const checks = ['all', 'url', 'access', 'attributes', 'list', 'bookmark', 'resolve'] as const;
export type ProbeCheck = typeof checks[number];
export type ProbeRow = {
  stage: string;
  ok: boolean;
  attempt: number;
  elapsedMs: number;
  domain?: string;
  code?: number;
  value?: string;
  isTargetUnderRoot?: boolean;
  hasNonASCII?: boolean;
  rootDepth?: number;
  targetDepth?: number;
};

type ProbeModule = {
  probeRoot?: (check: ProbeCheck, attempts: number, intervalMs: number) => Promise<ProbeRow[]>;
};

export function createRootProbe(native: ProbeModule | null) {
  let busy = false;
  return async function probe(check: ProbeCheck = 'all', attempts = 1, intervalMs = 0) {
    if (!native?.probeRoot) throw new Error('This build does not include root diagnostics');
    if (!checks.includes(check) || !Number.isInteger(attempts) || attempts < 1 || attempts > 3
        || !Number.isInteger(intervalMs) || intervalMs < 0 || intervalMs > 3000) {
      throw new RangeError('Invalid root diagnostic options');
    }
    if (busy) throw new Error('A root diagnostic is already running');
    busy = true;
    try {
      return await native.probeRoot(check, attempts, intervalMs);
    } finally {
      busy = false;
    }
  };
}
