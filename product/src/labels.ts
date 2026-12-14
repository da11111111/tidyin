import { getLocales } from 'expo-localization';

const strings = {
  ja: { library: 'ライブラリ', favorites: 'お気に入り', history: '再生履歴', settings: '設定' },
  en: { library: 'Library', favorites: 'Favorites', history: 'Playback History', settings: 'Settings' },
};

export function labels() {
  return getLocales()[0]?.languageCode === 'ja' ? strings.ja : strings.en;
}
