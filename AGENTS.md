# tidyin

iOSを先行し、App Storeで一般公開後にAndroidを再開する。

プライベートリポジトリ da11111111/tidyin の GitHub Actions を使う。Windows から GitHub CLI で `ios-build.yml` をフェーズ末に develop 指定で手動実行し、既定のコンパイル結果を確認する。シミュレータは各フェーズの最終確認で使う。フェーズ1〜7のiPhone実機確認はフェーズ7の最後にまとめて行う。

既存ファイルと履歴を保全する。フェーズ単位で develop から phase1_ios-file-access-validation のようなのブランチを切る。フェーズ内はローカルで検証し、実装が揃ってから develop に統合してCIを実施する。フェーズ末の確認に合格してから、develop を main へ fast-forward する。追加課金上限は変更しない。枠不足で実行できない場合は利用枠の回復を待つ。

フェーズブランチは phase番号_英語の目的 の形式で命名する。コミットメッセージは日本語で記述してよい。
