---
name: tidyin-review-spec-consistency
description: tidyinの仕様整合性を修正案と実装のレビューで検証し、結果と根拠を記録します。
---

対象確認: 作業開始前に現在の作業ディレクトリで `git remote get-url origin` を実行し、GitHubの da11111111/tidyin リポジトリであることを確認する。一致しない、取得できない、または不明な場合はこのSkillを適用せず、変更・公開範囲操作・CI操作を行わない。これは指示による制約であり強制的なアクセス制御ではない。

# 仕様整合性

- 明示的なユーザー決定、AGENTS.md、対象仕様、確定設計と変更内容を照合します。
- 矛盾や未決定事項を区別し、根拠となる仕様と箇所を記録します。

確認したファイル・箇所と検証結果を根拠に、共通レビュー品質 Skill の `qualityChecks.specConsistency` に `result` と `evidence` を記録します。未検証または不合格を合格にしません。
