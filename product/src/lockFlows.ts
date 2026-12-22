import type { SecurityNative, SecurityResult } from './securityNative';
import { validPin } from './pinPolicy.ts';

/** Asks for one passcode with the system dialog; null when cancelled. */
export type AskPasscode = (title: string) => Promise<string | null>;
export type LockTitles = { current: string; next: string; confirm: string };
type Action = (native: SecurityNative) => Promise<SecurityResult>;
/** What to run once every passcode is in, or why nothing runs. The dialogs stay
 * outside the running action: locking the app dismisses them without an answer. */
export type LockStep = Action | 'cancelled' | 'mismatch';

async function entered(ask: AskPasscode, title: string) {
  const value = await ask(title);
  return value !== null && validPin(value) ? value : null;
}

async function newPasscode(ask: AskPasscode, titles: LockTitles) {
  const next = await entered(ask, titles.next);
  if (next === null) return 'cancelled' as const;
  const confirm = await ask(titles.confirm);
  if (confirm === null) return 'cancelled' as const;
  return confirm === next ? { next } : 'mismatch' as const;
}

async function withCurrent(ask: AskPasscode, title: string, action: (native: SecurityNative, current: string) => Promise<SecurityResult>): Promise<LockStep> {
  const current = await entered(ask, title);
  return current === null ? 'cancelled' : (native) => action(native, current);
}

export async function enableStep(ask: AskPasscode, titles: LockTitles): Promise<LockStep> {
  const chosen = await newPasscode(ask, titles);
  return typeof chosen === 'string' ? chosen : (native) => native.createPin(chosen.next);
}

export async function changeStep(ask: AskPasscode, titles: LockTitles): Promise<LockStep> {
  const current = await entered(ask, titles.current);
  if (current === null) return 'cancelled';
  const chosen = await newPasscode(ask, titles);
  return typeof chosen === 'string' ? chosen : (native) => native.changePin(current, chosen.next);
}

export const disableStep = (ask: AskPasscode, titles: LockTitles) =>
  withCurrent(ask, titles.current, (native, current) => native.disablePin(current));
export const biometricStep = (ask: AskPasscode, titles: LockTitles, enabled: boolean) =>
  withCurrent(ask, titles.current, (native, current) => native.setBiometric(enabled, current));
export const idleStep = (ask: AskPasscode, titles: LockTitles, seconds: number) =>
  withCurrent(ask, titles.current, (native, current) => native.setIdle(seconds, current));
export const unlockStep = (ask: AskPasscode, title: string) =>
  withCurrent(ask, title, (native, current) => native.unlockPin(current));
