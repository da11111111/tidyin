import type { TaskStatus } from './statusSummary';

/** A pretend task, to look at the status card without doing any real work. Development only. */
type DemoText = { running: string; done: string; failed: string; detail: string };

let current: TaskStatus | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function show(next: TaskStatus | undefined) {
  current = next;
  listeners.forEach((listener) => listener());
}

export const statusDemo = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  state: () => current,
  start(outcome: 'done' | 'failed', text: DemoText) {
    clearTimeout(timer);
    const step = (percent: number) => {
      if (percent < 100) {
        show({ kind: 'running', label: text.running, percent, title: text.running, detail: text.detail, actions: [] });
        timer = setTimeout(() => step(percent + 10), 300);
      } else if (outcome === 'done') {
        show({ kind: 'done', title: text.done, actions: [] });
        timer = setTimeout(() => show(undefined), 2000);
      } else {
        show({ kind: 'failed', failure: { key: 'demo', title: text.failed, detail: text.detail, actions: [],
          dismiss: () => show(undefined) } });
      }
    };
    step(0);
  },
};
