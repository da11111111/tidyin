let epoch = 0;
export function directoryVisitEpoch() { return epoch; }
export function invalidateDirectoryVisits() { epoch++; }
