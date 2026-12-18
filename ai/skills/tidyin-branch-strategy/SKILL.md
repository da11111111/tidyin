---
name: tidyin-branch-strategy
description: tidyinでブランチ作成、差分の保全、push、PR作成、マージ、リリース操作を行うときに使用します。
---

対象確認: 作業開始前に現在の作業ディレクトリで `git remote get-url origin` を実行し、GitHubの da11111111/tidyin リポジトリであることを確認する。一致しない、取得できない、または不明な場合はこのSkillを適用せず、変更・公開範囲操作・CI操作を行わない。これは指示による制約であり強制的なアクセス制御ではない。

# tidyinのブランチ運用手順

## 作業開始

1. ルートの`AGENTS.md`と`spec/BRANCH_STRATEGY.md`を読みます。
2. `git status`と現在のブランチを確認し、既存の未コミット変更を記録します。自分の作業と無関係な変更は上書き・削除・ステージ・コミットしません。
3. 開発作業は最新の`develop`を起点にします。仕様・指示書だけの作業は`phaseNN_<English-purpose>_docs`、コード・テスト・CI・スクリプトの作業は`phaseNN_<English-purpose>_implementation`とします。フェーズ番号と英語の目的はユーザー指定に従います。
4. 仕様とコードが両方必要な作業では、docsブランチとimplementationブランチを分けます。統合用作業ツリーで両方を組み合わせてから最終検査します。

## 検査とPR

1. push前に既存のpre-push検査を実行させます。検査を省略するオプションで回避しません。
2. 途中のpushごとにGitHub Actionsを起動しません。フェーズの最終状態を対象に必要なCIとSimulator検証を行います。
3. 検証結果を記載したPRを`develop`向けに作成します。個人開発のため独立した人間レビューは要求しません。
4. PR作成、CI合格、PR表示依頼はマージ許可ではありません。ユーザーが明示的にマージを許可するまで、PRをマージせず、developやmainを変更しません。
5. ユーザーの許可がない状態では、マージボタン、`gh pr merge`、GitHub API、ローカルmergeなどの手段を問わずマージを実行しません。
6. PR本文作成・作成後の確認では[tidyin-pr-creation Skill](../tidyin-pr-creation/SKILL.md)、GitHub Actionsの実行・公開範囲・監視では[tidyin-ci-operations Skill](../tidyin-ci-operations/SKILL.md)を使います。

## リリース

1. ユーザー本人がリリース対象を明示的に判定した場合にだけ、`main`から`release_<OS>-<version>`を作成します。初回iOSリリース名は`release_ios-1.0.0`です。
2. `develop`から対象コミットをリリースブランチへチェリーピックし、リリースブランチの最終状態で検査します。
3. 検証結果をユーザーに提示します。mainへの反映はユーザー本人がそのリリースに対して明示的に許可した場合だけ行います。

## 変更禁止事項

- `main`へ直接pushしません。`develop`から`main`へ直接統合しません。
- CI実行時の公開範囲切り替えは、プロジェクト指示にある継続許可の範囲で行います。CI以外の目的で公開範囲を変更しません。追加課金上限は変更しません。
- 既存の別作業ブランチ、作業ツリー、未コミット変更を削除・初期化しません。
- ブランチやPRを削除する前に、その対象と未保存の作業がないことを確認します。
