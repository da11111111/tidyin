# SQLite データベース設計
版 0.1 / 実装案（未検証）

## 原則
原本は通常ファイル、DBは索引・ユーザー設定・復旧記録。アプリ専用領域に保存。外部ファイルの変化を反映するが、DBの情報だけで原本を削除しない。SQLiteの外部キーを有効化し、マイグレーションを版管理する。WAL採用は実機検証後。バックアップ時はDBと付随ファイルの整合性を確保し、稼働中のDB単純コピーを避ける。日時はUTCミリ秒、広告日付のみ端末現地日付。順序番号は1起算、名称は order（SQLでは必要に応じ引用）。

## テーブル案
PK=主キー、FK=外部キー。IDはアプリ生成の安定した文字列。OS識別子は取得できる場合のみ保存し、一意性や永続性を仮定しない。

| テーブル | 主なカラム（型） | 用途・制約 |
|---|---|---|
| roots | id TEXT PK, locator TEXT, provider TEXT, label TEXT, access_state TEXT, created_at INTEGER, last_scan_at INTEGER NULL | 管理ルート履歴。現在有効なルートは設定で1つ指定。権限トークンはOS安全領域を利用 |
| items | id TEXT PK, root_id TEXT FK, parent_id TEXT FK NULL, kind TEXT, name TEXT, display_name TEXT NULL, relative_path TEXT, provider_id TEXT NULL, size_bytes INTEGER NULL, modified_at INTEGER NULL, added_at INTEGER, content_hash TEXT NULL, fingerprint TEXT NULL, state TEXT, scan_generation INTEGER | フォルダ・写真・動画・圧縮・その他。kind/stateは列挙値。root_id+relative_pathは有効項目で一意（プロバイダの大文字小文字規則を考慮）。display_name はフォルダの表示専用で、未取得時は name を使う。アクセス・識別・操作には name と relative_path を使用する。 |
| favorites | item_id TEXT PK FK, created_at INTEGER | 写真・動画・フォルダ |
| playback_histories | item_id TEXT PK FK, position_ms INTEGER, duration_ms INTEGER NULL, last_played_at INTEGER, completed INTEGER | 0秒も保存。同一item_idは1件。最終再生日時の新しい30件を保持し、個別・一括消去と保存無効化に対応 |
| covers | owner_id TEXT PK FK, source_id TEXT FK NULL, mode TEXT, frame_ms INTEGER NULL, asset_key TEXT NULL, jpeg_base64 TEXT NULL | 手動表紙/動画フレーム。iOSのv4では縮小したJPEGをSQLiteに保存し、再生成キャッシュと分離 |
| thumbnails | item_id TEXT FK, revision TEXT, variant TEXT, cache_key TEXT, bytes INTEGER, accessed_at INTEGER | PK(item_id,revision,variant)。再生成可能 |
| trash | id TEXT PK, root_id TEXT FK, item_id TEXT FK, original_locator TEXT, trash_locator TEXT, fingerprint TEXT, deleted_at INTEGER, expires_at INTEGER, state TEXT | expires_at=deleted_at+604800000。退避・復元・期限削除の状態 |
| trash_members | trash_id TEXT FK, item_id TEXT FK, previous_state TEXT | フォルダを含む退避対象と復元前の状態。主キーは trash_id と item_id |
| operations | id TEXT PK, kind TEXT, root_id TEXT FK, state TEXT, created_at INTEGER, updated_at INTEGER, cancel_requested INTEGER | 操作単位のジャーナル |
| operation_items | id TEXT PK, operation_id TEXT FK, order INTEGER, item_id TEXT FK NULL, source_locator TEXT, destination_locator TEXT, temporary_locator TEXT NULL, expected_fingerprint TEXT NULL, verified INTEGER, state TEXT, error_code TEXT NULL | 実ファイル処理単位。UNIQUE(operation_id,order) |
| settings | key TEXT PK, value_json TEXT, updated_at INTEGER | テーマ、列数、履歴設定、アクティブルート、最後に表示したディレクトリ等。表示位置はrootIdごとに相対パスを1件上書きし、ルート直下への移動成功時は該当行を削除する。読取失敗では変更しない。PINそのものは保存しない |
| ad_daily | local_date TEXT PK, state TEXT, attempt_at INTEGER, shown_at INTEGER NULL | 同日表示の重複防止。SDKの表示イベントを使う |
| entitlements | product_id TEXT PK, store TEXT, state TEXT, verified_at INTEGER NULL | ストア購入状態のキャッシュ。ストア検証が正、秘密情報は別管理 |

