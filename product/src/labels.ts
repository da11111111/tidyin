import { useLocales } from 'expo-localization';

const strings = {
  ja: {
    library: 'ライブラリ', favorites: 'お気に入り', history: '再生履歴', settings: '設定',
    appearance: '外観', system: 'システム設定に合わせる', light: 'ホワイト', dark: 'ダーク',
    readError: '設定を読み込めませんでした。', saveError: '設定を保存できませんでした。',
    retry: '再読み込み',
    chooseFolder: '管理フォルダを選択', refreshFolder: '更新', parentFolder: '親フォルダへ',
    findInFolder: 'このフォルダ内を検索', emptyFolder: '表示する項目がありません。',
    chooseFolderHint: 'iPhoneの「ファイル」からフォルダを選択してください。',
    folderAccess: 'アクセス権を更新するにはフォルダを選び直してください。',
    folderUnavailable: 'フォルダを読み込めませんでした。接続や権限を確認してください。',
    rename: '名前を変更', move: '移動', moveHere: 'このフォルダへ移動', cancel: 'キャンセル',
    createFolder: '新規フォルダ',
    select: '複数選択', selectItem: '選択', skippedMove: '移動できなかった項目',
    searchAll: '管理フォルダ全体を検索', searchPartial: 'アクセスできない場所があります。一部の結果を表示しています。',
    addFavorite: 'お気に入りに追加', favoriteAdded: 'お気に入りに追加しました。',
    removeFavorite: 'お気に入りから外す', favoritesEmpty: 'お気に入りはまだありません。', more: 'さらに表示',
    sort: '並び替え', sortName: '名前', sortAdded: '追加日', sortModified: '更新日', sortSize: '容量',
    ascending: '昇順', descending: '降順', foldersFirst: 'フォルダを先に表示',
    filter: '種類で絞り込む', all: 'すべて', folder: 'フォルダ', photo: '写真',
    video: '動画', archive: '圧縮ファイル', other: 'その他',
    renameBlocked: '操作できません。同名の項目やファイルの状態を確認してください。',
    renamePending: '操作結果を確定できません。元のファイルと移動先を確認してください。',
  },
  en: {
    library: 'Library', favorites: 'Favorites', history: 'Playback History', settings: 'Settings',
    appearance: 'Appearance', system: 'Follow System', light: 'Light', dark: 'Dark',
    readError: 'Settings could not be loaded.', saveError: 'Settings could not be saved.',
    retry: 'Reload',
    chooseFolder: 'Choose a folder', refreshFolder: 'Refresh', parentFolder: 'Parent folder',
    findInFolder: 'Search this folder', emptyFolder: 'No items to display.',
    chooseFolderHint: 'Choose a folder from Files.',
    folderAccess: 'Choose the folder again to restore access.',
    folderUnavailable: 'The folder could not be read. Check the connection and access.',
    rename: 'Rename', move: 'Move', moveHere: 'Move to this folder', cancel: 'Cancel',
    createFolder: 'New folder',
    select: 'Select items', selectItem: 'Select', skippedMove: 'Items not moved:',
    searchAll: 'Search the entire library', searchPartial: 'Some folders could not be read. Results are incomplete.',
    addFavorite: 'Add favorite', favoriteAdded: 'Added to Favorites.',
    removeFavorite: 'Remove favorite', favoritesEmpty: 'No favorites yet.', more: 'Show more',
    sort: 'Sort', sortName: 'Name', sortAdded: 'Date added', sortModified: 'Modified', sortSize: 'Size',
    ascending: 'Ascending', descending: 'Descending', foldersFirst: 'Folders first',
    filter: 'Filter by type', all: 'All', folder: 'Folders', photo: 'Photos',
    video: 'Videos', archive: 'Archives', other: 'Other',
    renameBlocked: 'Could not complete the operation. Check for an existing name or a changed file.',
    renamePending: 'The result is pending. Check the original and destination files.',
  },
};

export function useLabels() {
  return useLocales()[0]?.languageCode === 'ja' ? strings.ja : strings.en;
}
