# tidyin

製品仕様の唯一の正本は [`spec/`](spec/INDEX.md) です。変更前に本ファイル、索引、対象IDの仕様・テストを確認してください。仕様の優先順位と未決定事項の扱いは [`spec/AGENTS.md`](spec/AGENTS.md) に従います。

各開発依頼では既存の specification と implementation を使い、修正案の作成、独立レビュー、設計確定、実装と検証、仕様担当による実装レビュー、メインの最終確認の順に進めます。差し戻しは承認まで繰り返します。Hook は段階と変更内容を照合します。詳細は [tidyin-development Skill](ai/skills/tidyin-development/SKILL.md) と [管理設計](spec/AI_DEVELOPMENT_GOVERNANCE.md) を参照してください。
作業ブランチは `develop` から目的別に作成します。仕様・指示書の変更は `phaseNN_<purpose>_docs`、コード・検査・CIの変更は `phaseNN_<purpose>_implementation` に分離します。統合時に両方を合わせて検証します。詳細は [`spec/BRANCH_STRATEGY.md`](spec/BRANCH_STRATEGY.md) を参照してください。

PRを作成してCIを確認した後も、ユーザーが明示的にマージを許可するまではマージしません。ブランチ操作は [tidyin-branch-strategy Skill](ai/skills/tidyin-branch-strategy/SKILL.md)、PR作成は [tidyin-pr-creation Skill](ai/skills/tidyin-pr-creation/SKILL.md)、GitHub Actions起動時のworkflow_dispatch入力は [tidyin-ci-start Skill](ai/skills/tidyin-ci-start/SKILL.md)、公開範囲・監視・Artifact取得は [tidyin-ci-operations Skill](ai/skills/tidyin-ci-operations/SKILL.md)、工数見積もりと進捗報告は [tidyin-progress-reporting Skill](ai/skills/tidyin-progress-reporting/SKILL.md) に従います。

AndroidはiOSがApp Storeで一般公開された後に再開します。iOSのフェーズ最終確認はGitHub ActionsとSimulatorを用い、実機確認結果と分けて記録します。追加課金上限を変更しません。

mainへの反映は、ユーザーがリリースを明示的に判定した場合だけ行います。developからmainへ直接反映せず、`main` 起点のバージョン付きreleaseブランチに対象コミットをチェリーピックします。

既存の処理を変える前に、今の動きを固定するテストを追加して変更前のコードで合格させ、変更後も同じテストが合格することを確認します（詳細は tidyin-development Skill）。

実装作業では `product` の `npm run check:build` を実行します。設定済みpre-pushとGitHub Actionsの検査は省略しません。CIはフェーズ最終コミットで確認し、失敗時は原因を追って修正します。

GitHub Actions実行時は、ユーザーから継続的に許可されている手順に従い、必要に応じてリポジトリを一時公開し、関連する全CIが終了した後に必ず非公開へ戻します。この手順の再承認は求めません。公開状態は実行前後にGitHubから確認し、Actionsの課金上限は変更しません。詳細は `tidyin-ci-operations` Skillを参照してください。

実ファイルの安全、例外診断、SOLID、自動テストについては [`spec/AGENTS.md`](spec/AGENTS.md) と関連するSkillに従います。詳細手順は `ai/skills/`、確定仕様は `spec/` に置きます。Codex HooksやRulesは検査補助であり、GitHubサーバー側保護の代替とは扱いません。
