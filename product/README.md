# tidyin iOS アプリ基盤

フェーズ2の製品コード。Expo SDK 58、React Native、TypeScript、Expo Router、SQLiteを使用する。Swiftのファイルアクセス検証アプリは別ディレクトリの `ios/` に残す。

Node.js 22.13以上のNode 22系で `npm ci` を実行する。ローカルの型チェックは `npm run typecheck`、SQLiteマイグレーション試験は `npm test`。フェーズ末にiOS開発ビルドとシミュレータを確認する。

現時点は4タブの画面枠、OS連動テーマ、OSの言語に応じた日本語・英語表示、設定テーブルの初期化を実装。WindowsでのSQLite試験は生成したインメモリDBを使用し、iOSのネイティブ動作は別途確認する。
