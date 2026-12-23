/** What went wrong and what to do about it, in the reader's language. */
const messages = {
  notFound: 'smbErrorNotFound', timeout: 'smbErrorTimeout', refused: 'smbErrorRefused',
  localNetwork: 'smbErrorLocalNetwork', auth: 'smbErrorAuth', accountUnavailable: 'smbErrorAccount',
  shareMissing: 'smbErrorShareMissing', denied: 'smbErrorDenied', folderMissing: 'smbErrorFolderMissing',
  disconnected: 'smbErrorDisconnected', access: 'smbErrorAccess', outdated: 'smbNeedsUpdate',
  unknown: 'smbErrorUnknown',
} as const;

/** What the progress window says for each part of connecting. */
export const stepLabels = { connect: 'smbStepConnect', signin: 'smbStepSignin', read: 'smbStepRead' } as const;

type Key = typeof messages[keyof typeof messages] | typeof stepLabels[keyof typeof stepLabels]
  | 'smbErrorCode' | 'smbFailedAt';

export function smbFailureText(failure: { reason: string; code: string; step?: string }, text: Record<Key, string>) {
  // Cancelling is what the person asked for, so there is nothing to report.
  if (failure.reason === 'cancelled') return '';
  const message = text[messages[failure.reason as keyof typeof messages] ?? 'smbErrorUnknown'];
  const step = stepLabels[failure.step as keyof typeof stepLabels];
  const where = step ? `${text.smbFailedAt.replace('{step}', text[step])}\n` : '';
  return where + (failure.code ? `${message}\n${text.smbErrorCode.replace('{code}', failure.code)}` : message);
}
