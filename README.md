# tidyin

仕様の正本は [spec/](spec/) に置きます。開発手順は [AGENTS.md](AGENTS.md)、要件と進捗の基準は [ROADMAP.md](spec/ROADMAP.md) と [TBD.md](spec/TBD.md) を参照してください。

ブランチの命名とリリース手順は [BRANCH_STRATEGY.md](spec/BRANCH_STRATEGY.md) を参照してください。

## iOS フェーズ6

ごみ箱への移動、個別・一括復元、復元名の衝突回避、7日経過後の削除を実装中です。削除前に管理対象の識別子と内容を照合し、確認できない項目は保留します。処理途中の失敗は記録して再確認します。

ローカルの型チェック、lint、SQLite等のテストを実施します。Xcodeビルドとシミュレーター試験はフェーズ末の `develop` で確認します。iPhone実機の確認はフェーズ7末にまとめます。

## iOS フェーズ7

言語切替、ストレージ設定、診断ログ、任意アプリロック、バックアップ整合性確認を実装しています。検証状況と暫定値は [PHASE7_VALIDATION.md](spec/PHASE7_VALIDATION.md) を参照してください。Xcode・シミュレーター・実機の確認結果は別途記録します。

## iOS フェーズ8〜10

- フェーズ8の画面整理とアクセシビリティ対応は [PHASE8_DESIGN.md](spec/PHASE8_DESIGN.md) に記録しています。最終デザインは承認待ちです。
- フェーズ9の広告・購入・バックグラウンド処理は [PHASE9_VALIDATION.md](spec/PHASE9_VALIDATION.md) を参照してください。本番広告は監査後に有効化します。
- フェーズ10の測定と公開条件は [PHASE10_VALIDATION.md](spec/PHASE10_VALIDATION.md) に記録しています。実機・ストア・最終CIの結果を [公開証拠台帳](spec/release-evidence.json) に反映するまで公開判定は保留です。

`product` で `npm run benchmark` を実行すると合成データの性能を測定します。 `npm run release:check` は公開証拠が不足している間、終了コード1を返します。

CI前は `product` で `npm run check:build` を実行します。依存照合、型チェック、Lint、単体試験、Expo設定、iOSバンドルを確認します。通常の `npm ci` で pre-push を設定します。検出範囲とXcodeでの確認項目は [ビルド事前検証](spec/BUILD_PREFLIGHT.md) を参照してください。

Windows と iPhone を使った Development Client の導入、署名なし IPA の取得、Fast Refresh は [実機開発手順](spec/IOS_DEVICE_DEVELOPMENT.md) を参照してください。
