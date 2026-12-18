---
name: tidyin-development
description: tidyinリポジトリで実装、リファクタリング、不具合修正、UI・仕様・依存関係・CIの変更、テスト、リリースを行うときに使用します。
---

対象確認: 作業開始前に現在の作業ディレクトリで `git remote get-url origin` を実行し、GitHubの da11111111/tidyin リポジトリであることを確認する。一致しない、取得できない、または不明な場合はこのSkillを適用せず、変更・公開範囲操作・CI操作を行わない。これは指示による制約であり強制的なアクセス制御ではない。

# tidyinの開発手順

1. ルートの `AGENTS.md`、`spec/AGENTS.md`、`spec/INDEX.md`、対象仕様ID、`TBD.md`での分類、関連する`TEST_SPEC.md`の項目を読みます。
2. `spec/DECISION_REGISTER.json`で変更に関係する決定を確認します。ユーザーが新たに確定した決定を記録し、正式な反映先を更新します。推測や技術検証結果を製品仕様として確定しません。
3. ブランチの作成・push・マージ・リリース操作では[tidyin-branch-strategy Skill](../tidyin-branch-strategy/SKILL.md)、PR作成では[tidyin-pr-creation Skill](../tidyin-pr-creation/SKILL.md)、GitHub Actionsの実行・監視では[tidyin-ci-operations Skill](../tidyin-ci-operations/SKILL.md)、工数見積もりと進捗報告では[tidyin-progress-reporting Skill](../tidyin-progress-reporting/SKILL.md)を使います。仕様書だけの作業は`_docs`ブランチ、コード・テスト・CI・スクリプトの作業は`_implementation`ブランチで行います。関係のない作業ツリーの変更を上書き・破棄しません。
4. 確定済みの動作を維持します。エラーには原因を調べられる診断情報を返し、失敗時の情報を保持します。正常系と関連する異常系のテストを追加します。テストを通すために既存テストを弱めません。
5. 作業中は`npm run check:governance`と対象を絞ったテストを実行します。プッシュ前に`npm run check:build`を実行します。CIはフェーズ最終状態で実行し、結果と成果物を確認します。
6. 未解決事項と未検証のプラットフォーム動作をそのまま記録します。実施していないテスト、ビルド、Simulator試験、実機試験を実施済みと報告しません。
7. `main`へ直接プッシュしません。`spec/BRANCH_STRATEGY.md`に従い、mainへの反映はユーザー本人のリリース判定後に行います。

管理検査ツールは文書リンク、索引収録、要件ID対応表の構造、決定記録の必須項目を検査します。コードとテストの対応が内容上妥当かどうかまでは判定しないため、対応表を確認し、影響する動作をテストします。
