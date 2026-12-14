# iOS 検証ビルド

既存の `iOS Build` をdevelop から切った作業ブランチで手動実行する。XcodeGen の定義は `ios/project.yml`。GitHub Actions は iPhone 17 Pro シミュレータでアプリをビルドして起動試験を行う。アーティファクトにPNG、xcodebuildログ、xcresult、テスト集計を保存する。

```powershell
gh workflow run ios-build.yml -R da11111111/tidyin --ref ios/phase1-ci
gh run list -R da11111111/tidyin --workflow ios-build.yml --branch ios/phase1-ci
gh run download <run-id> -R da11111111/tidyin -n tidyin-ios-simulator
```

初期のUIテストは起動とフォルダ選択・照合・取り込みの入口表示を確認する。標準ファイルアプリやファイルプロバイダ、再起動時の永続権限、実機上の署名・動作は対応する実機試験で確認する。
