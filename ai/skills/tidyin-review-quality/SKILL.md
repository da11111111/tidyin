---
name: tidyin-review-quality
description: tidyinの修正案と実装の共通レビューで、必須の7つの品質 Skill を全文読み込み検証します。
---

対象確認: 作業開始前に現在の作業ディレクトリで `git remote get-url origin` を実行し、GitHubの da11111111/tidyin リポジトリであることを確認する。一致しない、取得できない、または不明な場合はこのSkillを適用せず、変更・公開範囲操作・CI操作を行わない。これは指示による制約であり強制的なアクセス制御ではない。

# 共通レビュー品質

## 実行手順

1. specification と implementation はレビューごとに、この入口と下記7つの `SKILL.md` を毎回全文読み込みます。いずれかの読込に失敗した場合はレビューを中止し、理由をメインに返します。
2. 対象の依頼、基準 SHA、仕様、修正案または実装差分、検証記録を確認します。変更後のファイルは全文を読み、関連コードも確認します。仕様担当は実装担当から独立して実装をレビューし、実装担当は仕様担当から独立して修正案をレビューします。修正案では検証計画、実装では実際の結果を確認します。
3. 7項目のそれぞれに結果と根拠を記録し、メインに返します。根拠には確認したファイル・箇所、実行した検査と結果などを記載します。
4. 段階ごとの既存3観点も検証します。必須項目が欠ける場合、根拠が空の場合、不合格または未検証の必須項目がある場合は承認せず、指摘を返します。修正後は変更後の全文と関連コードを再確認し、影響する検証とレビューを繰り返します。

## 毎回全文読む必須 Skill

- [設計原則](../tidyin-review-design-principles/SKILL.md)
- [仕様整合性](../tidyin-review-spec-consistency/SKILL.md)
- [デグレ防止](../tidyin-review-regression-prevention/SKILL.md)
- [コード品質](../tidyin-review-code-quality/SKILL.md)
- [安全性](../tidyin-review-safety/SKILL.md)
- [パフォーマンス](../tidyin-review-performance/SKILL.md)
- [テスト品質](../tidyin-review-test-quality/SKILL.md)

## 記録

レビュー JSON の `checks` に段階別の3観点を保持します。共通7項目は `qualityChecks` の `designPrinciples`、`specConsistency`、`regressionPrevention`、`codeQuality`、`safety`、`performance`、`testQuality` に記録します。各項目に `result`（`pass`、`fail`、`unverified`）と空でない `evidence` を指定します。`unverified` 配列には未検証事項を記載します。判定と根拠をメインに返し、差し戻し時は修正・再検証に必要な内容を添えます。
