# tidyin

製品仕様の唯一の正本は [`spec/`](spec/INDEX.md) です。変更前に本ファイル、索引、対象IDの仕様・テストを確認してください。仕様の優先順位と未決定事項の扱いは [`spec/AGENTS.md`](spec/AGENTS.md) に従います。

作業ブランチは `develop` から目的別に作成します。仕様・指示書の変更は `phaseNN_<purpose>_docs`、コード・検査・CIの変更は `phaseNN_<purpose>_implementation` に分離します。統合時に両方を合わせて検証します。詳細は [`spec/BRANCH_STRATEGY.md`](spec/BRANCH_STRATEGY.md) を参照してください。

PRを作成してCIを確認した後も、ユーザーが明示的にマージを許可するまではマージしません。ブランチ操作は [tidyin-branch-strategy Skill](ai/skills/tidyin-branch-strategy/SKILL.md)、PR作成は [tidyin-pr-creation Skill](ai/skills/tidyin-pr-creation/SKILL.md)、GitHub Actions起動時のworkflow_dispatch入力は [tidyin-ci-start Skill](ai/skills/tidyin-ci-start/SKILL.md)、公開範囲・監視・Artifact取得は [tidyin-ci-operations Skill](ai/skills/tidyin-ci-operations/SKILL.md)、工数見積もりと進捗報告は [tidyin-progress-reporting Skill](ai/skills/tidyin-progress-reporting/SKILL.md) に従います。

AndroidはiOSがApp Storeで一般公開された後に再開します。iOSのフェーズ最終確認はGitHub ActionsとSimulatorを用い、実機確認結果と分けて記録します。追加課金上限を変更しません。

mainへの反映は、ユーザーがリリースを明示的に判定した場合だけ行います。developからmainへ直接反映せず、`main` 起点のバージョン付きreleaseブランチに対象コミットをチェリーピックします。

既存の処理を変える前に、今の動きを固定するテストを追加して変更前のコードで合格させ、変更後も同じテストが合格することを確認します（詳細は tidyin-development Skill）。

実装作業では `product` の `npm run check:build` を実行します。設定済みpre-pushとGitHub Actionsの検査は省略しません。CIはフェーズ最終コミットで確認し、失敗時は原因を追って修正します。

不具合の調査では、次に起きそうな失敗まで予測して、IPAを作る前に診断ログを仕込みます。1回のIPAで原因を切り分けられる状態にし、変更のたびにIPAを作って実機確認を繰り返しません。ネイティブの変更はまとめて1回のIPAにします。ログにファイル名・パス・個人データは記録しません。

GitHub Actions実行時は、ユーザーから継続的に許可されている手順に従い、必要に応じてリポジトリを一時公開し、関連する全CIが終了した後に必ず非公開へ戻します。この手順の再承認は求めません。公開状態は実行前後にGitHubから確認し、Actionsの課金上限は変更しません。詳細は `tidyin-ci-operations` Skillを参照してください。

実ファイルの安全、例外診断、SOLID、自動テストについては [`spec/AGENTS.md`](spec/AGENTS.md) と関連するSkillに従います。詳細手順は `ai/skills/`、確定仕様は `spec/` に置きます。

## スキル（作業を始める前に必ず読む）

次の作業は、手を動かす前に該当する `SKILL.md` を全文読みます。会話の途中で同じ作業に戻るときも、内容が手元になければ読み直します。

| 作業 | 読むファイル |
|---|---|
| 実装、不具合修正、UI・仕様の変更 | [tidyin-development](ai/skills/tidyin-development/SKILL.md) |
| ブランチ、push、マージ、リリース | [tidyin-branch-strategy](ai/skills/tidyin-branch-strategy/SKILL.md) |
| Pull Requestの作成 | [tidyin-pr-creation](ai/skills/tidyin-pr-creation/SKILL.md) と [tidyin-ci-operations](ai/skills/tidyin-ci-operations/SKILL.md) |
| GitHub Actionsの起動 | [tidyin-ci-start](ai/skills/tidyin-ci-start/SKILL.md) |
| CIの監視、公開範囲、IPAの取得（Codemagicを含む） | [tidyin-ci-operations](ai/skills/tidyin-ci-operations/SKILL.md) |
| 端末やMetroのログ | [tidyin-expo-server-logs](ai/skills/tidyin-expo-server-logs/SKILL.md) |
| 見積もりと進捗の報告 | [tidyin-progress-reporting](ai/skills/tidyin-progress-reporting/SKILL.md) |
| レビュー | [tidyin-review-quality](ai/skills/tidyin-review-quality/SKILL.md) と、そこに挙がる各スキル |

スキル内の「仕様担当と実装担当の段階承認」と「Hook と承認記録」はCodex専用のため適用しません。

## レビュー必須

実装を変えたら、push・PR作成・IPAビルド・CI起動の前に [tidyin-review-quality](ai/skills/tidyin-review-quality/SKILL.md) と7項目のスキルを読み、差分をレビューします。結果（`qualityChecks` と `unverified`）をJSONにし、`python -I -X utf8 .claude/hooks/require_skill.py record <作業ツリー> <JSON>` で記録します。`develop` と違う `product` で記録がないと、フックが操作を止めます。

## 仕様の適用ルール

@spec/AGENTS.md
