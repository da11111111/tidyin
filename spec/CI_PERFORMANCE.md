# iOS CI の計測とキャッシュ

## 検証範囲

実機向けの署名なし Debug コンパイル、iPhone シミュレータ向け Release ビルドとインストール、既存 UI テスト、画面画像、診断ログ、テスト結果の保存を維持する。Release は JavaScript と Hermes のバンドルを含めて検証する。実機での動作確認はフェーズ7末に行う。

## 改善前の実績

[成功した CI](https://github.com/da11111111/tidyin/actions/runs/49955034824) は全体18分10秒、実機向けコンパイル3分21秒、シミュレータ向けビルド・インストール9分32秒、UIテスト用ビルド・試験2分26秒だった。旧ログの Metro バンドル表示は12.369秒だった。ネイティブコンパイルとリンクの個別経過時間は旧ログから確定できない。

## 計測方法

- 各工程とキャッシュの復元・保存は Actions のジョブ工程時刻で比較する。全体は実行開始から完了までを記録する。
- Xcode の `-showBuildTimingSummary` でコンパイル、リンク等の集計を取得する。並列タスクの合計秒数は経過時間とは異なる。
- ログのタスク集計とプロセス時間は別々に解析する。診断スクリプトの回帰試験は `python3 -m unittest discover -s .github/scripts -p 'test_ios_*.py'` で実行し、macOS の CI でもビルド前に確認する。
- Metro の表示時間、シミュレータへのインストール時間を別に記録する。ログと `build-metrics.json` は既存の試験成果物に含める。
- 同じコミットでキャッシュなしの初回と、保存成功後の再実行を比較する。ヒット、保存時間、テスト件数と結果を記録する。

## キャッシュと安全性

npm と CocoaPods はダウンロードキャッシュを使用し、依存関係のインストールと検証は毎回実行する。シミュレータの DerivedData は Xcode、SDK、OS、CPU、Node、CocoaPods、Ruby、作業パス、依存ロック、追跡対象ソースとビルド設定が一致する場合のみ復元する。復元後も Xcode ビルドと全 UI テストを実行する。実機向けコンパイルは毎回実行する。

実機向け Debug も、シミュレータとは別の DerivedData キーを使う。SDK・ツールチェーン・ソース・Podロック・開発ビルドと広告の設定が一致する場合だけ復元する。復元後も Xcode ビルドを実行する。

キャッシュ保存は成功時に限り、サイズとリポジトリ使用量を確認する。使用量を確認できない場合は保存しない。課金設定は変更しない。ソース変更時には DerivedData が無効になるため、効果は主に同一ソースの再実行に限られる。復元と保存の効果はCI実測前には確定できない。10分以内は測定目標であり、達成を保証しない。

## CI #17 の時間超過調査

[成功した #16](https://github.com/da11111111/tidyin/actions/runs/50042325584) の実機向け Debug は3分28秒だった。[#17 の4回目](https://github.com/da11111111/tidyin/actions/runs/50046662784/attempts/4) は20分14秒かかり、シミュレータービルド中にジョブ全体の25分制限に達した。ZIPFoundation は中断時にコンパイル中だった。主要な依存ライブラリのコンパイル件数は両実行で同じだった。

両実行の Xcode は26.6、macOS は26.7.3。ランナーイメージは #16 が `20261207.0551.1`、#17 が `20261215.0569.1` だった。#17 では Debug 中にシミュレーターが起動していた。ログだけではイメージ更新と起動負荷の寄与を確定できない。

シミュレーター起動を実機向け Debug の後に移し、Debug の経過時間・CPU時間・最大常駐メモリを `/usr/bin/time -lp` で記録する。値はビルドログと `build-metrics.json` の `process_resources` に保存する。最大常駐メモリは全プロセスの同時使用量の合計ではない。

実機向け Debug の実行中は30秒ごとにビルド関連プロセスのCPU使用率、常駐メモリ、経過時間を記録する。詳細は `product-debug-processes.jsonl` に保存する。コマンド引数は収集しない。CPU使用率は `ps` の値であり、合計は100%を超える場合がある。

## CI #19 のコンパイル失敗

[CI #19](https://github.com/da11111111/tidyin/actions/runs/50062261292) は `Monetization.swift` の `GoogleUserMessagingPlatform` を解決できず、実機向け Debug で失敗した。CocoaPods のパッケージ名は `GoogleUserMessagingPlatform`、配布されたフレームワークと Swift モジュール名は `UserMessagingPlatform`。インポートを修正し、回帰テストを追加した。

固定版の Google SDK 配布ファイルのヘッダーと公開手順を照合し、広告 SDK の非同期初期化完了を待つよう変更した。SDK のクラッシュ報告は無効化した。ローカルの型チェック、lint、単体試験63件、計測処理の試験2件と Swift 構文解析を確認した。Xcode の再コンパイル、シミュレーター、実機は未確認。

- [Google UMP 設定](https://developers.google.com/admob/ios/privacy)
- [Google SDK の初期化](https://developers.google.com/admob/ios/quick-start)
- [Google SDK のクラッシュ報告設定](https://developers.google.com/admob/ios/global-settings)

## シミュレーターの Keychain 検証

CI #25 では画面テスト11件が失敗し、診断ログに起動時の Keychain エラー `-34018` が記録された。シミュレーター向け製品ビルドが `CODE_SIGNING_ALLOWED=NO` だったため、ローカル署名を使う設定に変更した。実機向けIPAの署名なし設定は変更しない。修正後の起動と画面テストは CI で確認する。Apple の [Keychain エラー説明](https://developer.apple.com/documentation/security/errsecmissingentitlement) を参照。

CI #27 の2回目では画面テスト10件が合格した。残る1件は、ごみ箱画面で復元後に設定画面へ戻らず、非表示のライブラリタブを探して失敗した。テストで設定画面に戻ってからライブラリタブを開くよう修正した。再実行結果は未確認。
