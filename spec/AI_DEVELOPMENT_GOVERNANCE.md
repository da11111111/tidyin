# AI駆動開発の管理設計

## 管理責務

| 仕組み | 管理する内容 | 正式な場所 |
|---|---|---|
| グローバルAGENTS | 全案件に共通する応答・安全方針 | `C:/Users/da101/.codex/AGENTS.md`。ユーザー環境固有 |
| プロジェクトAGENTS | tidyinの最小作業方針と参照先 | リポジトリ直下 `AGENTS.md` |
| 仕様AGENTS・索引 | 仕様の優先順位、対象資料の選択 | `spec/AGENTS.md`、`spec/INDEX.md` |
| 製品仕様 | 確定要件・未決定事項・設計・操作・テスト | `spec/` のみ。詳細はINDEX.md |
| ユーザー決定事項 | 内容、日時、根拠、正式反映先、反映・検証・Git・統合状態 | `spec/DECISION_REGISTER.json` |
| Skills | 繰り返し使う具体的な作業手順 | `ai/skills/` |
| Codex Hooks | セッション案内、ターン単位の Subagent 起動・終了記録、対応ツールの事前検査と終了時の継続要求 | `ai/hooks/hooks.json` と `ai/hooks/` |
| Codex Rules | 対象コマンドの禁止・確認要求 | `.codex/rules/`。Codexの実験的コマンドポリシー |
| Codex Sandbox | ローカルコマンドのファイル・ネットワーク権限 | Codexユーザー設定・ホスト実行環境。プロジェクトは危険な権限拡大を宣言しない |
| Git Hooks | 通常のpush前に品質事前検査 | `.githooks/` と `product/scripts/` |
| 自動テスト | 確定要件の実行可能な振る舞い検証 | `product/tests/`、`ios/UITests/` |
| Subagents | 各開発依頼の仕様確認・更新とコード変更・テストを分担 | `.codex/agents/*.toml` の `specification`・`implementation`。手順は `ai/skills/tidyin-development/SKILL.md` |
| GitHub Actions | PR向け軽量品質検査、明示起動のmacOSビルド | `.github/workflows/` |
| Branch Protection / Rulesets | サーバー側で直接更新・強制push・失敗CIを制限 | GitHub repository settings |
| Memory | 判断や経緯の補助情報 | Codexユーザー領域。製品仕様の根拠には使わない |
| MCP / Plugins | 外部サービスと追加機能への接続 | Codexユーザー設定。品質判定の正本にしない |
| Automations | 非同期・定期作業 | Codexユーザー領域。現在の有効状態を個別確認 |

同じルールを複数の場所に全文複製しません。AGENTSは要約とリンクに留め、決定事項は仕様、決定的な検査はコード、再利用手順はSkillで管理します。

ブランチ操作は `ai/skills/tidyin-branch-strategy/SKILL.md`、PR作成と本文確認は `ai/skills/tidyin-pr-creation/SKILL.md`、GitHub Actionsの起動・公開範囲切り替え・監視・遅延調査は `ai/skills/tidyin-ci-operations/SKILL.md`、工数見積もりと進捗報告は `ai/skills/tidyin-progress-reporting/SKILL.md` に手順を集約します。

## ディレクトリ

```text
AGENTS.md
ai/skills/<workflow>/SKILL.md
ai/hooks/hooks.json
ai/hooks/*.mjs
.codex/rules/*.rules
.github/workflows/quality-gate.yml
.github/workflows/ios-build.yml
.githooks/pre-push
product/scripts/check-governance.mjs
product/scripts/pre-push.mjs
product/tests/*.test.mjs
spec/INDEX.md
spec/TRACEABILITY.json
spec/AI_DEVELOPMENT_GOVERNANCE.md
spec/DECISION_REGISTER.json
spec/REQUIREMENTS.md
spec/TBD.md
spec/DESIGN.md
spec/DATABASE.md
spec/UI_DESIGN.md
spec/TEST_SPEC.md
spec/ROADMAP.md
spec/addenda/
```

`outputs/tidyin/spec/` はGit正本から作る参照用ミラーです。手編集した内容を正本として扱わず、同期検査で一致を確認します。外部の作業用コピーがない環境ではミラー検査を適用しません。

## 開発フロー

```text
依頼
  → メインが対象・要件・制約・合格条件を共通ブリーフに確定
  → specification と implementation に同じブリーフを渡して並列開始
      specification: 仕様・決定記録の確認と必要な更新（docs）
      implementation: コード確認・修正・テスト・セルフレビュー（implementation）
  → 両担当の完了後、メインが仕様・実装・テストを照合し不一致を修正
  → 対象に応じたテストとcheck:build
  → 通常pushはpre-pushが事前検査
  → PRの軽量品質CI（構文・型・Lint・単体テスト・仕様整合）
  → フェーズ終端のdevelopでiOS/macOSビルドと指定Simulator検証
  → 成果物と検証記録を確認
  → リリースはユーザー判定後にreleaseブランチで検証
  → 明示的なリリース判定がある場合のみmain反映
```

