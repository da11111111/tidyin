# ビルド事前検証

## 実行方法

Windows では既存の Node.js 22、npm、Git を使う。`product` で `npm ci` を実行すると、リポジトリのローカル設定に `core.hooksPath=.githooks` を設定する。既存のフック設定や `pre-push` は上書きしない。設定が競合した場合は既存フックから `node product/scripts/pre-push.mjs` を呼び、Git の標準入力を渡す。

`npm run check:build` は一括検証を実行する。失敗時は終了コード1を返す。`npm run check` は依存照合、構造検査、型チェック、Lint、全単体試験を実行する。フックはコミット済みの HEAD だけを対象にし、未コミット変更や別のコミットの送信を拒否する。文書のみの変更ではバンドル生成と設定の詳細評価を省き、それ以外は全検証を実行する。送信先との差分が不明な場合も全検証する。

フックはローカルでのみ動作する。`--no-verify` による回避は技術的に可能だが、通常手順として認めない。GitHub Actions の既存 iOS Build は手動起動時に同じ全検証を実施する。毎回のプッシュで macOS ビルドは起動しない。サーバー側の強制には別途ブランチ保護と必須チェックの設定が必要。

## 検出対象

| 対象 | Windows の事前検証 | macOS の追加検証 |
|---|---|---|
| JavaScript・TypeScript | Node 構文、TypeScript 型・import 解決、設定 JS の型、Lint、全単体試験 | 同じ検証 |
| Swift | 区切り記号、コメント・文字列、登録済み API の引数ラベル、Expo ブリッジ名・引数数 | Swift コンパイラの構文解析、StoreKit API 型検査、実アプリのコンパイル |
| C++・Objective-C | 依存宣言と登録先の静的照合 | UnRAR ブリッジの iOS SDK 構文検査、Xcode コンパイルとリンク |
| 依存関係 | 固定版、Swift import、Pod 宣言、上流依存制約、Expo 互換版、ロック照合 | `pod install` の実解決と Podfile.lock の版照合 |
| Expo・Xcode 設定 | 設定プラグインの評価、JSON・ロケール・生成ファイル参照 | Xcode プロジェクト生成とビルド設定取得 |
| JavaScript バンドル | Expo の iOS 本番バンドル生成、アセットと import 解決 | Xcode のビルド時バンドル |

Swift の静的検査は構文解析器や型検査器の代替にならない。未登録 API、オーバーロード、型推論、OS 可用性、並行処理、リンク、SDK の実際の組み合わせは見逃す場合がある。SDK 全体の検査と実行時動作は Xcode・シミュレーター・実機で確認する。Ruby Podspec の動的評価にも限界がある。

広告 SDK のプライバシー設定は、macOS で Pod 解決後に iOS arm64 の XCFramework を使って実装ファイルを型検査する。SDK の通信や配信の適合性は型検査では確認できない。

## API の根拠

`product/native-podspecs/sources.json` に固定版の公式 Podspec と出典を記録する。Swift API のラベルを静的に照合する対象は `swift-api-contracts.json` に記録する。追加・更新時は使用版のヘッダーまたは公式ドキュメントを確認し、契約と試験を更新する。現在の StoreKit 確認元は [Transaction.latest](https://developer.apple.com/documentation/storekit/transaction/latest(for:)) と [Product.products](https://developer.apple.com/documentation/storekit/product/products(for:))。

## 回帰試験

CI #19 の誤った Swift import、CI #20 の `Transaction.latest` 引数ラベル欠落、Swift 区切り記号破損、JS 構文、ネイティブ橋渡し名、画像参照欠落を一時フィクスチャで検査する。別の一時 Git リポジトリで失敗時の push 拒否、修正後の成功、未コミット変更の拒否を確認する。既存テストはすべて実行する。

2026-12-17 の Windows 検証では全71件が成功した。全検証は約48秒で、型・Lint・試験・依存照合が34.1秒、Expo依存版が0.7秒、設定評価が0.7秒、iOSバンドルが12.9秒だった。端末負荷とキャッシュで変動する。macOS の新しい早期検査は GitHub Actions 実行時の確認が必要。
