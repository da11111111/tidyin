import { reportException } from './diagnostics.ts';

type Handler = (error: unknown, fatal?: boolean) => void;
type ErrorHandlers = { getGlobalHandler: () => Handler; setGlobalHandler: (handler: Handler) => void };
type ConsoleErrors = { error: (...args: unknown[]) => void };
type RejectionEvent = { reason?: unknown };
type Rejections = {
  addEventListener: (type: 'unhandledrejection', listener: (event: RejectionEvent) => void) => void;
  removeEventListener: (type: 'unhandledrejection', listener: (event: RejectionEvent) => void) => void;
};
type Runtime = { handlers?: ErrorHandlers; console: ConsoleErrors; rejections?: Rejections };

// Keep the framework's original handlers and behavior. React Native may report
// the same exception through both ErrorUtils and console.error.
export function observeRuntimeErrors(runtime: Runtime,
  report: (operation: string, stage: string, error: unknown) => void = reportException) {
  let reporting = false;
  const recent = new WeakMap<object, number>();
  const capture = (stage: string, error: unknown) => {
    if (reporting) return;
    if (typeof error === 'object' && error !== null) {
      const priority = stage === 'fatal' ? 3 : stage === 'consoleError' ? 1 : 2;
      if ((recent.get(error) ?? 0) >= priority) return;
      recent.set(error, priority);
      void Promise.resolve().then(() => recent.delete(error));
    }
    reporting = true;
    try { report('runtime', stage, error); }
    catch { /* Reporting must never interrupt the original error handler. */ }
    finally { reporting = false; }
  };
  const previousHandler = runtime.handlers?.getGlobalHandler();
  const handler: Handler = (error, fatal) => {
    capture(fatal ? 'fatal' : 'uncaught', error);
    previousHandler?.(error, fatal);
  };
  if (previousHandler) runtime.handlers?.setGlobalHandler(handler);
  const previousConsole = runtime.console.error;
  const consoleHandler = function (this: unknown, ...args: unknown[]) {
    try {
      const error = args.find(value => value instanceof Error);
      if (error instanceof Error) {
        // React Native's development rejection tracker passes this Error to
        // console.error. Do not store the rejection message.
        const rejection = typeof error.message === 'string' && error.message.startsWith('Uncaught (in promise, id:');
        capture(rejection ? 'unhandledRejection' : 'consoleError', error);
      }
    } catch { /* Preserve the original console behavior even for unusual values. */ }
    previousConsole.apply(this, args);
  };
  runtime.console.error = consoleHandler;
  const rejectionHandler = (event: RejectionEvent) => capture('unhandledRejection', event.reason);
  runtime.rejections?.addEventListener('unhandledrejection', rejectionHandler);
  return () => {
    if (runtime.handlers?.getGlobalHandler() === handler) runtime.handlers.setGlobalHandler(previousHandler!);
    if (runtime.console.error === consoleHandler) runtime.console.error = previousConsole;
    runtime.rejections?.removeEventListener('unhandledrejection', rejectionHandler);
  };
}

const installation = Symbol.for('tidyin.runtimeDiagnostics');
type RuntimeGlobal = typeof globalThis & {
  ErrorUtils?: ErrorHandlers;
  [installation]?: () => void;
};

export function installRuntimeDiagnostics() {
  const globals = globalThis as RuntimeGlobal;
  if (globals[installation]) return;
  // Not every React Native runtime exposes rejection events. The framework's
  // own error handler remains installed in either case.
  const events = typeof globals.addEventListener === 'function' && typeof globals.removeEventListener === 'function'
    ? globals as unknown as Rejections : undefined;
  globals[installation] = observeRuntimeErrors({ handlers: globals.ErrorUtils, console: globals.console, rejections: events });
}
