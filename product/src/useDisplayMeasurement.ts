import { useCallback, useLayoutEffect, useRef, useState } from 'react';

import { performanceNow, reportPerformance } from './diagnostics.ts';
import type { GridColumns } from './LibraryGridPopover';

/** Times how long a change of folder or layout takes to show. */
export function useDisplayMeasurement() {
  const measurementRef = useRef<{ stage: string; started: number; path: string; columns?: GridColumns; ready: boolean } | null>(null);
  const [measurementVersion, setMeasurementVersion] = useState(0);
  const beginDisplayMeasurement = useCallback((stage: string, target: readonly string[], columns?: GridColumns) => {
    measurementRef.current = { stage, started: performanceNow(), path: JSON.stringify(target), columns, ready: false };
    setMeasurementVersion((version) => version + 1);
  }, []);
  const thumbnailDisplayed = useCallback(() => {
    const measurement = measurementRef.current;
    if (!measurement?.ready) return;
    reportPerformance(measurement.stage + 'Thumbnail', performanceNow() - measurement.started);
    measurementRef.current = null;
  }, []);
  return { measurementRef, measurementVersion, beginDisplayMeasurement, thumbnailDisplayed };
}

/** Records the time once the list that was asked for is on screen. */
export function useListMeasured(
  { measurementRef, measurementVersion }: ReturnType<typeof useDisplayMeasurement>,
  path: readonly string[], columns: GridColumns, loading: boolean, status: string,
) {
  useLayoutEffect(() => {
    const measurement = measurementRef.current;
    if (!measurement || measurement.ready || loading || measurement.path !== JSON.stringify(path)
        || (measurement.columns !== undefined && measurement.columns !== columns) || status !== 'complete') return;
    measurement.ready = true;
    reportPerformance(measurement.stage + 'List', performanceNow() - measurement.started);
  }, [path, columns, loading, status, measurementVersion, measurementRef]);
}
