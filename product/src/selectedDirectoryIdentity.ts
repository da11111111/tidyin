import type { FileObservation } from './moveRecovery.ts';
import { sameEntryIdentity } from './fileIdentity.ts';

export type FolderIdentityDiagnostic = 'identityValidationFallback' | 'identityValidationError'
  | 'identityObservationError' | 'identityChanged' | 'identityAbsent' | 'identityFingerprintMissing'
  | 'identityUnknown' | 'identityNotProvided' | 'rootValidationRejected';

export class SelectedFolderIdentityError extends Error {
  constructor() { super('Folder identity changed or is unavailable'); }
}

/** Native directory validation also checks URL resource flags. Some providers
 * omit those flags. An exact folder fingerprint can still establish identity.
 * The caller must successfully read the provider listing before indexing it. */
export function createSelectedFolderIdentityVerifier(ports: {
  validate: (path: readonly string[], identity: string | null) => Promise<boolean>;
  observe: (path: readonly string[]) => Promise<FileObservation>;
  report: (reason: FolderIdentityDiagnostic) => void;
}) {
  const reported = new Set<FolderIdentityDiagnostic>();
  const report = (reason: FolderIdentityDiagnostic) => {
    if (!reported.has(reason)) { reported.add(reason); ports.report(reason); }
  };
  return async (path: readonly string[], identity: string | null) => {
    if (path.length && (!identity || !identity.startsWith('folder:'))) {
      report('identityNotProvided');
      return false;
    }
    let valid: boolean;
    try { valid = await ports.validate(path, identity); }
    catch { report('identityValidationError'); return false; }
    if (valid) return true;
    if (!path.length) { report('rootValidationRejected'); return false; }
    let evidence: FileObservation;
    try { evidence = await ports.observe(path); }
    catch { report('identityObservationError'); return false; }
    if (evidence.state === 'absent') { report('identityAbsent'); return false; }
    if (evidence.state === 'unknown') { report('identityUnknown'); return false; }
    if (!evidence.fingerprint) { report('identityFingerprintMissing'); return false; }
    if (!sameEntryIdentity(evidence.fingerprint, identity)) { report('identityChanged'); return false; }
    report('identityValidationFallback');
    return true;
  };
}
