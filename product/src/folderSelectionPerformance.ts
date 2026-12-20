import { performanceNow, reportPerformance } from './diagnostics';

// Shared across the settings-to-library transition. Picker interaction time is excluded.
let started: number | null = null;
export function beginFolderSelectionMeasurement() { started = performanceNow(); }
export function cancelFolderSelectionMeasurement() { started = null; }
export function finishFolderSelectionMeasurement(count: number, cached: boolean) {
  if (started === null) return;
  const elapsed = performanceNow() - started;
  started = null;
  reportPerformance('selectionToDisplay', elapsed, count, cached);
}
