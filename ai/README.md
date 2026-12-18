# 公式Pluginへの段階移行

製品仕様・実装・CI・既存Rulesは維持する。ai/ に検証用Pluginを配置し、PR #5/#6 は保留する。正式移行は受入試験合格後の別PRで行う。

公式仕様: https://developers.openai.com/plugins/build/plugins

## Windowsでの登録
通常の作業cloneとは別に管理cloneを用意する。以下のPowerShellで承認済みの完全SHAを指定する（検証段階ではレビュー対象SHAを明示する）。
```powershell
git clone https://github.com/da11111111/tidyin.git tidyin-control
Set-Location tidyin-control
git fetch origin
git checkout --detach <承認済みSHA>
git rev-parse HEAD
codex plugin marketplace add .
codex plugin marketplace list
```
同梱の .agents/plugins/marketplace.json が ai/ を指す。デスクトップを再起動し、tidyin-control marketplaceから手動インストールし、Hookを信頼する。管理cloneを作業用に使わない。既存の個人marketplaceを上書きしない。

## 更新・復旧
管理cloneで新しい承認済みSHAへ切り替え、marketplaceを更新し、デスクトップでPluginを再インストール・再信頼して新規セッションを開始する。旧SHAを記録し、失敗時は旧SHAへ戻して同じ操作を行う。キャッシュの実際の更新・復旧は受入試験で確認する。GitHub上の承認とローカルcheckoutの一致を確認する。

## 受入試験
- 旧ブランチで5 Skillが利用可能、SessionStartと禁止操作検知が機能する。
- developで既存Skill/Hookとの重複を確認する。重複が残る場合は正式移行不可。検証後はPluginを無効化し既存配置に戻す。
- 無関係repoではHookが実行されない。Skillはユーザー単位で見える可能性があるため対象repo確認を必須とする。
- 更新・復旧、Windowsパス、既存品質ゲートを確認する。
- node --test ai/tests/*.test.mjs と product の npm run check:build の結果、Codexバージョン、SHA、実機結果を記録する。

RulesのPlugin自動登録は未確認のため .codex/rules を維持する。既存PR #5/#6 の終了判断は上記合格後。