## インデックス・取得
items(root_id,parent_id,state,name)、items(root_id,kind,state,added_at)、items(root_id,modified_at)、items(root_id,size_bytes)、items(root_id,provider_id)、items(root_id,size_bytes,content_hash)、playback_histories(last_played_at)、trash(state,expires_at)、operation_items(operation_id,state)、thumbnails(accessed_at)。検索は名前の正規化と部分一致（必要に応じ検索用索引を追加）。自然順比較、同値時の安定IDによる順序、ページ境界の重複防止を検証。フォルダ集計は差分更新か再計算。具体的なSQLは実装時に実行計画で評価。

## 状態と更新
items: active / trashed / inaccessible / missing_pending。走査が完全成功し権限も有効な範囲だけ欠落を確定。外部改名はOS ID等で確実に同一と判定できる場合のみメタデータを継承。別ファイルへの置換は新ID。アプリ内移動・改名は同IDを維持し子孫パスも更新。ごみ箱中は履歴・表紙・お気に入りを保持。完全削除成功後は索引とごみ箱管理行を物理削除する。復元成功後は索引を有効化してごみ箱管理行を物理削除する。いずれも関連DB更新を同一トランザクションで行う。旧版の復元・削除済みごみ箱行はDB更新時に削除する。

DBバージョン7で nullable な display_name を追加する。走査時に更新し、改名で実名が変わった場合は古い表示名を破棄する。既存の実名・相対パス・お気に入りは移行時に保持する。

操作状態: planned → running → destination_verified → source_removed（必要な場合）→ committed。失敗・取消・復旧待ちを別管理。ファイル操作の前にジャーナルをコミットし、各段階の結果も永続化。再起動時は現物と記録を照合。コピー先の検証なしで元を消さない。曖昧な状態は保留・ユーザー通知。DB内の関連更新は短いトランザクションで実施し、長いファイルI/OをDBトランザクション内に保持しない。

ルート登録・表示名・ディレクトリ索引更新は同一トランザクションで確定する。走査が保留または失敗した場合はルート更新も取り消す。ごみ箱の復元・完全削除は実ファイルの成功確認後に関連DB更新を一括確定する。

## 初期値・バックアップ
REQUIREMENTS.md第7章を正とする。設定欠損は既定値で復旧。DB破損時は隔離し新規索引を再構築する案、元ファイルを変更しない。手動表紙とDBはOSバックアップ対象候補、生成キャッシュ・ログ・作業一時物は除外。復元後に権限と原本の存在を再検証。ストア購入は復元処理で照合。DBスキーマ・マイグレーション・バックアップ整合性は実装テストが必要。


## 2026-12-17 広告・バックグラウンド追加仕様
詳細・優先仕様は [addenda/tidyin_ads_background_spec.md](addenda/tidyin_ads_background_spec.md) を参照する。


## フェーズ19 完全一覧の記録

完全取得マーカーは対応する root・パスの索引と同じトランザクションで更新する。部分取得時は完全索引を保護し、対象変更時は関連マーカーを失効させる。詳細は [フェーズ19仕様](PHASE19_PERFORMANCE.md) に従う。

通常の表示では同一ルートの確定済み索引とマーカーを一貫して読み、状態が変化していない場合の再確認を省く。部分一覧は完全索引として保存せず、完全索引は明示再試行で完全取得できた場合にのみ更新する。部分一覧の索引依存操作は既存active行のルート・親・名前・種別・一意な実体識別情報を読取照合して判断する。照合では新規登録、既存行・完全取得マーカーの更新、欠落・削除判定を行わない。表紙指定の専用保存経路による検証済みフォルダ・画像の登録は既存仕様を維持する。件数は取得済み一覧または索引から求め、件数表示のための再列挙を行わない。
