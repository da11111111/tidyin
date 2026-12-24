# iOS フェーズ9 広告・購入・バックグラウンド処理

## 実装

追加仕様 `addenda/tidyin_ads_background_spec.md` に従い、インポート・圧縮・解凍の操作時だけ広告機会を設ける。表示可能な広告を事前取得し、表示記録はSDKのインプレッション通知時に端末現地日付で保存する。同時表示を防止し、取得・表示失敗時は処理を継続する。広告秒数は固定しない。表示済み広告の応答識別子を用いた手動共有の報告画面を設ける。SDKの広告選択画面も実機確認が必要。

StoreKit 2 の検証済み非消費型購入を使い、購入・復元・返金通知を処理する。以前に検証した権利はオフライン時に保持する。明示的な復元でストアと同期し、確認できた取消を反映する。商品IDは `com.tidyin.app.removeads`。日本300円の設定と購入・返金試験は App Store Connect で必要。

ユーザー操作から開始した処理に限り、iOS 26と対応SDKでは BGContinuedProcessingTask を申請し、利用できない場合や旧OSでは許可時間内のバックグラウンドタスクを使う。OS取消時はネイティブ処理と操作取消を通知する。既存の操作ジャーナルと検証後の公開手順を維持する。OSによる終了後は現物照合で復旧し、途中位置からの再開は保証しない。OSが処理を継続・完了させる保証もない。

表示日は最終表示日の1件だけを保存する。起動時に読み込み、広告機会に現地日付と比較し、SDKの表示通知時に上書きする。旧形式の配列は一度だけ移行して削除する。端末の日付を手動で繰り返し変更した場合、以前の全日付の重複は検出しない。

## 広告と公開設定

- Google Mobile Ads SDK 13.13.0、User Messaging Platform 3.1.0 を固定。非個人化を指定し、SDKの発行元識別子と粗い位置情報の収集を無効化する。広告用に原本・名称・パスを渡さない。追跡許可は要求しない。
- 非個人化でもSDK側の識別子利用が完全になくなるとは限らない。通信監査・同意設定・審査適合が未検証のため、本番広告は初期状態で無効。監査後に `TIDYIN_ADMOB_APP_ID`、`TIDYIN_ADMOB_INTERSTITIAL_ID`、`TIDYIN_ADS_APPROVED=1` をビルド環境に設定する。開発用テスト広告はデバッグ・シミュレータで `TIDYIN_ADS_TEST=1` を指定する。
- SDKのクラッシュ報告は無効化し、SDK初期化完了後に広告を取得する。Swiftでは `UserMessagingPlatform` をインポートする。
- 広告はAdMobだけとする（DEC-2026-12-24-ADMOB-ONLY）。AppLovin・Unity AdsのアダプターとSDKは組み込まない。通信監査と同意・ライセンス・審査の確認が終わるまで本番広告は無効にする。
- 本番ではAdMob管理画面にメディエーショングループと入札元を設定し、各社のアカウント・アプリ情報を登録する。UMPの広告パートナー、プライバシー表示、各社のapp-ads.txt要件も確認する。SDK側の広告秒数や閉じる操作は変更しない。広告報告の受領先は公開前に確認する。
- CIの `ads_mode` は既定で `disabled`。テストでは `test` を選び、各入札元はAd Inspector等でテスト設定を確認する。Googleのサンプル広告だけでは各アダプターの配信を確認できない。`approved` は本番IDと承認済みのリポジトリ変数が必要で、実機開発IPA・シミュレータ試験には使用できない。
- 入札・単価・配信は広告在庫と設定に依存し、アプリへの組み込みだけでは保証されない。実際の入札、SDK通信と購入はアカウントを用いた確認が残る。

## 検証

ローカル型・lint・単体試験、Swift構文、Expo設定・iOS書き出しを確認する。ネイティブコンパイル、SDK広告表示、StoreKit購入、iOS 26と旧OSのバックグラウンド、取消・強制終了、実機通信は未検証。T24〜T29 の実機・ストア試験が必要。

## 参照

- [Apple 長時間処理](https://developer.apple.com/documentation/backgroundtasks/performing-long-running-tasks-on-ios-and-ipados)
- [Apple 購入権利](https://developer.apple.com/documentation/storekit/transaction/currententitlements)
- [Google 広告表示](https://developers.google.com/admob/ios/interstitial)
- [Google プライバシー設定](https://developers.google.com/admob/ios/privacy)
- [Google 非個人化設定](https://developers.google.com/admob/ios/targeting)
- [AppLovin メディエーション](https://developers.google.com/admob/ios/mediation/applovin)
- [AppLovin プライバシー設定](https://support.applovin.com/en/max/ios/overview/privacy)
- [Unity Ads 4.21 プライバシー設定](https://docs.unity.com/en-us/ads-ios/4.21.0/privacy/developer-consent/consent/consent-communication)

2026-12-24の実機確認：TestFlight版（1.0.0）で、価格300円の表示と購入、購入後の表示の切り替えを確認した。復元と返金、購入後に広告が出ないことは未確認（このビルドは広告が無効）。
