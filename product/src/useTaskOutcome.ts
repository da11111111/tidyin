import { useEffect, useState } from 'react';

type Outcome = { kind: 'done' | 'failed'; title: string; detail: string };

/** How the last import or archive task ended. */
export function useTaskOutcome() {
  const [outcome, setOutcome] = useState<Outcome>();
  return {
    outcome,
    /** A failure nobody has read yet stays: the next task in the queue may end well. */
    succeedTask: (title: string) => setOutcome((current) => current?.kind === 'failed' ? current : { kind: 'done', title, detail: '' }),
    failTask: (title: string, detail = '') => setOutcome({ kind: 'failed', title, detail }),
    clearOutcome: () => setOutcome(undefined),
  };
}
export type TaskOutcome = ReturnType<typeof useTaskOutcome>;

/** A plain success disappears by itself; one that still offers an action stays. */
export function useExpiringSuccess({ outcome, clearOutcome }: TaskOutcome, holding: boolean) {
  useEffect(() => {
    if (outcome?.kind !== 'done' || holding) return;
    const timer = setTimeout(clearOutcome, 2000);
    return () => clearTimeout(timer);
    // Clearing is the same every time; only a new outcome starts the wait again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outcome, holding]);
}
