# tidyin ハーネスのブランチ独立化

## 設計

製品の作業ブランチを切り替えても、管理に使う手順を失わない構成にする。既存の製品仕様、実装、テスト、CI、Skills と Hooks の原本は変更しない。既存の Codex 作業との競合を避けるための段階的な移行である。

| 管理対象 | 保存場所 |
|---|---|
| 原本 | 承認・統合済みの develop のコミットにある .agents/skills、.codex/hooks と本ディレクトリ |
| 動作用スナップショット | CODEX_HOME/tidyin-harness/releases/<承認済みSHA> |
| Codex が自動探索する Skill | HOME/.agents/skills/tidyin-*（スナップショットへのディレクトリリンク） |
| ユーザーレベル Hook | CODEX_HOME/hooks.json（tidyin 専用の追加グループ） |
| 製品仕様・設計・テスト | 作業対象リポジトリの spec、product、ios |
| Git Hooks、CI、Rules | 既存の製品側設定を維持 |

Codex は Git ルートより上の任意の親フォルダを自動探索するとは限らない。公式のユーザーレベル探索場所を使う。
他プロジェクトの操作を制限しないよう、Rules を全体へコピーせず、ユーザー Hook は origin が da11111111/tidyin のローカル Git 作業ツリーに限定する。
セッション開始時は承認済み SHA と Skill の一覧を通知する。ユーザー依頼時は CI・PR・ブランチ・進捗などの関連 Skill の本文を直接追加コンテキストとして渡す。分類は限定的であり、意味理解や全操作の強制を保証しない。
既存の Git 回避防止 Hook を承認済みスナップショットから呼び出す。仕様先行開発の状態管理・実装許可ゲートは現在別作業で整備中のため、この変更で重複実装しない。

## Windows での導入（マージ後に実施）

1. ハーネス更新用に製品の作業ツリーとは別の通常 clone を用意する（例: C:/Users/da101/Documents/Codex/tidyin-control）。
2. その clone で develop を取得し、導入するコミットを確認する。作業途中の別ブランチからインストールしない。
3. Node.js 22 以上と Git を利用し、承認済み develop のフルコミット SHA を指定して実行する。

   node harness/bootstrap.mjs install --commit <SHA>

4. 次のコマンドでリンク、導入 SHA、Hook の設定を検査する。

   node harness/bootstrap.mjs doctor

5. 新しい Codex セッションを対象の製品作業ツリーで開始し、/hooks でユーザー Hook を確認・信頼する。CLI バージョンによっては再起動が必要。/skills で Skill が見えることを確認する。
6. 古いブランチと最新 develop の双方で「CIの状況を確認して」「PRを作って」「進捗は？」を試し、実際の Skill 選択・本文取得を確認する。別リポジトリでは tidyin Hook の案内・制限が行われないことを確認する。

更新は承認後に同じ手順で行う。既存の未管理 Skill ディレクトリ、他のプロジェクトの Hook 定義、製品の作業ブランチは上書きしない。旧スナップショットは保存し、過去の承認済み SHA を指定して戻せる。既存の同名の repository Skill は移行中の互換性のため残る。重複がある場合はユーザーインストール先を明示し、実際の選択を検証する。並行作業が完了してから原本の移動・重複排除を別途判断する。

## 検証・制約

単体テストは一時 Git リポジトリと一時ホームを使い、実環境には書き込まない。正常導入、旧ブランチ、他リポジトリ、既存設定の保持、未管理 Skill の拒否、承認されていないコミットの拒否を検証する。
ローカル Codex の実際の自動発見・Hook 信頼は Windows 側で確認する必要がある。GitHub API だけで作業する ChatGPT セッションにはローカルの Skill と Hook は自動適用されない。Hook は同じ権限による無効化や別ツール経路の操作を完全には防げない。GitHub 側の品質ゲートは維持する。

公式資料: [Skills](https://developers.openai.com/codex/skills)、[Hooks](https://developers.openai.com/codex/hooks)、[AGENTS.md](https://developers.openai.com/codex/guides/agents-md)。
