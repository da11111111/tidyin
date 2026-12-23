/** Every place an ad may appear. To add one, list it here and put `adTrigger('name')` where it should
 * start; to stop one, set it to false. */
export const adPlaces = {
  import: true,
  compress: true,
  extract: true,
  organize: true,
};
export type AdPlace = keyof typeof adPlaces;
export function shouldOfferAd(state: { ready: boolean; paid: boolean; adsConfigured: boolean }, place: AdPlace) {
  return state.ready && !state.paid && state.adsConfigured && adPlaces[place] === true;
}
