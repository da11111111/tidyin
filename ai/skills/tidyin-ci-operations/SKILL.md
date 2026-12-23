---
name: tidyin-ci-operations
description: tidyinのGitHub ActionsとCodemagic IPAを起動・監視・取得し、CIの公開範囲や失敗・遅延を扱うときに使用します。
---

対象確認: 作業開始前に現在の作業ディレクトリで `git remote get-url origin` を実行し、GitHubの da11111111/tidyin リポジトリであることを確認する。一致しない、取得できない、または不明な場合はこのSkillを適用せず、変更・公開範囲操作・CI操作を行わない。これは指示による制約であり強制的なアクセス制御ではない。

# tidyinのCI運用手順

## 起動手順との分担

GitHub Actionsを新規に起動するときは、最初に [tidyin-ci-start Skill](../tidyin-ci-start/SKILL.md) を適用し、ブランチ・コミット・workflow_dispatch入力を確定します。特にIPA取得依頼では `device_ipa=true` を設定してから起動し、runのIPA梱包・アップロード工程がskipされていないことを確認します。本Skillは起動前後の公開範囲管理、監視、Artifact取得、失敗・遅延調査を担当します。

## 実行前

1. ルートの`CLAUDE.md`、[tidyin-ci-start Skill](../tidyin-ci-start/SKILL.md)、このSkillを読みます。対象リポジトリ、ワークフロー、ブランチ、コミットSHA、実行目的を確認します。
2. 対象CIがフェーズ最終検証なのか、PR品質検査なのかを区別します。pushごとに不要なCIを起動しません。
3. GitHubから現在の公開範囲を取得します。過去の報告や記録だけを根拠にしません。
4. プロジェクト指示の継続許可に従い、CI実行に必要な場合はリポジトリを一時公開します。公開状態をGitHubから再確認してからCIを開始します。この許可について再確認を求めません。
5. Actionsの課金上限、支払い設定、`main`は変更しません。CI以外の目的で公開範囲を変更しません。

## 実行中の監視

1. run IDを記録し、同じrun IDのワークフロー名、ブランチ、コミットSHA、ジョブ、現在の工程を取得します。
2. PR品質検査と製品iOSビルドを混同しません。成功と報告するのは対象runが`completed`かつ`success`になった後だけです。
3. 実行中は現在の工程、開始時刻、経過時間、残りの工程を報告します。進捗率を示す場合は工程数など算出基準を明記し、時間の進捗率と混同しません。
4. CIを待つ間も進められる独立作業を続けます。必要がなければ短い間隔で状態を繰り返し取得しません。
5. ユーザーの明示指示なしに、実行中CIをキャンセル・再起動しません。

## iOS開発用IPAの取得

1. iOS Buildの`Package the existing device build as an unsigned IPA`と`Upload unsigned device development IPA`が成功したことを確認します。Artifactはアップロード工程の完了直後から取得でき、後続のSimulatorビルドやUIテストの終了を待つ必要はありません。
2. CI全体が実行中でも、対象runのArtifact一覧を取得します。`tidyin-ios-development-unsigned`が一覧に存在し、`expired`が`false`であることを確認します。Artifactがまだ現れない場合は、対象runのアップロード工程を確認してから取得を再試行します。
3. run IDからGitHubの`run_number`、ブランチ、コミットSHAを確認します。開発用IPAは `Desktop/tidyin/ipa/development/ci-<run_number>/` に保存します。既存の同名フォルダーやファイルがある場合は上書きしません。
4. Artifactは`gh run download <run-id> --repo da11111111/tidyin --name tidyin-ios-development-unsigned --dir <保存先>`でダウンロードします。取得したIPAは`tidyin-development.ipa`として整理します。
5. 保存後にファイルの存在とサイズを確認し、`python -m zipfile -t <IPAのパス>`でZIP整合性を検査します。SHA-256を記録し、同じフォルダーに`SOURCE.txt`を置いてrun ID、ブランチ、コミットSHA、Artifact名、CI全体の状態を記録します。`Desktop/tidyin/ipa/README.md`の一覧も更新します。
6. これは署名なし開発IPAです。Artifactの取得・検査と、iOS CI全体の合否を別々に報告します。Artifactが取得できても、後続のCIを成功扱いにしません。
7. Artifactの保存期限はワークフローで指定された期間です。現行の`ios-build.yml`では3日です。GitHubから消える前に所定のローカルフォルダーへ保存します。

このタイミングはrunごとに異なる工程状態を確認して判断します。現在のCodex HooksはGitコマンドの回避検知とセッション案内用であり、GitHub上のArtifactアップロード完了を確実に受け取るイベントではありません。そのためArtifact取得を自動起動するHookは設けず、このSkillの手順でrun状態とArtifactを確認します。

## 公開範囲の復帰

