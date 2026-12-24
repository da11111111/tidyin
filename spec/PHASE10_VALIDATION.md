# iOS フェーズ10 性能・公開判定

## 現在の状態

合成データのローカル測定、公開証拠台帳、依存関係監査を実施した。iPhone実機、App Store Connect、最終CI・シミュレータ、商標・最終デザインの確認は未実施。公開判定は保留。Androidの検証はiOS一般公開後に行う。

Windowsで型チェック、lint、単体試験62件、Expo依存確認、fingerprint生成、設定の生成前検証、iOS JavaScriptバンドルを確認した。WindowsではiOSプロジェクトを生成できないため、WSL Ubuntu 22.04の隔離ディレクトリにクリーンインストールして生成した。生成したプライバシーマニフェストとバックグラウンド設定、Podfileへの追加を確認した。Xcodeコンパイルと実行は未確認。広告終了前に結果を表示しないよう、処理の完了通知を調整した。

## ローカル性能測定

2026-12-17、Windows 11 Home x64、Node 22.24.0。実行方法は `product` で `npm run benchmark`。アプリのSQLiteスキーマ、一覧ソート、階層検索を使用する。写真75%、動画25%、5つの年フォルダと20アルバムを生成。ファイル本体は作らず、SQLiteはメモリ内に限定する。DB投入は1回、他は5回の中央値。単位はミリ秒。

| メディア件数 | DB投入 | ルート取得 | SQL名前検索 | 一覧ソート | 階層検索 |
|---:|---:|---:|---:|---:|---:|
| 100 | 1.40 | 0.02 | 0.05 | 0.13 | 0.09 |
| 1,000 | 15.11 | 0.02 | 0.24 | 1.10 | 0.31 |
| 5,000 | 62.89 | 0.02 | 1.04 | 4.60 | 1.46 |
| 10,000 | 132.81 | 0.02 | 2.60 | 9.33 | 1.24 |

プロセス終了前のRSSは73 MiB。ピーク値は測っていない。階層検索は合成ディレクトリをメモリから取得している。端末のファイルプロバイダ、初回表示、実サムネイル、スクロール、発熱・電池、実ファイル操作の性能はこの測定に含まれない。値は合格閾値として承認されていない。

## 実機測定手順

この測定はリリースの条件にしない（DEC-2026-12-24-RELEASE-CHECKS）。以下は測定する場合の手順として残す。

1. 対応iPhoneとOS、ビルド番号、空き容量、電源・温度条件を記録する。専用の生成フィクスチャを標準ファイルアプリで選択し、原本の件数とSHA-256を保存する。
2. 100→1,000→5,000→10,000件で写真・動画、階層、大小ファイルを混在させる。毎回キャッシュを空にした条件と温めた条件を分ける。
3. 起動から初表示、検索と並び替え、スクロールのフレーム落ち、メモリピーク、サムネイル時間と容量、電池と発熱を測る。取込・移動・解凍も同条件で記録する。
4. 中断・容量不足・権限失効・外部変更の後に原本ハッシュとDBを照合する。5万・10万件は初期リリース合格後に評価する。

## ストアへ送るビルド

GitHub Actions の iOS Build を `app_store=true` で起動すると、ReleaseビルドをApp Store Connectへ送る（DEC-2026-12-24-STORE-UPLOAD）。署名はApp Store ConnectのAPIキーによるAppleの自動署名を使い、証明書と秘密鍵をリポジトリや成果物に置かない。必要な設定はSecretsの `APP_STORE_CONNECT_KEY_ID`・`APP_STORE_CONNECT_ISSUER_ID`・`APP_STORE_CONNECT_PRIVATE_KEY`・`APPLE_TEAM_ID` と、VariablesのAdMobの2つのID。ビルド番号は実行番号。広告は承認するまで無効。審査へ出すビルドは[BRANCH_STRATEGY.md](BRANCH_STRATEGY.md)のリリースブランチから送る。`develop`などから送ったビルドはTestFlightでの確認にだけ使う。

## 手元にない端末の画面確認

`iOS Build` を `simulator_tests=true`・`ipad_screenshots=true` で起動すると、通常のUIテストの代わりに、iPadのシミュレータで主な画面の画像を撮る（DEC-2026-12-24-IPAD-PREVIEW）。画像は `tidyin-ios-simulator` の `screenshots` に入る。実機の確認の代わりにはしない。Codemagic App Previewはチーム用の有料機能のため使わない。

