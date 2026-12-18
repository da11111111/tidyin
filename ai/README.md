# 公式Pluginへの段階移行

製品仕様・実装・CI・既存Rulesは維持する。ai/ に検証用Pluginを配置し、PR #5/#6 は保留する。正式移行は受入試験合格後の別PRで行う。

公式仕様: https://developers.openai.com/plugins/build/plugins

## Windowsでの登録
前提: Git、Node.js 22.13以上、Plugin対応Codex CLIとデスクトップ。git --version、node --version、codex --version、codex plugin marketplace --help を確認する。
通常の作業cloneとは別に管理cloneを用意する。以下のPowerShellで両PRの差分を統合した検証コミット、または正式承認済みの統合コミットの完全SHAを指定する（検証段階ではレビュー対象SHAを明示する）。
```powershell
git clone https://github.com/da11111111/tidyin.git tidyin-control
Set-Location tidyin-control
git fetch origin
$sha = Read-Host '承認済みの40桁SHA'
if ($sha -notmatch '^[0-9a-fA-F]{40}
git rev-parse HEAD
codex plugin marketplace add .
codex plugin marketplace list
```
同梱の .agents/plugins/marketplace.json が ai/ を指す。デスクトップを再起動し、tidyin-control marketplaceから手動インストールし、Hookを /hooks または設定画面で確認し信頼する。管理cloneを作業用に使わない。既存の個人marketplaceを上書きしない。

## 更新・復旧
管理cloneで新しい承認済みSHAへ切り替え、`codex plugin marketplace upgrade tidyin-control` を実行し、デスクトップでPluginを再インストール・再信頼して新規セッションを開始する。旧SHAを記録し、失敗時は旧SHAへ戻して同じ操作を行う。キャッシュの実際の更新・復旧は受入試験で確認する。GitHub上の承認とローカルcheckoutの一致を確認する。

## 受入試験
- 旧ブランチで5 Skillが利用可能、SessionStartと禁止操作検知が機能する。
- developで既存Skill/Hookとの重複を確認する。両方有効な場合は並行実行されるため、専用の検証cloneで既存 .codex/hooks.json を一時的にclone外へ退避し、新規セッションでPluginのみを検証する。終了時に元のファイルを復元し、git statusで差分がないことを確認してPluginを無効化する。通常作業cloneでは変更しない。正式移行はPluginを正本とし、旧Hookの削除と品質検査の変更を別PRで行う。
- 無関係repoではrouterが起動しても対象処理をスキップする。Skillはユーザー単位で見える可能性があるため対象repo確認を必須とする。
- 更新・復旧、Windowsパス、既存品質ゲートを確認する。
- node --test ai/tests/*.test.mjs と product の npm run check:build の結果、Codexバージョン、SHA、実機結果を記録する。

RulesのPlugin自動登録は未確認のため .codex/rules を維持する。旧ブランチにRulesが存在しない場合は今回のPluginでは復元されない。旧ブランチのRules同等性は正式移行の必須条件とし、ユーザーレベルRulesの適用範囲・重複・復旧を別途設計し承認を得るまで移行完了としない。既存PR #5/#6 の終了判断は上記合格後。

## インストール内容の照合
公式仕様ではローカルPluginはキャッシュからロードされる。checkout SHAだけでは不十分なため、管理cloneの ai/ と `~/.codex/plugins/cache/tidyin-control/tidyin-development/local/`（CODEX_HOMEを変更した場合は実際の配置を確認）の plugin.json、skills/、hooks/ の相対パス一覧とSHA-256を比較する。PowerShellの Get-FileHash -Algorithm SHA256 を使用し、欠落・余分なファイル・不一致があれば不合格。更新後と旧SHAへの復旧後にも比較し、新規セッションでHookを確認する。キャッシュを直接書き換えない。Skillの対象確認は指示であり強制的なアクセス制御ではない。
) { throw 'SHAが不正です' }
git checkout --detach $sha
if ($LASTEXITCODE -ne 0) { throw 'checkout失敗' }
git rev-parse HEAD
codex plugin marketplace add .
codex plugin marketplace list
```
同梱の .agents/plugins/marketplace.json が ai/ を指す。デスクトップを再起動し、tidyin-control marketplaceから手動インストールし、Hookを信頼する。管理cloneを作業用に使わない。既存の個人marketplaceを上書きしない。

## 更新・復旧
管理cloneで新しい承認済みSHAへ切り替え、`codex plugin marketplace upgrade tidyin-control` を実行し、デスクトップでPluginを再インストール・再信頼して新規セッションを開始する。旧SHAを記録し、失敗時は旧SHAへ戻して同じ操作を行う。キャッシュの実際の更新・復旧は受入試験で確認する。GitHub上の承認とローカルcheckoutの一致を確認する。

## 受入試験
- 旧ブランチで5 Skillが利用可能、SessionStartと禁止操作検知が機能する。
- developで既存Skill/Hookとの重複を確認する。重複が残る場合は正式移行不可。検証後はPluginを無効化し既存配置に戻す。
- 無関係repoではrouterが起動しても対象処理をスキップする。Skillはユーザー単位で見える可能性があるため対象repo確認を必須とする。
- 更新・復旧、Windowsパス、既存品質ゲートを確認する。
- node --test ai/tests/*.test.mjs と product の npm run check:build の結果、Codexバージョン、SHA、実機結果を記録する。

RulesのPlugin自動登録は未確認のため .codex/rules を維持する。既存PR #5/#6 の終了判断は上記合格後。

## インストール内容の照合
公式仕様ではローカルPluginはキャッシュからロードされる。checkout SHAだけでは不十分なため、管理cloneの ai/ と `~/.codex/plugins/cache/tidyin-control/tidyin-development/local/`（CODEX_HOMEを変更した場合は実際の配置を確認）の plugin.json、skills/、hooks/ の相対パス一覧とSHA-256を比較する。PowerShellの Get-FileHash -Algorithm SHA256 を使用し、欠落・余分なファイル・不一致があれば不合格。更新後と旧SHAへの復旧後にも比較し、新規セッションでHookを確認する。キャッシュを直接書き換えない。Skillの対象確認は指示であり強制的なアクセス制御ではない。

PreToolUseはtool_input.workdirが提供されれば優先し、なければセッションcwdを使用する。シェル内のcd、git -C、別プロセスやAPIによる操作は完全には追跡できない。Hookは補助であり、既存CIとGit品質ゲートを維持する。SessionStartは全イベントを対象にする。