1. 対象リポジトリで開始済みの関連CIがすべて`completed`になったことを確認します。`queued`または`in_progress`が残る間は公開状態を維持します。
2. 成功・失敗・キャンセルを問わず、関連CIの終了後にリポジトリを非公開へ戻します。
3. GitHubから公開範囲を再取得し、非公開になったことを確認します。変更に失敗した場合は成功と報告せず、状態とエラーを報告します。

## 失敗・遅延の調査

1. 対象runが使ったコミットSHAのワークフロー設定を読みます。現在の設定を過去runの設定として扱いません。
2. GitHubの工程ごとの開始・終了時刻から実測時間を算出し、ビルド、テスト、XcodeGen、キャッシュ復元・保存などに分けます。
3. キャッシュの有無や失敗原因はログ・成果物で確認します。実行中でログやキャッシュ情報を取得できない場合は未確認と明記します。
4. 実測した事実と仮説を分けます。過去runの時間だけから今回の完了予想を断定しません。
5. 以前の成功runや別ワークフローの結果を対象runの結果として使いません。修正・再実行はユーザーの依頼とプロジェクト指示に沿って行います。

## Codemagic IPA生成

GitHub Actions の公開範囲操作は Codemagic には適用しません。

Windowsから無料枠の `tidyin-ios` ワークフローで署名なし開発IPAを生成・取得します。既存の `codemagic.yaml` と `spec/IOS_DEVICE_DEVELOPMENT.md` を確認します。Swiftなどのネイティブ変更時は再生成が必要です。

### 認証と対象確認

1. Windowsユーザーがローカルに保管したDPAPI暗号化トークンを `Join-Path $env:LOCALAPPDATA 'TidyIn/Codemagic/api-token.txt'` から PowerShell の `ConvertTo-SecureString` で読み取ります。未設定・復号失敗なら停止します。トークンをログ、回答、Git、共有ファイルに出しません。
2. Codemagic の公式 API への `x-auth-token` 認証を使用します。認証前に HTTPS、公式ホスト、API パスを検証します。自動リダイレクトを無効にし、認証ヘッダーをリダイレクト先へ転送しません。
3. アプリ ID はローカル設定から取得できます。未設定時は公式 API の `GET https://codemagic.io/api/v3/user/apps` を使用し、`data` のページ配列を最後まで確認します。一覧には repository がないため、候補ごとに `GET https://codemagic.io/api/v3/apps/{id}` を呼び出し、`data.repository.url` と origin が同一であることを照合します。設定済み ID でも個別取得と URL 照合を必ず行います。SSH と HTTPS の表記差を正規化し、一致を確認できない場合は起動・取得しません。ID やトークンを共有文書に固定しません。
4. リモートの `develop` の最新 SHA と対象の `tidyin-ios` を確認します。リモートの `develop` は `git ls-remote origin refs/heads/develop` で確認します。未 push のローカル変更は対象に含まれません。

### 起動と監視

1. 対象 SHA とワークフローに一致する進行中ビルドと、取得可能な成功 IPA の両方を確認します。通常の IPA 依頼では成功成果物を再利用し、進行中ならその完了を待ちます。明示的な再生成依頼は区別して扱い、同一の進行中ビルドを重複起動しません。
2. 新規生成が必要な場合のみ、`POST https://codemagic.io/api/v3/apps/{app_id}/builds` に `branch=develop` と `workflow_id=tidyin-ios` を JSON で送ります。応答の build ID を記録します。
3. `GET https://codemagic.io/api/v3/builds/{build_id}` で状態を確認します。起動後もアプリ、ブランチ、SHA、ワークフローを照合します。別 SHA になった場合は対象の成功として扱いません。成功・失敗・実行中を区別し、無断でキャンセルしません。

### IPAの取得

1. 成功ビルドに対象 IPA が存在することを確認し、公式 API の認証付き成果物 URL から取得します。公開 URL は作成しません。リダイレクトが必要な場合も認証ヘッダーは転送せず、取得方法を安全に確認できなければ停止します。
2. Windows の Desktop フォルダー配下の `tidyin/ipa/development/` に保存します。既存ファイルを上書きせず、ビルド ID ごとの保存先を使用します。
3. ファイルの存在・サイズ・ZIP 整合性を確認し、SHA-256 と build ID、ブランチ、コミット SHA、ワークフローを出典として記録します。署名なし IPA の端末導入には本人による署名が必要です。

### 費用と参照

無料枠の範囲で運用し、有料プランへの変更や課金設定の変更は行いません。無料枠を確認できない場合は起動せず状態を報告します。

[Applications API](https://docs.codemagic.io/rest-api/applications/)・[Builds API](https://docs.codemagic.io/rest-api/builds/)・[Artifacts API](https://docs.codemagic.io/rest-api/artifacts/)
