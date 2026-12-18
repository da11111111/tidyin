---
name: tidyin-expo-server-logs
description: tidyinのiOS実機向けExpo/Metro開発サーバーのログを取得・保存・追跡するときに使用します。Fast Refresh中の端末エラーを調べる際も、まずサーバーログと接続を確認します。
---

# Expo開発サーバーログの取得と追跡

このSkillの目的は、ログを後から確認できる状態でサーバーを動かし、実機のエラー発生時刻とサーバー出力を照合することです。`/status`や端末一覧だけを見てログを確認したと扱わないでください。

対象確認: 作業開始前に現在の作業ディレクトリで `git remote get-url origin` を実行し、GitHubの da11111111/tidyin リポジトリであることを確認する。一致しない、取得できない、または不明な場合はこのSkillを適用せず、変更・公開範囲操作・CI操作を行わない。これは指示による制約であり強制的なアクセス制御ではない。

## 起動前

1. tidyinの作業ツリーと配信元を確認します。`git remote get-url origin`、`git rev-parse --show-toplevel`、`git rev-parse HEAD`、`git status --short --branch`を記録します。インストール済みDevelopment Buildと開発サーバーのソース版が違わないか確認します。
2. 既定ポート8081の待受PIDとコマンドラインを調べます。別プロセスや別作業ツリーのサーバーなら二重起動しません。ユーザーのサーバーを止める必要がある場合は、対象PIDの実行パスを確認し、該当サーバーだけを終了します。
3. サーバーはCodexが出力を読み取れるフォアグラウンドのツールセッションで起動し、返されたセッションIDを保持します。`Start-Process`などで出力先から切り離しません。

## ログを保存して起動する

PowerShellから既存ランチャーを実行するときは、標準出力とエラー出力を同時に表示・保存します。保存先はローカルの`Desktop\tidyin\サーバー起動\ログ`とし、実行ごとに時刻付きファイルを作ります。

```powershell
$launcher = Join-Path $HOME 'Desktop\tidyin\サーバー起動\start-tidyin-dev-server.ps1'
$logDir = Join-Path $HOME 'Desktop\tidyin\サーバー起動\ログ'
New-Item -ItemType Directory -Path $logDir -Force | Out-Null
$logFile = Join-Path $logDir ("expo-" + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.log')
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $launcher 2>&1 | Tee-Object -FilePath $logFile -Append
```

ツールセッションから起動した場合、ログを保存するパイプと同じセッションを監視します。アプリを再読み込みしてエラーを再現した時刻に`write_stdin`等でそのセッションの新しい出力を取得します。セッションIDが変わったら現在のIDを使います。

ユーザーがショートカットから既に起動している場合、まず開いているコンソール画面とプロセスを調べます。過去の標準出力は後からプロセス一覧やHTTPエンドポイントから復元できません。ログファイルがない、コンソールも読めない場合は、その制約を説明し、対象サーバーを確認したうえでログ保存付きの再起動を行って次の再現を捕捉します。既に接続中のサーバーに別サーバーを重ねて起動しません。

保存済みログは次で確認できます。

```powershell
Get-Content -LiteralPath $logFile -Tail 200
Get-Content -LiteralPath $logFile -Wait -Tail 100
Select-String -LiteralPath $logFile -Pattern 'error|exception|failed|bundled|warning' -CaseSensitive:$false
```

原因を調べるときは一致行だけでなく、その前後を含むスタック全体を保持します。エラー時刻、作業ツリーのコミット、サーバー起動時刻、端末の再読み込み時刻を対応付けます。

## 接続確認とログの限界

- `http://127.0.0.1:8081/status`の`packager-status:running`はサーバー稼働の確認です。
- `http://127.0.0.1:8081/json/list`はDevelopment Buildの接続確認です。端末名やアプリIDがあっても、Reactの例外本文や過去のエラーが保存されているとは限りません。
- Metroのログにエラーが出ないときは、端末のRender Error画面にある`Copy`の出力か、`/json/list`が返す該当端末の`devToolsFrontendUrl`を使ったReact Native DevToolsのConsoleを確認します。接続一覧だけを根拠に「エラー内容は取得できない」と結論しません。
- Metroが出すJavaScriptバンドルのエラーと、iOSネイティブのクラッシュログは別です。後者はMetro標準出力に現れると仮定せず、利用可能なApple端末診断ログを調べます。
- ログにはローカルパス等が含まれる場合があります。保存はローカルに限定し、ユーザーが指定しない限りGitHub、チャット、外部サービスへアップロードしません。
- Fast Refreshで反映するのはJavaScript/TypeScriptです。Swiftやネイティブ依存の変更が原因と分かるまでは、IPA再生成やCIを調査の初手にしません。

## 終了時の記録

ログファイルの場所、対象コミット、実機接続の成否、再現時のサーバー出力、未取得の診断情報を報告します。確認していない例外内容を推測で埋めません。ユーザーが継続利用中のサーバーは、停止を依頼されていなければ動作状態を保ちます。
