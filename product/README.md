# tidyin iOS アプリ基盤

フェーズ2の製品コード。Expo SDK 58、React Native、TypeScript、Expo Router、SQLiteを使用する。Swiftのファイルアクセス検証アプリは別ディレクトリの `ios/` に残す。

Node.js 22.13以上のNode 22系で `npm ci` を実行する。ローカル確認は `npm run typecheck`、`npm run lint`、`npm test`。JavaScriptのiOS用バンドルは `npx expo export --platform ios` で確認できる。

4タブの画面枠、システム・ホワイト・ダークの切替と保存、OSの言語に応じた日本語・英語表示、設定テーブルの初期化を実装。WindowsでのSQLite試験は生成したインメモリDBを使用する。

フェーズ末は `develop` で `ios-build.yml` を `simulator_tests=true` で手動実行する。既定の対象は製品アプリ。iOS向けDebugコンパイルとJS同梱版のシミュレータ試験を実行し、4タブとテーマの再起動後の復元を確認する。検証アプリ単体を扱うときは `target=probe` を選ぶ。署名とiPhone実機はフェーズ7末に確認する。

Windows から iPhone に Development Client を入れる場合は [実機開発手順](../spec/IOS_DEVICE_DEVELOPMENT.md) を参照する。起動コマンドは `npm run dev:ios:device`。
