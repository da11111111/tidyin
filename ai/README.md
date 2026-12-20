# 公式Pluginへの段階移行

製品仕様・実装・CI・既存Rulesは維持する。ai/ に検証用Pluginを配置し、PR #5/#6 は保留する。旧構成削除PRは受入試験合格および開発管理・品質保護の同等性確認後にのみ統合する。

公式仕様: https://developers.openai.com/plugins/build/plugins

## Subagent の運用

既存の `tidyin-development` Skill が各開発依頼の `specification`・`implementation` への並列委譲と統合確認を案内します。役割定義は Plugin キャッシュではなく、作業リポジトリの `.codex/agents/` から Codex が読み込みます。対象リポジトリを信頼済みプロジェクトとして開き、新規セッションで両役割が利用できることを確認してください。旧ブランチに定義がない場合は、承認済みの定義があるブランチを利用します。

Plugin manifest は Subagent の自動起動を宣言しません。メインが Codex の Subagent 機能で同じ要件を両担当へ渡します。Hook は指示ごとの両担当の起動・完了を記録し、対応経路で両担当の起動前の書込みと完了前のコミット・push・終了を制限します。子のターンIDが親と異なる場合はセッションIDと担当IDで記録を関連づけます。信頼設定と実行経路に依存し、すべての操作や起動を保証しません。詳細は [開発手順](skills/tidyin-development/SKILL.md) と [管理設計](../spec/AI_DEVELOPMENT_GOVERNANCE.md) を参照してください。公式仕様は https://learn.chatgpt.com/docs/agent-configuration/subagents です。

## CI起動Skillと運用Skill

`ai/skills/tidyin-ci-start/SKILL.md` はCIの目的・対象コミット・workflow_dispatch入力を決め、正しい設定で起動する独立Skillです。IPAが必要な場合は `device_ipa=true` を必須とします。既存の `ai/skills/tidyin-ci-operations/SKILL.md` は公開範囲、run監視、Artifact取得、失敗調査を担当し、新規起動前にはCI起動Skillを参照します。二つのSkillを重複登録せず、両方とも同じPlugin内の `ai/skills/` から読み込みます。

## Windowsでの登録
前提: Git、Node.js 22.13以上、Plugin対応Codex CLIとデスクトップ。git --version、node --version、codex --version、codex plugin marketplace --help を確認する。
通常の作業cloneとは別に管理cloneを用意する。以下のPowerShellで両PRの差分を統合した検証コミット、または正式承認済みの統合コミットの完全SHAを指定する（検証段階ではレビュー対象SHAを明示する）。
```powershell
git clone https://github.com/da11111111/tidyin.git tidyin-control
Set-Location tidyin-control
git fetch origin
$sha = Read-Host '承認済みの40桁SHA'
if ($sha -notmatch '^[0-9a-fA-F]{40}$') { throw 'SHAが不正です' }
git checkout --detach $sha
if ($LASTEXITCODE -ne 0) { throw 'checkout失敗' }
if ((git rev-parse HEAD).Trim() -ne $sha) { throw 'SHA不一致' }
git rev-parse HEAD
codex plugin marketplace add .
codex plugin marketplace list
```
同梱の .agents/plugins/marketplace.json が ai/ を指す。デスクトップを再起動し、tidyin-control marketplaceから手動インストールし、Hookを /hooks または設定画面で確認し信頼する。管理cloneを作業用に使わない。既存の個人marketplaceを上書きしない。

## 更新・復旧
公式ガイド（上記URL）のローカルPlugin更新手順に従う。`marketplace upgrade` はGitソースの更新用であり、今回のローカルソースでは使用しない。
1. Codexの作業を終了し、管理cloneの現在のSHAとgit statusを確認する。未コミット変更があれば中断する。
2. `git fetch origin` 後、承認済みの新しい完全SHAへ切り替える。登録時と同じSHA検証を行い、管理cloneのパスは変更しない。
3. Codexデスクトップを完全終了して再起動する。公式ガイドでは参照先のPluginファイル更新と再起動でローカルインストールが更新される。
4. 下記のハッシュ照合を実施する。不一致なら対象PluginのみをUIから再インストールして再確認する。それでも不一致なら利用を中止する。Hookの信頼状態を確認し、必要な場合は内容を確認して再信頼する。新規セッションで受入試験を行う。
5. 復旧時は記録した旧SHAへ戻し、同じ再起動・照合・信頼確認を行う。キャッシュを直接編集しない。
Codex CLI 0.179.0のhelpと公式ガイドを照合済み。実際のWindowsクライアントで更新・復旧が成功することは未検証であり、受入試験で確認する。

