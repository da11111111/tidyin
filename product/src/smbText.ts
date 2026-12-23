/** What went wrong and what to do about it, in the reader's language. */
const messages = {
  notFound: 'smbErrorNotFound', timeout: 'smbErrorTimeout', refused: 'smbErrorRefused',
  localNetwork: 'smbErrorLocalNetwork', auth: 'smbErrorAuth', accountUnavailable: 'smbErrorAccount',
  shareMissing: 'smbErrorShareMissing', denied: 'smbErrorDenied', folderMissing: 'smbErrorFolderMissing',
  disconnected: 'smbErrorDisconnected', access: 'smbErrorAccess', outdated: 'smbNeedsUpdate',
  unknown: 'smbErrorUnknown',
} as const;

type Key = typeof messages[keyof typeof messages] | 'smbErrorCode';

export function smbFailureText(failure: { reason: string; code: string }, text: Record<Key, string>) {
  // Cancelling is what the person asked for, so there is nothing to report.
  if (failure.reason === 'cancelled') return '';
  const message = text[messages[failure.reason as keyof typeof messages] ?? 'smbErrorUnknown'];
  return failure.code ? `${message}\n${text.smbErrorCode.replace('{code}', failure.code)}` : message;
}
