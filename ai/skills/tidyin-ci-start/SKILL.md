---
name: tidyin-ci-start
description: tidyinのGitHub Actions起動前に目的と入力値を確定し、IPA生成など必要な工程を有効にして実行します。
---

対象確認: 作業開始前に現在の作業ディレクトリで `git remote get-url origin` を実行し、GitHubの da11111111/tidyin リポジトリであることを確認する。一致しない、取得できない、または不明な場合はこのSkillを適用せず、変更・公開範囲操作・CI操作を行わない。これは指示による制約であり強制的なアクセス制御ではない。

# tidyinのCI起動手順

## 適用範囲

GitHub Actionsの新規起動には必ずこのSkillを適用します。`tidyin-ci-operations` は公開範囲、監視、成果物取得、失敗調査を扱います。CIを実際に起動する前に本Skillの入力確認を完了します。

## 起動前の確認

1. ルートの `CLAUDE.md`、`spec/BRANCH_STRATEGY.md`、`tidyin-ci-operations` を読みます。
2. GitHubの現在状態でリポジトリ、対象ブランチ、対象コミットSHA、公開範囲を確認します。古いローカルブランチや会話中のSHAを根拠にしません。
3. 対象コミット内の `.github/workflows/ios-build.yml` を読み、`workflow_dispatch` の入力名、許容値、既定値、各工程の実行条件を確認します。既定値は依頼内容として扱いません。
4. 同じブランチ・コミット・目的のrunが進行中でないか、必要なArtifactがすでに取得可能でないかを確認します。重複runを起動しません。

## iOS Buildの入力

起動前に以下の値を作業記録に明記し、依頼と一致していることを確認します。

| 入力 | 設定基準 |
|---|---|
| `target` | iOSアプリの検証では `product` を指定します。 |
| `device_ipa` | IPA取得が依頼に含まれる場合は必ず `true` にします。既定値は `false` です。`false` のrunではIPA梱包・アップロード工程が実行されず、Artifactは作られません。 |
| `simulator_tests` | フェーズ最終確認ではプロジェクト指示に従い `true` にします。IPA取得の有無だけから推測しません。 |
| `device_runner` | Apple Silicon指定時は対象ワークフローで許可されているApple Silicon runnerを明示します。現行設定では `macos-latest` がM1 arm64、`macos-26-intel` がIntelです。ラベルは対象コミットの設定とGitHubの最新runner仕様で照合します。 |
| `ads_mode` | 広告検証が明示されない限り `disabled` にします。承認済み広告を有効化するには別途明示承認と必要な設定を確認します。 |

実機向け開発IPAをシミュレーター試験も含めて作る例です。

```powershell
gh workflow run ios-build.yml --repo da11111111/tidyin --ref develop `
  -f target=product `
  -f device_ipa=true `
  -f simulator_tests=true `
  -f device_runner=macos-latest `
  -f ads_mode=disabled
```

IPAが不要な検証では `device_ipa=false` を明示し、無用な梱包工程を起動しません。`device_ipa=true` はワークフロー内の既存実機ビルドを包装します。IPA用に同じコミットを別途二重ビルドする設定を作りません。

## 起動直後の検証

1. 起動したrun IDを記録します。
2. GitHubからrunを再取得し、workflow、branch、head SHAが指定した値と一致することを確認します。
3. IPA取得が必要な場合は、`Package the existing device build as an unsigned IPA` と `Upload unsigned device development IPA` が `skipped` でないことをrunの工程一覧で確認します。どちらかが `skipped` なら、そのrunではIPAを生成していません。
4. Artifactの到着は `tidyin-ci-operations` の手順に従って確認し、アップロード工程が成功した後に取得します。Artifactの取得をiOSビルド全体の成功と取り違えません。

## 誤った入力で起動した場合

- まず同じrunの状態とArtifact一覧を確認します。IPA工程がskipされていればIPAは存在しないと記録します。
- 実行中runを無断でキャンセルしません。現在runが必要な検証を行っている場合は継続させます。
- ユーザー依頼にIPA取得が含まれるなら、同じ対象SHAに対し `device_ipa=true` の補完runが必要です。起動前に同じ設定のrun・Artifactがないことを再確認し、シミュレーター試験はすでに合格したrunで実施済みなら二重に起動しません。
- 関連runがすべて終了するまでリポジトリの公開範囲を変更しません。公開・非公開の手順は `tidyin-ci-operations` に従います。

## 報告

ブランチ、コミットSHA、run ID、全入力値、工程状態、Artifact名と取得状態を区別して報告します。IPAのArtifactがない場合は「IPA未生成」と明記します。CI開始・IPAアップロード・CI全体成功を別々の状態として扱います。
