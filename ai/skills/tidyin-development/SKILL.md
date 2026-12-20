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

## 仕様担当と実装担当の並列作業

1. メインは各開発依頼で対象リポジトリと既存指示を確認し、ユーザーの依頼、確定要件、対象ID、変更範囲、禁止事項、合格条件、基準SHAと作業ブランチを共通ブリーフにまとめます。未決定事項は確定要件に含めません。
2. `specification` と `implementation` を同一セッションで起動し、同じブリーフを渡して並列に開始します。仕様担当は関連仕様・決定記録を読み、必要な文書更新を `_docs` ブランチで行います。変更不要なら根拠と確認先を返します。実装担当は現行コードを調査し、`_implementation` ブランチで製品コード・テストを変更してセルフレビューします。互いのファイルを編集せず、同じファイルが必要になった場合はメインが担当を割り当てます。
3. 各担当は差分、対象ID、実施した検査と結果、未検証事項、ブロッカーをメインへ返します。仕様判断が必要な箇所は保留し、独立して進められる調査・作業を続けます。追加要件が確定したらメインが両担当に同じ更新を共有します。
4. メインは両担当の完了を待ち、仕様・決定記録・コード・テストの整合と未解決事項を確認します。不一致や失敗は該当担当へ戻し、必要な修正と再検査後に統合状態で `npm run check:build` を実行します。未検証を合格とせず、PR・push・マージは既存の許可手順に従います。
5. 役割定義はプロジェクトの `.codex/agents/` にある `specification` と `implementation` です。Plugin manifest に Subagent 定義を登録する公式欄は確認されていません。委譲はメインが Codex の Subagent 機能で行います。利用できない場合はその旨を報告し、並列実行したと記録しません。

Hook は `UserPromptSubmit` で指示ごとの `turn_id` に新しい記録を開始します。子の `turn_id` は親と異なる場合があるため、`session_id` と `agent_id` を使って `SubagentStart`・`SubagentStop` を親の記録に関連づけます。`PreToolUse` は両担当が未起動のとき対応する書込みを拒否し、両担当の完了前は `git commit`・`git push` を拒否します。`Stop` は両担当の完了記録がない場合に継続を要求します。担当は最終報告に定められた完了記号を単独行で返します。メインは再開時に不足分を確認し、両担当の結果と仕様・実装・検査結果を照合してから完了します。終了記録だけで成功とは判断しません。

公式仕様は [Subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents) と [Hooks](https://learn.chatgpt.com/docs/hooks) を参照します。`SubagentStart` は起動後に発火し、Hook 自体は担当を起動できません。非管理 Hook の信頼、対応するツール経路、プロジェクトの検出に依存します。シェル内の間接操作・非対応ツール・Hook 障害では阻止できない場合があります。Git pre-push、CI、ブランチ保護を維持し、メインが実行記録を照合します。`Stop` の継続要求は新しいプロンプトを生成し得るため、継続時も元の未完了作業を確認します。
