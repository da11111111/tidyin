export type StageFailure = 'capacity' | 'unavailable' | 'encrypted' | 'access' | 'invalid_input'
  | 'conflict' | 'changed' | 'invalid_archive' | 'unsupported' | 'verification_failed';

export function failureMessageKey(status: string) {
  switch (status) {
    case 'capacity': return 'insufficientSpace' as const;
    case 'access': return 'accessDenied' as const;
    case 'conflict': return 'destinationConflict' as const;
    case 'changed': return 'sourceChanged' as const;
    case 'invalid_input': return 'invalidInput' as const;
    case 'invalid_archive': return 'invalidArchive' as const;
    case 'unsupported': return 'unsupportedEntry' as const;
    case 'verification_failed': return 'verificationFailed' as const;
    case 'encrypted': return 'encryptedArchive' as const;
    case 'missing': return 'missingVolumes' as const;
    default: return null;
  }
}

export function canRetryImport(status: string) {
  return ['capacity', 'access', 'changed', 'verification_failed', 'unavailable', 'failed'].includes(status);
}