Codemagicの `tidyin-app-store`（手動起動のみ）からも、同じ手順（`.github/scripts/ios-app-store.sh`）で送れる（DEC-2026-12-24-STORE-UPLOAD-CODEMAGIC）。キーとチームIDは変数グループ `tidyin_app_store` に置く。ビルド番号は、どちらから送っても増えるように、1970年からの経過分数にする。

アプリの版番号は、最初のリリースに合わせて `1.0.0`（`product/app.json`）。

## 公開証拠台帳

`spec/release-evidence.json` に `TEST_SPEC.md` の T01〜T30 と以下の公開条件を登録した。実行済みの証拠が揃った項目のみ `passed` にし、`date` に YYYY-MM-DD、`evidence` にリポジトリ内の記録ファイルまたは認証付きの記録へのHTTPSリンクを記入する。秘密情報・原本名・パスは記録しない。

| ID | 判定内容 |
|---|---|
| G01 | 原本の消失・破損・意図しない上書きゼロ |
| G02 | 重大なセキュリティ問題なし |
| G03 | 対象iPhone・OSの実機確認 |
| G04 | 約200GBの動作テストによる性能・操作性の確認 |
| G05 | 広告・購入・復元・返金のストア環境試験 |
| G06 | 標準ファイルアプリとの互換性 |
| G07 | ライセンス、通信監査、プライバシー、規約、審査の確認 |
| G08 | 承認済みアイコンのiOS設定反映と実機表示確認 |
| G09 | 最終コミットのCI・シミュレータ・成果物確認 |

`product` で `npm run release:check` を実行すると、未確認・失敗・欠落した証拠があれば終了コード1を返す。証拠の内容自体は人が確認する。全項目が揃っても自動公開は行わない。各T項目は試験環境、結果、原本照合、ログの参照を記録する。

2026-12-19追記: G08のアイコンデザイン判断はユーザー添付画像で確定した。コード反映は完了後のiOS CIでアセット生成を検査し、そのIPAをiPhoneへインストールしてホーム画面のアイコンを確認するまで未完了とする。写真ビューアのQuick Look表示と操作は別途iOSシミュレーターと実機で検証する。

## 依存関係・プライバシー

- 2026-12-17 の npm 監査で中程度3件を検出。Expoのfingerprintが利用する minimatch 10.2.6 を範囲限定の11.0.13に固定した。再監査は全依存・本番依存とも指摘0件。主要版の上書きのため、Expo設定・fingerprint生成・iOSバンドルを再確認した。Expo更新時に上書きの必要性を再評価する。これはネイティブSDKや実行時通信の監査を含まない。
- アプリ自身のUserDefaults、容量確認・表示、許可されたファイルとアプリ領域のメタデータ、経過時間の利用理由をExpoのプライバシーマニフェスト設定に追加した。生成物のマニフェスト統合とSDKの宣言はXcodeで再確認する。広告SDKを有効化した構成では実際の通信と申告を照合する。
- ZIPFoundationのMITライセンスとUnRARの利用条件は `product/modules/tidyin-files/ios/Licenses/` に収録。UnRARはRAR解凍用途に限定する。広告SDKを含む最終依存のライセンス・表示・署名を公開前に確認する。
- App Store Connect のプライバシーポリシーURL、データ申告、課金商品・価格、審査情報を準備する。規約の確認は未実施。広告は監査が完了するまで本番設定を有効にしない。

## 参照

- [Apple 審査ガイドライン](https://developer.apple.com/app-store/review/guidelines/)
- [Apple プライバシー申告](https://developer.apple.com/help/app-store-connect/manage-app-information/manage-app-privacy)
- [Apple 必須理由API](https://developer.apple.com/documentation/bundleresources/describing-use-of-required-reason-api)
- [Apple API理由一覧](https://developer.apple.com/documentation/bundleresources/app-privacy-configuration/nsprivacyaccessedapitypes/nsprivacyaccessedapitypereasons)
- [minimatch 指摘1](https://github.com/advisories/GHSA-g3hv-75wg-m249)、[指摘2](https://github.com/advisories/GHSA-c859-jr93-m5j4)
