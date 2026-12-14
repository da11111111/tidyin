import { useLocales } from 'expo-localization';

const strings = {
  ja: {
    library: 'ライブラリ', favorites: 'お気に入り', history: '再生履歴', settings: '設定',
    appearance: '外観', system: 'システム設定に合わせる', light: 'ホワイト', dark: 'ダーク',
    readError: '設定を読み込めませんでした。', saveError: '設定を保存できませんでした。',
    retry: '再読み込み',
  },
  en: {
    library: 'Library', favorites: 'Favorites', history: 'Playback History', settings: 'Settings',
    appearance: 'Appearance', system: 'Follow System', light: 'Light', dark: 'Dark',
    readError: 'Settings could not be loaded.', saveError: 'Settings could not be saved.',
    retry: 'Reload',
  },
};

export function useLabels() {
  return useLocales()[0]?.languageCode === 'ja' ? strings.ja : strings.en;
}