## 削除前の受入試験
- 旧ブランチで5 Skillが利用可能、SessionStartと禁止操作検知が機能する。
- developで既存Skill/Hookとの重複を確認する。両方有効な場合は並行実行されるため、専用の検証cloneで既存 `.codex/hooks.json` と `.agents/skills/` を一時的にclone外へ退避し、新規セッションでPluginのみを検証する。現行の7 Skillそれぞれの表示元がインストール済みPluginであることを確認し、各Skillを実際に呼び出して結果を記録する。表示元を確認できない場合は不合格とする。退避先はGUID付きの新規一時ディレクトリとし、既存ファイルを上書きしない。検証はtry/finallyで囲み、失敗時もfinallyで元のファイルを復元し、git statusで差分がないことを確認して検証用Pluginを無効化する。正式移行時は承認済みSHAのPluginを再有効化し、ハッシュ・信頼状態・7 Skill・両Hookを再確認する。通常作業cloneでは変更しない。正式移行はPluginを正本とし、旧Hookの削除と品質検査の変更を別PRで行う。
- 無関係repoではrouterが起動しても対象処理をスキップする。Skillはユーザー単位で見える可能性があるため対象repo確認を必須とする。
- 更新・復旧、Windowsパス、既存品質ゲートを確認する。
- node --test ai/tests/*.test.mjs と product の npm run check:build の結果、Codexバージョン、SHA、実機結果を記録する。

RulesのPlugin自動登録は未確認のため .codex/rules を維持する。旧ブランチにRulesが存在しない場合は今回のPluginでは復元されない。Rulesの独自復元やユーザー全体への導入は行わない。正式移行の条件はRules単体の同等性ではなく、PluginのSkill・Hook、既存Rules、Git Hook、CI、GitHubブランチ保護を組み合わせた開発管理・品質保護の同等性確認とする。既存PR #5/#6 の終了判断は上記合格後。

## 開発管理・品質保護の合格判定

以下を個別に検証し、対象SHA、環境、実行結果、証跡、合否を記録する。未実施・不明は合格にしない。

| 対象 | 合格条件 |
|---|---|
| Skill | 専用検証cloneの旧ブランチとdevelopでPlugin由来の7件を個別に呼び出せる。旧構成との重複がなく、無関係repoでは対象確認により適用しない |
| Hook | 新規CodexセッションでSessionStartの案内を確認し、PreToolUseがno-verify、force、force-with-lease、-f、一時hooksPath変更を伴うpushを拒否する。通常のgit statusは許可し、無関係repoでは対象処理をスキップする |
| Rules | 統合対象で既存Rulesの内容が維持され、既存の禁止パターンをexecpolicy checkで確認する。Rulesがない旧ブランチへの復元は合格条件に含めない |
| Git Hook | core.hooksPathが.githooksであり、専用検証環境で通常のpre-pushが品質検査を実行し、検査失敗時に非ゼロ終了する |
| CI | 両PRの最新差分を統合した状態でcheck:build、関連テスト、governanceチェックが合格する。対象SHAとrun URLを記録する |
| GitHub保護 | develop・mainのPR必須、governance必須、strict、管理者適用、force push禁止、削除禁止をAPI出力で再確認する。mainのチェック提供元も記録する |
| 更新・復旧 | 承認済みSHAへの更新と旧SHAへの復旧の双方でキャッシュ照合、信頼状態、7 Skill、両Hookを確認する |

禁止操作の検証は外部への実pushを伴わないテスト、または外部書込み不能な専用環境で行う。保護設定確認のためにdevelop・mainへの直接pushや削除を試みない。サーバー保護の設定確認と実際の拒否試験は区別して記録する。旧ブランチのRules欠落、Hookのfail-open、保護対象外のブランチ、CI合格後の無断マージは残存リスクであり、全操作の同等性を保証しない。全項目の合格とユーザーの明示的なマージ承認まで正式移行しない。

## 削除後の運用
旧Hook退避は削除前の専用検証cloneでのみ実施する。削除後は退避不要。新規環境では上記登録・信頼手順を実施し、更新・復旧時はハッシュ照合と新規セッションでの確認を行う。旧ブランチに旧Skill・Hookが残る場合は専用cloneで上記の退避・復元手順を適用する。通常作業cloneの追跡ファイルを削除しない。退避・復元は検証専用であり、通常開発の重複対策には使用しない。旧構成が残るブランチは通常のPlugin運用対象外とし、必要な作業は旧構成が除去された承認済みブランチで行う。旧ブランチでの作業が不可避なら、個別Hookの無効化とSkillの重複解消を別途検証・承認するまで作業を保留する。

## インストール内容の照合
公式仕様ではローカルPluginはキャッシュからロードされる。checkout SHAだけでは不十分なため、管理cloneの ai/ と `~/.codex/plugins/cache/tidyin-control/tidyin-development/local/`（CODEX_HOMEを変更した場合は実際の配置を確認）の plugin.json、skills/、hooks/ の相対パス一覧とSHA-256を比較する。PowerShellの Get-FileHash -Algorithm SHA256 を使用し、欠落・余分なファイル・不一致があれば不合格。更新後と旧SHAへの復旧後にも比較し、新規セッションでHookを確認する。キャッシュを直接書き換えない。Skillの対象確認は指示であり強制的なアクセス制御ではない。

PreToolUseはtool_input.workdirを優先する。シェル内のcd、git -C、API操作は完全には追跡できない。Hookは補助であり既存CIとGit品質ゲートを維持する。Rulesのユーザー全体への導入は他repoにも影響するため無断で行わない。develop・mainの保護設定は2026-12-19にユーザーのgh API出力で確認済み。保護対象外のブランチ、Hook障害時、無断マージには残存リスクがある。保護設定の確認だけで同等性合格とせず、実機受入試験と統合CI、明示的なマージ承認を必須とする。
