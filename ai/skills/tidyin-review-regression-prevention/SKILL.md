---
name: tidyin-review-regression-prevention
description: tidyinのデグレ防止を修正案と実装のレビューで検証し、結果と根拠を記録します。
---

対象確認: 作業開始前に現在の作業ディレクトリで `git remote get-url origin` を実行し、GitHubの da11111111/tidyin リポジトリであることを確認する。一致しない、取得できない、または不明な場合はこのSkillを適用せず、変更・公開範囲操作・CI操作を行わない。これは指示による制約であり強制的なアクセス制御ではない。

# デグレ防止

- 変更が既存動作や関連機能に及ぼす影響を確認します。
- 回帰テストの対象と結果を確認し、修正案では必要な検証計画を確認します。

確認したファイル・箇所と検証結果を根拠に、共通レビュー品質 Skill の `qualityChecks.regressionPrevention` に `result` と `evidence` を記録します。未検証または不合格を合格にしません。
