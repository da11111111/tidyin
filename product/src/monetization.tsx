import { requireOptionalNativeModule } from 'expo';
import { createContext, type PropsWithChildren, useContext, useEffect, useRef, useState } from 'react';

import { reportException } from './diagnostics';
import { shouldOfferAd, type AdPlace } from './monetizationPolicy';

type State = { ready: boolean; paid: boolean; price: string; privacyRequired: boolean; adsConfigured: boolean; adsTest: boolean; canReport: boolean };
type Result = 'owned' | 'pending' | 'cancelled' | 'unavailable' | 'unverified' | 'none';
type Native = {
  startMonetization: () => Promise<State>;
  purchaseRemoveAds: () => Promise<Result>;
  restoreRemoveAds: () => Promise<Result>;
  offerInterstitial: () => Promise<'skipped' | 'dismissed' | 'failed'>;
  adPrivacyOptions: () => Promise<boolean>;
  resetAdDay: () => Promise<boolean>;
  reportLastAd: (reason: string, heading: string) => Promise<boolean>;
  addListener: (event: 'onMonetizationChange', listener: (state: State) => void) => { remove: () => void };
};
const native = requireOptionalNativeModule<Native>('TidyinFiles');
const initial: State = { ready: false, paid: false, price: '', privacyRequired: false, adsConfigured: false, adsTest: false, canReport: false };
let latest = initial;
const Context = createContext<{ state: State; busy: boolean;
  purchase: () => Promise<Result>; restore: () => Promise<Result>; privacy: () => Promise<boolean>;
  resetAdDay: () => Promise<boolean>;
  report: (reason: string, heading: string) => Promise<boolean> } | null>(null);

export function MonetizationProvider({ children }: PropsWithChildren) {
  const [state, setState] = useState(initial);
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  useEffect(() => {
    let active = true;
    const subscription = native?.addListener('onMonetizationChange', (next) => { latest = next; if (active) setState(next); });
    if (native) void native.startMonetization().then((next) => { latest = next; if (active) setState(next); })
      .catch((error) => reportException('monetization', 'start', error));
    return () => { active = false; subscription?.remove(); };
  }, []);
  async function run<T>(action: (() => Promise<T>) | undefined, fallback: T): Promise<T> {
    if (!action || working.current) return fallback;
    working.current = true; setBusy(true);
    try { return await action(); }
    catch (error) { reportException('monetization', 'action', error); return fallback; }
    finally { working.current = false; setBusy(false); }
  }
  return <Context.Provider value={{ state, busy,
    purchase: () => run(native?.purchaseRemoveAds, 'unavailable' as Result),
    restore: () => run(native?.restoreRemoveAds, 'unavailable' as Result),
    privacy: () => run(native?.adPrivacyOptions, false),
    resetAdDay: () => run(native?.resetAdDay, false),
    report: (reason, heading) => run(native ? () => native.reportLastAd(reason, heading) : undefined, false),
  }}>{children}</Context.Provider>;
}
export function useMonetization() {
  const value = useContext(Context);
  if (!value) throw new Error('Monetization context is missing');
  return value;
}
/** The one way to show an ad. It never throws, and resolves when the ad is closed or was not shown.
 * A window that must outlive the ad waits for it. */
export async function adTrigger(place: AdPlace): Promise<void> {
  if (native && shouldOfferAd(latest, place)) {
    try { await native.offerInterstitial(); }
    catch (error) { reportException('ads', 'offer', error); }
  }
}
