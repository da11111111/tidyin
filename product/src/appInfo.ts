// Not decided yet (spec/TBD.md). A row says so until its address is filled in.
// Fill these in before the store release.
// The contact receiver (support/contact-form.gs) stays out of Git: set
// EXPO_PUBLIC_CONTACT_URL in product/.env.local, or in the build environment.
export const appLinks = { privacy: 'https://sites.google.com/view/tidyin-privacy', terms: 'https://sites.google.com/view/tidyin-privacy/terms', contact: process.env.EXPO_PUBLIC_CONTACT_URL ?? '' };
