# 仕様書索引

このディレクトリが製品仕様の唯一の正本です。仕様書の写しは `outputs/tidyin/spec/` に配置できますが、生成物であり編集対象ではありません。更新は `npm run specs:sync -- --destination <path>` で正本から同期します。既存の内容が異なるファイルは既定で上書きせず、上書きには `--overwrite-conflicts` を明示します。既存の余分なファイルも自動削除しません。`TIDYIN_SPEC_MIRROR` を設定した環境では `check:governance` が内容一致を確認します。古い写しを根拠として仕様を変更してはいけません。

優先順位は次のとおりです。

1. 最新の明示的なユーザー決定。まだ文書化されていない決定は、確認できる根拠を追って正本へ記録します。
2. 対象範囲を明記した `addenda/` の承認済み追加仕様。
3. `REQUIREMENTS.md` の確定要件。
4. `DESIGN.md`、`DATABASE.md`、`UI_DESIGN.md` の詳細設計。
5. `TEST_SPEC.md` の検証条件。
6. `ROADMAP.md` の工程・順序。
7. `TBD.md` は未決定事項と技術検証の台帳であり、確定仕様を上書きしません。
8. `reference/` は参考資料であり、正本ではありません。

同じ階層の文書が衝突する場合、どちらかを推測で選ばず、`TBD.md` に「判断待ち」として記録し、影響する仕様変更を保留します。独立して進められる作業は継続します。

| 文書 | 役割 | 主な対象ID・関連文書 |
|---|---|---|
| [AGENTS.md](AGENTS.md) | 仕様の適用方法と開発上の必須ルール | 全要件 |
| [AI_DEVELOPMENT_GOVERNANCE.md](AI_DEVELOPMENT_GOVERNANCE.md) | 開発管理機構の責務、フロー、強制力、リスク | 全工程 |
| [DECISION_REGISTER.json](DECISION_REGISTER.json) | ユーザー決定の原文・根拠・正式反映先と保存・検証・統合状況 | 全工程 |
| [REQUIREMENTS.md](REQUIREMENTS.md) | 確定した製品要件 | F01–F21 |
| [TBD.md](TBD.md) | 未決定の製品判断と必要な技術検証を区別して管理 | V01–V20 |
| [DESIGN.md](DESIGN.md) | アプリ構成・技術方針 | F01–F21、V01–V17 |
| [DATABASE.md](DATABASE.md) | 永続化モデルと整合性 | F03–F18、T03–T28 |
| [UI_DESIGN.md](UI_DESIGN.md) | 画面・操作仕様 | U01–U16、F10–F19 |
| [TEST_SPEC.md](TEST_SPEC.md) | 機能・異常系・リリース検証 | T01–T34 |
| [ROADMAP.md](ROADMAP.md) | フェーズ順と完了条件 | フェーズ1–10 |
| [BUILD_PREFLIGHT.md](BUILD_PREFLIGHT.md) | push前検査の範囲と限界 | V14、T30 |
| [NATIVE_PREFLIGHT.md](NATIVE_PREFLIGHT.md) | Windowsで検出できるネイティブ依存エラー | V14 |
| [CI_PERFORMANCE.md](CI_PERFORMANCE.md) | GitHub Actionsの時間・キャッシュ方針と実績 | V13–V14 |
| [BRANCH_STRATEGY.md](BRANCH_STRATEGY.md) | ブランチ・リリース運用 | V15 |
| [IOS_DEVICE_DEVELOPMENT.md](IOS_DEVICE_DEVELOPMENT.md) | iPhone実機Development Client手順 | V01、V14 |
| [PHASE7_VALIDATION.md](PHASE7_VALIDATION.md) | フェーズ7検証・未確認事項 | V10、V12、V13 |
| [PHASE8_DESIGN.md](PHASE8_DESIGN.md) | フェーズ8のUI整理 | V16 |
| [PHASE9_VALIDATION.md](PHASE9_VALIDATION.md) | 広告・購入・バックグラウンド検証 | V08–V09 |
| [PHASE10_VALIDATION.md](PHASE10_VALIDATION.md) | 性能・公開条件の証拠台帳 | V13、V15 |
| [REFACTORING.md](REFACTORING.md) | リファクタリング範囲・方針 | 開発品質 |
| [addenda/folder-hierarchy.md](addenda/folder-hierarchy.md) | フォルダ階層・下位メディア表示の追加仕様 | F03、F05、U02、U10、T05 |
| [addenda/tidyin_archive_spec.md](addenda/tidyin_archive_spec.md) | ZIP作成・ZIP/RAR解凍仕様 | F08、U11、T06–T08 |
| [addenda/tidyin_localization_spec.md](addenda/tidyin_localization_spec.md) | 多言語化の追加仕様 | F17–F19、U13、T22 |
| [addenda/tidyin_ads_background_spec.md](addenda/tidyin_ads_background_spec.md) | 2026-12-17承認の広告・課金・バックグラウンド仕様 | F06、F08、U16、T24–T27 |
| [addenda/ui-approved-decisions.md](addenda/ui-approved-decisions.md) | 会話で明示されたUI操作と表示の決定 | F09–F19、U02、U05–U15、T17、T19–T21、T30 |
| [PHASE19_PERFORMANCE.md](PHASE19_PERFORMANCE.md) | フェーズ19のフォルダ性能改善 | F01、F03、F05、U02、T01、T05、T30 |
| [reference/MEDIASHELF_SPEC.md](reference/MEDIASHELF_SPEC.md) | 引き継ぎ元の参考情報。tidyin仕様より優先しない | 参考のみ |

## 読み込み範囲

- 全作業で `AGENTS.md` と本索引を読む。
- 要件またはユーザー体験に触れる変更では、対象IDの仕様、追加仕様、関連設計、該当テスト仕様を読む。
- ビルド・依存変更では `BUILD_PREFLIGHT.md` と `NATIVE_PREFLIGHT.md` を読む。
- 不明な仕様の調査では `TBD.md` の同一IDと検証資料を読む。技術検証の結果から製品仕様を自動的に変更しない。
- `ROADMAP.md` は作業順・工程完了を決める場合に読む。関係のない全仕様を毎回読み直さない。

## TBDの分類

`TBD.md` は「製品判断」「技術検証」「両方」を区別します。製品判断が未決定でも、独立した技術検証は進めて結果だけを記録します。確定済み要件はTBDの調査中も有効です。解決済み行は根拠と反映先を記録したうえで「決定済み」とします。

## 整合性検査

`npm run check:governance` は索引の収録漏れ、相対リンク切れ、定義済みF/V/U/T IDとTRACEABILITY.jsonの不一致、台帳に記録したパスの欠落、決定事項の正式反映先の欠落を検出します。`TIDYIN_SPEC_MIRROR` が設定された場合はその写しとの内容差分も検出します。追跡台帳の初期対応付けは `pending_audit` であり、検査は文書の意味やテストの十分性を自動証明しないため、実装差分とテスト対象IDの照合が必要です。
