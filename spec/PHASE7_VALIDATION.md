# iOS フェーズ7 検証記録

## 実装範囲

F17・F18、認証とバックアップの要件、U13〜U15、T21・T22・T23・T28 に対応する。言語は `Localizable.xcstrings` を正として生成し、設定は端末内の SQLite に保存する。ファイル名は翻訳しない。ログは処理・段階・分類・数値コードに限定し、手動共有と削除を提供する。生成サムネイルのみを容量管理・削除する。

認証は端末専用 Keychain にソルトと PBKDF2 検証値を保存する。生体認証は端末の認証機能を使用する。バックグラウンド時は画面を覆い、ロック解除前にメディア画面を表示しない。OS標準ファイルアプリからの原本閲覧は制限しない。

## 技術検証と未決定事項

- V10：6〜12桁、5回失敗後30秒、PBKDF2-HMAC-SHA256 600,000回、1・5・15分を検証用に仮設定。最終値、端末性能、OS認証の中断・失効、画面切替時の隠蔽は実機検証と判断が必要。Keychain項目の消失を検出できた場合は端末認証を要求する。再インストールや復元で期待フラグも失われた場合の挙動は未確認。
- V12：SQLiteオンラインバックアップの一貫性と外部キーをメモリ上の複製で検査し、DBのバックアップ除外属性を確認する。OSバックアップの実施・復元成功を保証しない。手動表紙と権限、端末専用Keychainの復元は実機で未検証。自動生成キャッシュ、診断ログ、一時出力はバックアップ対象外とする。
- V13：500 MB・標準品質を初期値とし、100・250・500・1,000 MBと3段階の品質を用意した。7日・10 MBのログ保持を実装。1万件の実機性能と保持値の妥当性は未検証。

V13の容量上限と選択肢はフェーズ19で廃止する。現在の仕様は手動削除と画質設定を用いる。実使用容量の表示は2026-12-21に廃止した。
- 言語の初期値は端末が日本語なら日本語、その他は英語とする開発時の挙動。最終方針は未決定。OSの権限ダイアログはOSの言語設定にも従う。

## 検証状況

Windowsで型チェック、lint、単体試験、依存関係整合、Expo iOS書き出しを確認する。Swiftは構文解析までを実施し、XcodeコンパイルとiPhoneシミュレーター試験はGitHub Actionsのフェーズ末確認を要する。言語切替と再起動保持のUI試験を追加した。Face ID、画面隠蔽、OSバックアップ・復元、実機性能は未実施。フェーズ1〜7の実機項目は最後にまとめて確認する。

## 参照

- [Apple バックアップ対象](https://developer.apple.com/documentation/foundation/optimizing-your-app-s-data-for-icloud-backup)
- [Apple Keychain のアクセス属性](https://developer.apple.com/documentation/security/ksecattraccessible)
- [OWASP パスワード保存](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)
- [Expo 多言語化](https://docs.expo.dev/guides/localization/)