仕様・指示書のみの作業ブランチと、コード・テスト・CI用の作業ブランチを分けます。両者が依存するときは、統合用の作業ツリーに両ブランチを取り込み、統合状態で最後の検査をします。

## Subagent の分担と統合

- メインは各開発依頼の内容、確定要件、対象仕様ID、変更範囲、禁止事項、合格条件、基準SHA、各ブランチを一つのブリーフにまとめ、`specification` と `implementation` に同じ内容を渡して同一セッションで並列に開始します。途中の追加要件も両方へ共有します。
- `specification` は関連仕様・TBD・決定記録を確認し、必要な文書を `_docs` で更新します。変更不要のときも確認先と理由を返します。`implementation` は現行コードを確認し、`_implementation` で製品コード・テストを修正してセルフレビューします。互いのファイルを編集せず、競合する場合はメインが担当を割り当てます。
- 各担当は変更差分、対象ID、検査結果、未検証事項、ブロッカーを返します。メインは両方の完了を確認し、仕様・決定記録・実装・テストの整合を照合します。不一致や検査失敗は担当へ戻して修正し、統合状態で `check:build` を実行します。判断待ちは記録し、独立した作業を続けます。未実施を合格として扱いません。
- 役割定義は信頼済みプロジェクトの `.codex/agents/` に置きます。Codex の Subagent 機能と Skill／AGENTS の指示を用いて委譲します。Plugin manifest は役割定義の配布場所ではありません。機能が使えない場合は明示し、並列実行済みとは記録しません。
- `UserPromptSubmit` は指示ごとの `turn_id` に新規記録を開始します。子の `turn_id` は親と異なる場合があるため、`session_id` と `agent_id` を使い、`SubagentStart`・`SubagentStop` の記録を親の作業に関連づけます。両担当が起動するまで `PreToolUse` は対応する書込みを拒否し、両担当が定められた完了記号を最終報告に返すまで `git commit`・`git push` を拒否します。`Stop` は両担当の完了記録がなければ継続を要求します。未起動の異常系もテストします。`Stop` の継続要求は新しいプロンプトを生成し得るため、メインは元の作業と新しいターンを照合し、両担当の結果と仕様・実装・検査結果を確認してから完了します。
- [Codex Subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents) と [Hooks](https://learn.chatgpt.com/docs/hooks) を参照します。`SubagentStart` は開始後に発火し、Hook 自体は担当を起動できません。Hook は信頼設定と対応経路に依存し、間接的なシェル操作・非対応ツール・Hook 障害をすべて阻止できません。終了記録は成果の成功を証明しないため、メインが差分と検査結果を確認します。各担当の権限は親から継承され、ファイル分担は手順による制約です。並列作業はトークン消費と調整負荷が増えます。

## 自動検査と強制力

| 検査 | 実行時点 | 失敗時 | 回避可能性 |
|---|---|---|---|
| spec索引・参照・ID・決定事項検査 | `check:build`、pre-push、PR軽量CI | 対象コマンド/CIを失敗させる | 同じ権限でスクリプトや設定を変更できる。サーバー保護が必要 |
| 型・Lint・Nodeテスト | `check:build`、PR軽量CI | 非ゼロ終了 | テストやCI差分を弱められる。変更差分を検出するが十分性は保証しない |
| Expo設定・JSバンドル | full `check:build` と必要なCI | 非ゼロ終了 | 検査そのものを変更できる |
| Swift/Pods依存照合 | 事前検査、CI | 非ゼロ終了 | WindowsではXcodeコンパイルを代替できない |
| Git pre-push | 通常のローカルpush | push中止 | `--no-verify`、設定変更、フック改変で迂回可能 |
| Codex PreToolUse Hook | 対象ツール呼出し前 | 対応ツールならdenyを返す。両担当の未起動時は書込み、両担当の未完了時はコミット・pushを拒否 | 信頼済みプロジェクトでのみ読込。Hookの失敗は操作を止めない。別経路や管理者権限に対する強制境界ではない |
| Codex SubagentStart / SubagentStop / Stop | 担当の起動・終了、メインの終了時 | ターンごとの起動・終了を記録し、未完了ならStopで継続を要求 | 起動後の記録。終了は成功の証明ではなく、障害・非対応経路で記録が欠け得る |
| Codex Rules | 外部実行ポリシー評価 | `forbidden`または`prompt` | 実験的機能。前方一致の引数ルールであり、複合シェル・別ツール・別認証経路すべてを制御しない |
| GitHub PR check | PR更新時 | required statusならマージ不可 | protection設定を管理者が変更可能。管理者bypassの設定を確認する |
| Xcode/iOS Simulator | macOSの指定CI | CI失敗 | Windowsローカルのpush前には同等実行不可 |

Hooksはターン単位の記録、対応ツールの拒否と短い追加案内に使います。Hook出力・Skill説明・AGENTSを長い作業記録にせず、必要な仕様だけを読むことでコンテキストを抑えます。Hook障害時のfail-open制約を考慮し、最後の品質ゲートはGitHub側で行います。

## 仕様変更運用

1. `spec/INDEX.md` から対象IDと追加仕様を特定します。
2. 最新のユーザー決定、確定要件、未決定事項、技術検証を分けます。
3. 仕様が衝突する場合、関連する仕様変更を保留し、根拠をTBDに記録します。
4. 文書変更をdocsブランチ、コード・テスト変更をimplementationブランチへ分離します。
5. ユーザーが確定した仕様・開発方針・運用ルール・再発防止策を `DECISION_REGISTER.json` に登録し、対象の正式文書へ反映します。根拠を追えない内容は未確認として登録し、決定済み仕様へ昇格させません。
6. `npm run check:governance` と対象テストを実行し、統合状態で `npm run check:build` を実行します。

決定事項台帳は会話上の了承を完了扱いにせず、正式な文書反映、検証、Git保存、正式ブランチ統合の状態を別々に記録します。いずれかが未完了なら未反映として管理します。仕様IDから実装・テスト領域への初期対応付けは `TRACEABILITY.json` に記録します。各対応の意味上の妥当性は `pending_audit` として明示し、機械検査が意味上のカバレッジを保証するとは扱いません。未実装の機能を完成済みとして索引や検査結果に記載しません。

## 決定事項保存漏れの根本原因調査

2026-12-19に、2026-12-18のブランチ方針決定を追跡し、文書・Git・ブランチの反映状態を監査しました。根拠は `DECISION_REGISTER.json` とローカルCodex会話履歴です。

### 確認できた原因

- 決定原文は会話履歴から確認できましたが、会話から正式文書への転記と、その後の保存・統合を関連づける決定事項台帳がありませんでした。
- 仕様と実装を別ブランチで進める方針に対し、統合前の参照先欠落を検査する仕組みがありませんでした。各ブランチ単独の `AGENTS.md` と仕様書は、別ブランチに存在するファイルを保証できません。
- 管理計画には `check-governance.mjs` と要件・テスト対応台帳が予定として列挙されていましたが、実装・検査・CI接続が済んでいませんでした。計画書自体の参照を機械確認するゲートもありませんでした。
- 今回の自動監査では `spec/INDEX.md` が存在しない `TRACEABILITY.json` をリンクしていることと、決定事項台帳が存在しないことを検出しました。これは今回見つかった別の保存・参照漏れです。

### 参照切れの再現性と未確認事項

現在確認できる文書用ブランチでは `AGENTS.md` から `spec/BRANCH_STRATEGY.md` へのリンク先が存在するため、報告された過去の欠落状態をこの時点で再現できません。Git履歴には同文書を追加した `docs_branch-strategy` 上のコミットがありますが、当時の全作業ブランチと欠落していた参照先を完全には復元できていません。したがって、特定の編集操作や担当を原因として断定しません。

確定できる管理上の根本原因は、会話、作業ブランチ、正式仕様の間に反映・検証・統合を確認する仕組みがなく、存在確認を含む品質ゲートもなかったことです。`DECISION_REGISTER.json` に原文、根拠、反映先、各状態を記録し、参照検査と作業前ゲートを整備しています。新たな保存漏れが判明した場合も、個別文書の追記だけで終了せず、この共通機構に登録して検査します。

### 確認できたユーザー決定と保留事項

- リリース時に `main` 起点のリリースブランチを作り、`develop` の対象コミットをチェリーピックする決定と、`main` への反映はユーザー本人の明示的なリリース判定がある場合に限る決定は、会話履歴で確認できました。
- リリースブランチ名はユーザー提供のプロジェクト指示で `release_<OS>-<version>`、初回iOSは `release_ios-1.0.0` と確認できました。決定事項台帳・`BRANCH_STRATEGY.md`・TBDに反映しました。

## 不具合・再発防止

根本原因と影響範囲を特定し、修正、回帰テスト、適切な管理機構（仕様、スクリプト、Hook、Rule、CI）の順で反映します。AGENTSへの追記だけで完了扱いにしません。正常系・異常系の検査を実行し、実行結果と残存リスクを記録します。

## 作業開始・統合ゲート

作業開始前にルート `AGENTS.md`、`spec/AGENTS.md`、`spec/INDEX.md`、関連する決定事項とTBDを読みます。`DECISION_REGISTER.json` に対象の確定決定が存在しない、正式反映先が存在しない、反映状況が未反映・未確認、または関連仕様が食い違う場合は、該当範囲の実装・モック・統合を推測で進めません。独立した作業は継続し、保留事項を台帳へ記録します。

`check-governance.mjs` はMarkdownの参照、索引の収録、定義されたF/V/U/T IDと追跡台帳の一致、追跡先・正式反映先の存在、決定事項の必須メタデータ、Hook/Skill設定ファイルの存在を検査します。`TIDYIN_SPEC_MIRROR` が設定された場合は仕様写しとの一致も検査します。検査は `check:build`、通常のpre-push、PR品質ゲートへ接続します。develop・mainのサーバー保護設定は確認済みです。正式ブランチ統合前に現在の状態を再確認します。

## 新規環境への導入

1. `work/tidyin-github` を通常のGit checkoutとして取得し、`product` で `npm ci` を実行します。これにより既存 `prepare` が `.githooks/pre-push` を設定します。
2. `git config --get core.hooksPath` が `.githooks` であることを確認します。
3. [Plugin登録・更新・復旧手順](../ai/README.md) に従いPluginを導入する。CodexでGitリポジトリを信頼済みプロジェクトとして開き、PluginのHookと `.codex/rules/` を確認・信頼し、Codexを再起動します。PluginのHookとプロジェクトRulesの信頼状態を確認します。
4. `codex execpolicy check --rules .codex/rules/tidyin.rules -- <command>` でRulesを確認します。
5. `cd product; npm run check:build` を実行し、環境の静的検査結果を記録します。
6. GitHub側でPR向けワークフローのstatus checkを確認し、保護設定を適用します。ローカルだけではサーバー設定を復元できないため、設定状態を確認してから運用します。

## GitHubサーバー設定の確認記録

2026-12-19時点の `da11111111/tidyin` は公開リポジトリで、GitHub Actionsが有効です。CIのための一時的な公開と、関連する全実行終了後の非公開化はユーザーから継続許可されています。現在の公開状態はGitHubから都度取得し、この記録の状態を現在値として扱いません。

非公開リポジトリでCIを実行する場合は、一時公開してから開始し、関連する全runが終了した後、成功・失敗を問わず非公開へ戻します。`queued`または`in_progress`のCIが残っている間は公開状態を維持します。この操作の再承認は求めず、Actionsの課金上限・支払い設定・`main`は変更しません。実行手順と状態確認方法は `tidyin-ci-operations` Skillに従います。

| ブランチ | 設定 | 状態 |
|---|---|---|
| `develop` | PR必須、必須チェック `governance`、最新の基準ブランチを必須、管理者にも適用、承認者0人、force pushと削除を禁止 | 設定済み。人間レビューは要求しない |
| `main` | PR必須、必須チェック `governance`（app_id 15368）、最新の基準ブランチを必須、管理者にも適用、承認者0人、force pushと削除を禁止 | 設定済み。2026-12-19のユーザー提供gh API出力で確認 |

developの設定も同日のユーザー提供gh API出力で再確認済みです（必須チェックのapp_idはnull）。保護対象外のブランチやCI合格後の無断マージを防ぐ設定ではありません。Rulesは既存のものを維持し、独自復元・ユーザー全体への導入は行いません。正式移行ではRules単体ではなく、開発管理・品質保護全体の同等性を実機受入試験と統合CIで確認します。

`quality-gate.yml` は `develop`、`main`、`release_*`、`phase*_docs` を対象にPR時だけ実行する構成へ変更します。pushのたびにActionsを起動しません。必須チェックはPRの更新時に再実行され、developへの直接pushはブランチ保護が拒否します。

## 適用上の制約

- Codex Hooks/Rulesはプロジェクト信頼とホスト設定に依存し、同じGit cloneだけで有効化は完結しません。
- `danger-full-access`等の上位実行ポリシーはプロジェクトファイルだけで安全に弱められるとは限りません。実際の有効権限はCodexのPermission UI/ホストポリシーで確認します。
- 個人開発で別ユーザーによる独立レビューがない場合、CIで自分自身の仕様判断を承認済みに見せる設定は作りません。mainのリリース判定は引き続きユーザー本人が行います。
- 管理者はGitHub protectionを変更できるため、同じアカウントで動作するAIから設定を完全に隔離するには組織/アカウント上の別権限境界が必要です。
- GitHub設定変更と追加費用が関係する場合は現在のプラン・権限を確認します。設定が本人の作業を停止させる場合はその設定のみ保留します。
