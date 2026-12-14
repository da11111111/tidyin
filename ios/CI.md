# iOS 検証ビルド

既存の `iOS Build` を develop から切ったフェーズブランチで実装し、フェーズ末に develop に統合してから手動実行する。XcodeGen の定義は `ios/project.yml`。既定では署名なしのiPhone向けコンパイルを実行し、ログを `tidyin-ios-compile` に保存する。

```powershell
gh workflow run ios-build.yml -R da11111111/tidyin --ref develop
gh run list -R da11111111/tidyin --workflow ios-build.yml --branch develop
gh run download <run-id> -R da11111111/tidyin -n tidyin-ios-compile
```

必要になった段階で `workflow run` に `-f simulator_tests=true` を追加すると、iPhoneシミュレータのUIテスト、スクリーンショット、xcresult、テスト集計を出力する。標準ファイルアプリ、ファイルプロバイダ、永続権限、署名は実機試験で確認する。
