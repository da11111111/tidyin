# Windows と iPhone の開発環境

GitHub Actions の既存の実機向け Debug コンパイルから、Expo Development Client の署名なし IPA を作る。署名とインストールは Windows の Sideloadly と本人の無料 Apple Account で行う。Apple Account の情報は GitHub やソースに保存しない。

## IPA を取得する

1. Windows でリポジトリを開き、`product` で `npm ci` と `npm run check:build` を実行する。
2. GitHub の **iOS Build** を `develop` で手動実行する。`target=product`、`device_ipa=true` を指定する。シミュレータの全試験も必要なら `simulator_tests=true` にする。既定値は `false`。全試験を実行する際は実機向けとシミュレータ向けの別ビルドが必要になる。
3. 完了後、Artifacts の `tidyin-ios-development-unsigned` をダウンロードする。中の `tidyin-development.ipa` を取り出す。保持期間は3日。

CLI から実行する場合は次を使う。

```powershell
gh workflow run ios-build.yml --ref develop -f target=product -f device_ipa=true -f simulator_tests=false
gh run list --workflow ios-build.yml --branch develop --limit 5
```

Apple Silicon ランナーの順番待ちが長い場合は、実機 IPA に限り `device_runner=macos-26-intel` を指定できる。既定の CI は従来の `macos-latest` を使用する。実行中の同じ IPA ビルドがある場合は重複起動しない。

一覧から該当実行の ID を確認し、次の値を置き換える。

```powershell
$RunId = '実行ID'
gh run view $RunId --json status,conclusion,headSha
gh run download $RunId --name tidyin-ios-development-unsigned --dir "$env:USERPROFILE\Downloads\tidyin-device-$RunId"
```

IPA は既存の `Debug-iphoneos/tidyin.app` を `Payload` に収める。IPA 用の二度目の Xcode コンパイルは行わない。CI の静的検査、単体試験、JS バンドル検査、任意のシミュレータ試験は維持する。独自の25分制限は削除した。GitHub のジョブ既定値は360分で、実際にはランナー側の上限や利用枠にも従う。課金設定は変更しない。

## 梱包の事前検証

CI #23 は実機向けコンパイルが成功し、IPA 梱包で `lipo -verify_arch` の引数順序により失敗した。入力ファイルを先に指定して arm64 を確認する。アプリ識別子、iPhoneOS、開発クライアントの URL スキーム、プロビジョニングプロファイルがないこと、ZIP 内の必須ファイルの検査は維持する。

`npm test` は Git の Bash で梱包の正常系と異常系を確認する。macOS の CI では小さな arm64 オブジェクトを使い、実際の Apple ツールと ZIP を使った梱包も検証する。製品アプリを追加コンパイルする試験ではない。Windows では Apple ツールの動作は検証できない。

## 初回インストール

1. [Sideloadly 公式サイト](https://sideloadly.io/)から Windows 版を入れる。公式案内に従い Apple の Windows 用 iTunes と iCloud、必要に応じて Bonjour を用意する。インストール済みの環境との互換性は [FAQ](https://sideloadly.io/faq) を確認する。
2. iPhone を USB 接続して「このコンピュータを信頼」を確認する。Sideloadly で端末を選び、IPA と本人の無料 Apple Account を指定して署名・インストールする。認証情報は Sideloadly の画面に入力する。GitHub の Secrets やチャットには入力しない。
3. iOS 16以降は、設定の「プライバシーとセキュリティ」からデベロッパモードを有効にし、必要に応じて再起動する。「設定」→「一般」→「VPNとデバイス管理」で開発元を信頼する。項目が出ない場合は接続・インストール結果を確認する。
4. Windows と iPhone を同じ Wi-Fi に接続する。ゲスト Wi-Fi の端末間通信遮断を避ける。Windows のファイアウォールで Node.js のプライベートネットワーク通信を許可し、iPhone の tidyin の「ローカルネットワーク」を許可する。
5. `product` で `npm run dev:ios:device` を実行する。表示された QR コードを iPhone のカメラで読み、tidyin の Development Client で開く。接続先が見つからない場合は同一ネットワーク、許可、Metro の起動状態を確認する。
6. TypeScript・JavaScript・対応する画面コードを保存すると Fast Refresh で反映される。Swift、ネイティブ依存、ネイティブ設定、権限、URL スキームの変更時は新しい IPA を生成して再署名・再インストールする。

## 無料署名の制約

- [Apple の Personal Team](https://developer.apple.com/help/account/basics/about-your-developer-account/) のプロビジョニングは7日で失効する。Sideloadly で同じアカウント・同じアプリ識別子を用いて再署名する。自動更新は Windows と端末が利用可能な場合に限る。無料アカウントでは端末あたり同時3アプリまで。
- Sideloadly が識別子を変更する場合がある。更新時は同じ識別子を維持する。識別子や署名チームが変わると既存データ、Keychain、権限、バックグラウンド処理に影響し得る。削除して入れ直すとアプリ内データを失う可能性があるため、先に生成テストデータと必要な記録を保全する。
- 購入・復元の App Store sandbox、配布用機能、必要な entitlement は無料署名で保証できない。[StoreKit の sandbox](https://developer.apple.com/documentation/storekit/testing-in-app-purchases-with-sandbox) は App Store Connect の設定が必要。広告、バックグラウンド処理、Keychain、生体認証、ファイルプロバイダの実機挙動も個別に確認する。制限により失敗した場合は未検証として記録し、正式な署名・配布環境で再確認する。
- GitHub が作る IPA は署名なしで、そのまま iPhone にインストールできない。実機・署名・Wi-Fi・Fast Refresh は本人の端末で確認する必要がある。

参照先は [Expo Development Client](https://docs.expo.dev/develop/development-builds/use-development-builds/)、[接続時の注意](https://docs.expo.dev/troubleshooting/development-server-connection/)、[Apple のローカル通信設定](https://developer.apple.com/documentation/bundleresources/information-property-list/nsapptransportsecurity/nsallowslocalnetworking)。
