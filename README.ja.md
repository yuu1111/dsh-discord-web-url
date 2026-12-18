# dsh-discord-web-url

[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) の `dsh web` 起動時に 起動トークン付きの Web GUI の URL を Discord の Webhook へ投稿するプラグイン

[English](README.md)

## 作った理由

`dsh web` は起動のたびに新しい起動トークンを作り 自分の端末へ `dsh web: http://127.0.0.1:3080/?token=...` と表示する Tailscale などを経由してスマホから GUI へ入る場合 その行は手元に無い このプラグインは同じ URL を Discord へ送り どこからでも開けるようにする

## 導入

DSH `0.3.0-rc.2` または互換性のある `0.3.x` が必要

```powershell
dsh plugin --profile web add dsh-discord-web-url
```

導入後は `dsh web` を再起動する

ブラウザーを自動で開かない構成では WebApp の `printUrl` を既定の有効のままにする 端末への URL 表示もブラウザーの自動起動も無効な場合 DSH は起動 URL を通知しないため Discord への投稿も行われない

## 設定

**プラグイン → dsh-discord-web-url** を開いて保存する

| 項目 | 保存先 | 意味 |
| --- | --- | --- |
| Discord Webhook の URL | 認証情報ストアの `webhookRef` | 投稿先 書き込み専用で 保存後は表示しない |
| Web GUI の URL | プロファイルのこのプラグイン行（`url`） | トークンを付ける前の投稿する URL 空欄なら公開 URL |

Tailscale Serve の場合は Web GUI の URL に `https://host.tailnet.ts.net:3080/` のような公開側の URL を入れる

どちらも投稿の時点で読むため ファイルを編集しなくても次の起動から反映される Webhook は設定ファイルに書かない `webhookRef`（既定 `DSH_DISCORD_WEBHOOK_URL`）が認証情報の名前で 認証情報ストアが無い構成では同名の環境変数を読む

## セキュリティ

投稿された URL を持つ人は誰でも owner として GUI へ入れる 投稿先は自分だけが読めるチャンネルにし Webhook の URL も秘密値として扱う URL は `<...>` で囲んで送るため Discord がリンクのプレビューのために取得しにいくことは無い

## 仕組み

- WebApp の起動時に `webserver/entry-url` から Token Provider のログイン URL を受け取る ログイン URL がなければ投稿しない
- Web GUI の URL を設定している場合は その URL に起動トークンを付けて投稿する
- 投稿はプロセスごとに1度だけで patch の再読込では送り直さない
- 投稿の失敗は警告に留め 起動は止めない
- ブラウザ側は `plugins.bundle.config` スロットへこの bundle の設定面を登録する URL は下書きを溜めて保存する設定フィールド Webhook は `remote.credentials` へ書く書き込み専用のフィールドで 組み込みの Web 検索の API キーと同じ扱い

## ライセンス

MIT
