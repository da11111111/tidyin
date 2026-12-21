type Retirement = 'committed' | 'partial' | 'blocked' | 'pending';

/** Archive sources may be retired only after the extracted output is published. */
export async function retireAfterVerifiedExtraction(
  outcome: string, signal: Pick<AbortSignal, 'aborted'>,
  retire: () => Promise<Retirement>, onError: (error: unknown) => void,
): Promise<Retirement | 'not_attempted'> {
  if (outcome !== 'committed' || signal.aborted) return 'not_attempted';
  try { return await retire(); }
  catch (error) {
    onError(error);
    // A move may have reached the provider before it raised an error.
    // Leave the journal for recovery rather than retrying or deleting anything.
    return 'pending';
  }
}
