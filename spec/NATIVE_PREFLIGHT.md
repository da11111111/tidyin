# iOS 依存関係の事前チェック

## 実行

Windows の既存 Node.js 22 と npm を使う。追加の手動インストールやネットワーク接続は事前チェック自体に不要。

1. `product` で `npm run check:native` を実行する。依存パッケージ未インストールでも実行可能。
2. 通常の `npm ci` 後、`npm run check` を実行する。インストール済み Expo Pod 定義との照合、型チェック、Lint、全単体試験を含む。
3. CIの実行前に必ず手順2の成功を確認する。CIは依存インストール前と後に照合し、長時間のXcodeビルドへ進む前に失敗を報告する。

## 検出範囲

- Swift の import 名と、固定版の CocoaPods 定義・公式フレームワーク名・ローカル Pod 名との不一致。Swift の条件分岐は両側を検査する。
- Swift から直接 import する Pod の依存宣言漏れ、未知の Pod、重複、固定版の不一致、保存した上流 Pod の依存制約との不一致。
- ローカル Pod の登録先、Expo のロック版とインストール済み Pod 名、保存した上流定義のチェックサム。
- CI #19 の `import GoogleUserMessagingPlatform` を一時フィクスチャで再現し、実際のコマンドが終了コード1と正式名 `UserMessagingPlatform` を返すことを自動試験する。

## Xcode が必要な確認

Swift の型・API・可用性・並行処理の検査、Objective-C/C++ のコンパイル、リンク、実際の CocoaPods 解決と生成プロジェクト、SDK とアーキテクチャの互換性、署名、シミュレーター・実機動作は Xcode と macOS の CI で確認する。事前チェック合格はビルド成功を保証しない。

Ruby の Podspec や Expo プラグインは任意のコードを実行できるため、このチェックはプロジェクトで使う文字列リテラルの `s.dependency`、名前、版、および登録形式を静的に検査する。未対応の依存定義はエラーにする。動的な条件や別のプラグインによる変更の完全な評価は行わない。

## 依存関係を更新するとき

`product/native-podspecs/sources.json` は固定版と出典を記録する。外部 Pod の更新時は記載の CocoaPods Specs から該当版の公式 JSON を取得して保存し、出典・版・SHA-256（改行を LF に統一）を更新する。Swift モジュール名を公式配布フレームワークの modulemap または公式手順で確認する。ソース型 Pod は `module_name` または既定名を確認する。Expo の更新時はロック版とインストール済み Pod 定義を照合する。SDK 標準モジュールの一覧には外部 Pod を追加しない。

公式仕様は [CocoaPods Podspec](https://guides.cocoapods.org/syntax/podspec.html) と [Google UMP](https://developers.google.com/admob/ios/privacy) を参照する。

## 2026-12-17 の検証

Windows の既存 Node.js 22 で `npm run check:native` と `npm run check` が成功。型チェック・Lint・単体試験68件が成功した。CI #19 の誤った import を一時コピーで再現し、終了コード1と正式名の表示を確認した。依存宣言漏れ、版不一致、未登録 Pod、保存定義の変更、プラグイン登録漏れも自動試験した。Xcode の再ビルドとシミュレーター試験は未実施。
