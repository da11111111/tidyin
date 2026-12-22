export type TaskAction = { label: string; onPress: () => void; primary?: boolean };

export type Failure = { key: string; title: string; detail: string; actions: readonly TaskAction[]; dismiss: () => void };

export type TaskStatus =
  | { kind: 'running'; label: string; percent: number; title: string; detail: string; actions: readonly TaskAction[] }
  | { kind: 'done'; title: string; actions: readonly TaskAction[] }
  | { kind: 'failed'; failure: Failure };

export type CardStatus =
  | Extract<TaskStatus, { kind: 'running' | 'done' }>
  | { kind: 'failed'; items: readonly Failure[] };

/** One card shows everything: a running task first, then failures, then success. */
export function combineStatus(
  task: TaskStatus | undefined, failures: readonly Failure[], succeeded: boolean, doneTitle: string,
): CardStatus | undefined {
  if (task?.kind === 'running') return task;
  const all = [...(task?.kind === 'failed' ? [task.failure] : []), ...failures];
  // The same message from two sources is listed once and closed together.
  const items = all.filter((item, index) => all.findIndex((other) => other.title === item.title) === index)
    .map((item) => ({ ...item, dismiss: () => all.filter((other) => other.title === item.title).forEach((other) => other.dismiss()) }));
  if (items.length) return { kind: 'failed', items };
  if (task?.kind === 'done') return task;
  return succeeded ? { kind: 'done', title: doneTitle, actions: [] } : undefined;
}
