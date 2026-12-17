export type AdOperation = 'import' | 'compress' | 'extract';
export function shouldOfferAd(state: { ready: boolean; paid: boolean; adsConfigured: boolean }, operation: AdOperation) {
  return state.ready && !state.paid && state.adsConfigured && ['import', 'compress', 'extract'].includes(operation);
}
