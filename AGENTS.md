# tidyin

iOSを先行し、App Storeで一般公開後にAndroidを再開する。

ビルドとシミュレータ試験にはプライベートリポジトリ da11111111/tidyin の GitHub Actions を使う。Windows から GitHub CLI で `ios-build.yml` を作業ブランチ指定で手動実行する。実行結果、テスト結果、スクリーンショットのアーティファクトを確認する。実機検証は別途記録する。

既存ファイルと履歴を保全する。作業ごとに develop からブランチを切る。ビルドとシミュレータ試験が成功した変更を develop に統合する。main への反映時は検証済みの develop から fast-forward する。追加課金上限は変更しない。枠不足で実行できない場合は利用枠の回復を待つ。
