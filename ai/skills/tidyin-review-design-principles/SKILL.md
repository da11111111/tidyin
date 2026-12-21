---
name: tidyin-review-design-principles
description: tidyinの設計原則を修正案と実装のレビューで検証し、結果と根拠を記録します。
---

対象確認: 作業開始前に現在の作業ディレクトリで `git remote get-url origin` を実行し、GitHubの da11111111/tidyin リポジトリであることを確認する。一致しない、取得できない、または不明な場合はこのSkillを適用せず、変更・公開範囲操作・CI操作を行わない。これは指示による制約であり強制的なアクセス制御ではない。

# 設計原則

- SOLID・DRY・KISS・YAGNI の設計原則に照らし、責務の分離、依存方向、重複、複雑さ、不要な拡張を確認します。
- 変更が既存の境界や抽象化を保つか、根拠となる設計と差分を確認します。

確認したファイル・箇所と検証結果を根拠に、共通レビュー品質 Skill の `qualityChecks.designPrinciples` に `result` と `evidence` を記録します。未検証または不合格を合格にしません。
