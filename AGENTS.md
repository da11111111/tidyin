# tidyin

iOSを先行し、App Storeで一般公開後にAndroidを再開する。

プライベートリポジトリ da11111111/tidyin の GitHub Actions を使う。Windows から GitHub CLI で `ios-build.yml` を作業ブランチ指定で手動実行し、現段階は既定のコンパイル結果を確認する。シミュレータは各フェーズの最終確認で使う。フェーズ1〜7のiPhone実機確認はフェーズ7の最後にまとめて行う。

既存ファイルと履歴を保全する。作業ごとに develop からブランチを切る。この段階はコンパイルと適用可能な試験が成功した変更を develop に統合する。main への反映時は検証済みの develop から fast-forward する。追加課金上限は変更しない。枠不足で実行できない場合は利用枠の回復を待つ。
