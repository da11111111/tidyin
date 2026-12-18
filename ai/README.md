# 公式Pluginへの段階移行

承認済みの方針: 同一リポジトリの ai/ に AI 関連を集約する。製品仕様・実装・CIは変更しない。

第1段階は既存5 SkillとHookのPlugin化の検証。既存 .agents/skills、.codex/hooks、Rules は削除しない。重複有効化を避けるため、検証は既存プロジェクトHookがない旧ブランチで行う。RulesのPlugin自動登録は確認できていないため現状維持。

公式仕様: https://developers.openai.com/plugins/build/plugins

個人marketplaceから承認済みコミットをチェックアウトした別cloneの ai/ を登録し、Codex desktopで手動インストールする。Hookは別途信頼操作が必要。公開Pluginとして配布しない。更新時は承認済みコミットを確認し、再インストール・再信頼・新規セッションで確認する。キャッシュ更新とバージョン固定の実効性は実機検証事項。

受入条件: 旧ブランチで5 Skillが利用可能、Hookが動作、他リポジトリでHookが動作しない、既存品質ゲートが維持される、更新と復旧が可能。合格後に重複配置の解消を別PRで行う。既存PR #5/#6は保留。
