export type BackupCheck = 'passed' | 'policyUnknown' | 'policyExcluded' | 'inconsistent';

export function classifyBackup(integrity: readonly string[], foreignKeyErrors: number, policy: string): BackupCheck {
  if (integrity.length !== 1 || integrity[0] !== 'ok' || foreignKeyErrors !== 0) return 'inconsistent';
  if (policy === 'excluded') return 'policyExcluded';
  return policy === 'eligible' ? 'passed' : 'policyUnknown';
}
