export const requiredGates = [
  ...Array.from({ length: 30 }, (_, i) => `T${String(i + 1).padStart(2, '0')}`),
  'G01', 'G02', 'G03', 'G04', 'G05', 'G06', 'G07', 'G08', 'G09',
];

export function checkRelease(record, evidenceExists, today = new Date().toISOString().slice(0, 10)) {
  const issues = [];
  if (!record || record.version !== 1 || record.platform !== 'ios' || !Array.isArray(record.gates)) {
    return ['証拠台帳の形式が無効です'];
  }
  const seen = new Set();
  for (const gate of record.gates) {
    if (!gate || !requiredGates.includes(gate.id)) { issues.push('不明な検証項目があります'); continue; }
    if (seen.has(gate.id)) { issues.push(`${gate.id} が重複しています`); continue; }
    seen.add(gate.id);
    if (!['pending', 'failed', 'passed'].includes(gate.status)) {
      issues.push(`${gate.id} の状態が無効です`); continue;
    }
    if (gate.status !== 'passed') { issues.push(`${gate.id} は ${gate.status} です`); continue; }
    if (typeof gate.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(gate.date)
      || Number.isNaN(Date.parse(gate.date)) || new Date(gate.date).toISOString().slice(0, 10) !== gate.date
      || gate.date > today) issues.push(`${gate.id} の検証日が無効です`);
    if (typeof gate.evidence !== 'string' || !gate.evidence || !evidenceExists(gate.evidence))
      issues.push(`${gate.id} の証拠がありません`);
  }
  for (const id of requiredGates) if (!seen.has(id)) issues.push(`${id} が未登録です`);
  return issues;
}
