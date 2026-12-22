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
   - 既存の処理を変える（置き換え・作り直し・識別や照合の規則の変更を含む）ときは、**実装の前に**、影響する今の動きを固定するテストを追加し、変更前のコードで合格することを確認します。変更後に同じテストを実行し、変える予定の動き以外に差がないことを示します。
   - 固定するのは利用者から見える結果（例: 閉じると履歴に残る、お気に入りが一覧に出る）です。実データに近いDB（node:sqlite）で実際の処理を通し、差し替えるのはネイティブ境界だけにします。ソース文字列の一致だけで代用しません。
   - 保存形式や照合規則を変えるときは、**インストール済みの旧ビルドが返す値**と、変更前に保存されたデータの両方を条件に含めます。JavaScriptは再読み込みで反映され、ネイティブは新しいIPAまで旧いままです。
   - この端末で実行できない部分（Swiftのコンパイル、実機の操作）は、固定できていない範囲として報告します。
5. 作業中は`npm run check:governance`と対象を絞ったテストを実行します。プッシュ前に`npm run check:build`を実行します。CIはフェーズ最終状態で実行し、結果と成果物を確認します。
6. 未解決事項と未検証のプラットフォーム動作をそのまま記録します。実施していないテスト、ビルド、Simulator試験、実機試験を実施済みと報告しません。
7. `main`へ直接プッシュしません。`spec/BRANCH_STRATEGY.md`に従い、mainへの反映はユーザー本人のリリース判定後に行います。

管理検査ツールは文書リンク、索引収録、要件ID対応表の構造、決定記録の必須項目を検査します。コードとテストの対応が内容上妥当かどうかまでは判定しないため、対応表を確認し、影響する動作をテストします。

## 仕様担当と実装担当の段階承認

1. メインは依頼、対象ID、基準SHA、変更範囲、合格条件を共有し、既存の specification と implementation を利用します。
2. specification は仕様・コード・関連資料を調査し、根拠、影響範囲、検証項目を含む修正案を提出します。
3. implementation は技術的根拠、影響範囲、既存仕様との整合性を独立して確認します。指摘があれば差し戻し、修正案の再提出と再レビューを繰り返します。
4. 承認後、specification が設計書・決定事項・追跡表を更新し、修正案との整合を確認して設計を確定します。
5. implementation は確定設計に従い実装、テスト、セルフレビューを行い、検証結果を提出します。
6. specification は差分、設計との整合、テスト結果を独立してレビューします。差し戻し時は implementation が修正・再検証し、承認まで繰り返します。
7. メインは両レビューと検証結果、未検証事項を確認し、既存の承認手順に従ってコミット・pushします。マージとリリースには従来どおりユーザーの明示許可が必要です。

仕様用と実装用のブランチは既存の命名規則で分けます。段階承認は両方の差分を確認できる統合作業ツリーで管理し、最終検査は統合状態で行います。

両レビュー役は [共通レビュー品質 Skill](../tidyin-review-quality/SKILL.md) と入口に列挙された7つの Skill をレビューごとに毎回全文読み込み、失敗時は中止します。指定7項目は `qualityChecks`、段階別3観点は `checks` に結果と根拠を記録してメインに返します。未検証または不合格の必須項目は承認できません。

## Hook と承認記録

Hook は指示ごとに状態を作り、担当IDを起動記録と照合します。対応する編集経路では修正案の承認前の設計変更、設計確定前の実装、最終承認前のコミット・pushを拒否します。修正案または設計の内容が変わると関連承認を失効させます。実装差分が変わった場合も実装承認と最終承認を失効させます。

記録は作業ツリーの無視対象 .codex/workflow/ に置きます。各担当が JSON を作成し、リポジトリ直下から以下のコマンドを実行します。コマンドは対応する担当の Hook によって検査されます。

| 操作 | 担当 | 記録ファイルと必須項目 |
|---|---|---|
| node ai/hooks/workflow-command.mjs propose | specification | proposal.json の proposal、sources、impact、checks |
| node ai/hooks/workflow-command.mjs review-proposal | implementation | review-proposal.json の verdict と evidence |
| node ai/hooks/workflow-command.mjs seal | specification | seal.json の evidence |
| node ai/hooks/workflow-command.mjs verify | implementation | check:build を実行し verification.json を生成 |
| node ai/hooks/workflow-command.mjs submit | implementation | submit.json の selfReview |
| node ai/hooks/workflow-command.mjs review-implementation | specification | review-implementation.json の verdict と evidence |
| node ai/hooks/workflow-command.mjs finalize | メイン | finalize.json の evidence |

proposal は文章、sources・impact・checks とレビューの evidence は空でない文字列配列です。verdict は approve または changes を指定し、根拠に確認したファイル、判断理由、指摘と未検証事項を記載します。レビューには checks と unverified も記録します。修正案の checks は technical、impact、consistency、実装の checks は diff、design、tests を持ちます。各項目に result（pass、fail、unverified）と evidence を指定します。承認には全必須項目の pass が必要です。unverified は未検証事項の文字列配列で、ない場合は空配列です。seal と finalize の evidence、selfReview は文章です。承認・差し戻し・失効は audit.json に記録し、検証結果は verification.json と verification-history.jsonl に保存します。記録はローカルに残るため、必要な証跡は最終報告に要約してください。未実施や失敗した検証は承認条件を満たしません。

Hook は信頼設定と対応ツール経路に依存します。担当IDが取得できない環境では子のターンIDによる照合を試み、識別できない操作を拒否します。Hook障害、同一権限による記録改変、非対応経路は完全には防げません。Git Hook、CI、ブランチ保護を維持し、実際のCodex環境でも確認してください。

## 仕様と実装の公開

両方を変更した場合は、共通の基準SHAから作った独立した統合作業ツリーで承認と検証を行います。対応する docs・implementation 作業ツリーは同じ基準SHAでクリーンな状態にし、Git Hook と依存関係を準備します。メインは最終承認後に .codex/workflow/publish.json に docsBranch、implementationBranch、message を記録し、統合作業ツリーで node ai/hooks/workflow-command.mjs publish を実行します。Hook は最終承認の指紋を照合し、処理は差分を分けて通常のコミットとpushを行います。途中失敗時は publish-history.json を確認してください。既存の変更がある公開先では停止します。単一種別の変更は対応する作業ブランチで通常のコミット・pushを行えます。
