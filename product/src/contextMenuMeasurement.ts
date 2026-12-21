// A native measurement can finish after a new press, scroll or unmount.
export function createContextMeasurementGuard<T>() {
  let generation = 0;
  return {
    invalidate() { ++generation; },
    capture(target: T, revision: number) { return { generation: ++generation, target, revision }; },
    accepts(measurement: { generation: number; target: T; revision: number }, target: T, revision: number) {
      return measurement.generation === generation && measurement.target === target && measurement.revision === revision;
    },
  };
}
