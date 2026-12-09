# Japan Earthquake Alerts — Omarchy のバーに緊急地震速報

[English](README.md) | 日本語

緊急地震速報を Omarchy のバーに表示してチャイムで知らせ、ポップアップで最近の
地震を表示します。

<img src="preview.png" alt="Japan Earthquake Alerts のポップアップ" width="321">

**バー:** 普段は `󱑽` のアイコンだけです。緊急地震速報が出ている間は、予想最大震度を
`󰀦 震度6弱` のように警告色で表示します。

**ポップアップ**（左クリック）:

- 速報中は、震源・予想最大震度・マグニチュード・深さの帯と、強い揺れが予想される地域
- 最近の地震6件（気象庁の発表）。津波警報・注意報も表示します
- 防災科研の強震モニタのページを、バーの横の角に小さなフローティングウィンドウ
  （ウェブアプリ、全ワークスペースにピン留め）で開くボタン。もう一度押すと、
  開いているウィンドウを呼び戻します。表示しているのはブラウザが開いた防災科研の
  ページそのもので、プラグイン自体は強震モニタから何も取得しません

中クリックで地震一覧を更新します。
`omarchy-shell shell toggle io.github.shignax.japan-eq` をキーに割り当てれば、
キーボードからも開けます。

## 警報

- **緊急地震速報:** デスクトップ通知を出し、チャイムを鳴らし、ポップアップを自動で
  開きます。対象は、その地震の第1報、予想震度が上がったとき、予報が警報に変わった
  ときです。取消は通知だけで、訓練報やテスト配信は無視します。
  - 既定では **警報** だけを受け取ります。警報は気象庁が震度5弱以上を予想したときに
    出るので、知らせるのは強い揺れのときだけです。
  - `eewForecast` を有効にすると、もっと小さな地震の **予報** も受け取ります
    （気象庁は M3.5 以上か予想震度3以上で発表します）。予報で知らせるのは、
    予想最大震度が `eewForecastScale`（既定は震度3）以上のときだけで、それより
    小さい予報はバーとポップアップに表示するだけです。続報で予想震度が上がって
    しきい値に達したら、その時点で知らせます。
- **速報のない地震情報:** 最大震度が `quakeAlertScale`（既定は震度3）以上の新しい
  地震情報でも同じように知らせます。シェル起動時に過去の情報で鳴ることはなく、
  直前10分以内に速報で鳴った地震では二重に鳴りません。

警報で自動的に開いたポップアップはキーボードのフォーカスを奪いません。速報が
終わってから90秒で自動的に閉じます。すぐ閉じたいときはウィジェットをクリック
してください。

`kmoniOnAlert` を有効にすると、緊急地震速報のときに強震モニタのウィンドウも
ポップアップの横に開きます。開くのは1つの地震につき1回だけで、キーボードの
フォーカスは元のウィンドウに戻ります。既定はオフです。有効にした全員の PC が
同じ瞬間に防災科研のページを読み込むため、防災科研のサービスが最も混み合う
ときに負荷をかけることになるからです。

**公式の警報サービスではありません。** 緊急地震速報は非公式の中継サービスを
定期的に確認して受け取るため、早くても1〜3秒ほど遅れ、遅延や取りこぼしもありえます。
身の安全の判断には使わず、テレビ・ラジオ・携帯電話の緊急速報などの公式の手段を
使ってください。

## インストール

```bash
omarchy plugin add https://github.com/shignax/omarchy-japan-earthquake-alerts.git --enable
```

`--enable` を付けるとプラグインが有効になり、バーのどこに置くかを聞かれます。
自分で置く場合は次のとおりです。

```bash
omarchy bar put io.github.shignax.japan-eq --section right
```

更新は `omarchy plugin update io.github.shignax.japan-eq` です。

### 削除

```bash
omarchy plugin remove io.github.shignax.japan-eq
```

プラグインを無効にしてフォルダを削除します。設定は
`~/.config/omarchy/shell.json` のウィジェットの項目を消すまで残ります。

### ローカルのチェックアウトから（開発用）

```bash
dest=~/.config/omarchy/plugins/io.github.shignax.japan-eq
mkdir -p "$dest/i18n" "$dest/sounds"
cp manifest.json BarWidget.qml Model.js "$dest/"
cp i18n/*.json "$dest/i18n/"
cp sounds/alert.oga "$dest/sounds/"
omarchy bar put io.github.shignax.japan-eq --section right
```

フォルダをシンボリックリンクにせず、ファイルをコピーしてください。Omarchy は
シンボリックリンクのプラグインフォルダを受け付けません。変更のたびに `cp` を
やり直します。バーが古いコードのままなら `omarchy restart shell` を実行して
ください。

### 依存関係

すべて標準の Omarchy に含まれています。

- `curl` 8.4 以降（すべての通信）
- `pw-play`（PipeWire、チャイムの再生）
- `omarchy-notification-send`（デスクトップ通知）
- `omarchy-launch-webapp` と Chromium 系のブラウザ（強震モニタのページを開く）、
  `hyprctl`（そのウィンドウを探す）

## 設定

`~/.config/omarchy/shell.json` のウィジェットの項目に書きます。

```json
{
  "id": "io.github.shignax.japan-eq",
  "eewPolling": true,
  "eewForecast": false,
  "quakePolling": true,
  "notifications": true,
  "sound": true,
  "soundFile": "",
  "soundVolume": 0.5,
  "autoOpen": true,
  "kmoniOnAlert": false,
  "eewForecastScale": "3",
  "quakeAlertScale": "3"
}
```

| 設定 | 既定値 | |
|---|---|---|
| `eewPolling` | `true` | 2秒ごとに緊急地震速報を確認します。`false` ではポップアップを開いている間だけ確認します |
| `eewForecast` | `false` | 緊急地震速報の予報も受け取ります（P2P地震情報の代わりに Wolfx から取得） |
| `quakePolling` | `true` | 1分ごとに地震一覧を取得します。`false` ではポップアップを開いたときだけ取得します |
| `notifications` | `true` | デスクトップ通知 |
| `sound` | `true` | チャイム |
| `soundFile` | `""` | 同梱のチャイムの代わりに鳴らす音声ファイル |
| `soundVolume` | `0.5` | チャイムの音量（0.0〜1.0、システム音量に対する割合） |
| `autoOpen` | `true` | 警報時にポップアップを自動で開く |
| `kmoniOnAlert` | `false` | 緊急地震速報のときに強震モニタのウィンドウも開く（フォーカスは移しません） |
| `eewForecastScale` | `"3"` | `eewForecast` のとき、予報で知らせる予想最大震度の下限。`""` で予報では知らせません。警報は常に知らせます |
| `quakeAlertScale` | `"3"` | 地震情報で知らせる最大震度の下限（`"1"`〜`"7"`、`"5弱"`、`"5強"` など）。`""` で地震情報では知らせません |

## データの取得元と通信

| 内容 | 取得元 | 頻度 | サイズ上限 |
|---|---|---|---|
| 緊急地震速報（警報） | [P2P地震情報](https://www.p2pquake.net/develop/) `/v2/history?codes=556` | 2秒ごと（`eewPolling`） | 64 KB |
| 緊急地震速報（予報・警報）※代わりに | [Wolfx](https://wolfx.jp/en/docs/open-api/) `jma_eew.json` | 2秒ごと（`eewForecast` のときだけ） | 64 KB |
| 最近の地震 | P2P地震情報 `/v2/history?codes=551` | 1分ごと（`quakePolling`）とポップアップを開いたとき | 256 KB |

通信はすべて読み取りだけの HTTPS の GET で、1件ごとに `curl` を固定の引数で
起動します（シェルは介しません）。サイズ上限は curl が受信中に適用し
（`--max-filesize`）、リダイレクトは追わず、圧縮も要求しません。速報の確認は
どちらの取得元も1回あたり約1KBです。既定の設定では P2P地震情報へのリクエストは
毎分約31回で、公開されている上限（毎分60回）に収まります。

受け取ったデータは信頼しません。JSON は `Model.js` ですべての項目を検証・範囲
チェックしてから使い、文字列は制御文字とマークアップを取り除いてプレーンテキストと
してだけ表示し、通知にはシェルを介さずプログラムの引数として渡します。

どちらの取得元も気象庁の発表を中継する非公式のサービスです。

- P2P地震情報は、商用・非商用を問わず無料で利用でき、無保証です。API の説明では、
  緊急地震速報（警報）としての利活用は非推奨とされています。
- Wolfx は個人による非公式のプロジェクトです。利用規約で、エンドユーザーへの表示や
  通知は認められています。

強震モニタのボタンは、防災科研のページ `http://www.kmoni.bosai.go.jp/` をブラウザで
開き、そのウィンドウを Hyprland でフローティング・サイズ変更・ピン留めするだけです。このプラグインは気象庁・防災科研・P2P地震情報・Wolfx のいずれとも
無関係で、独自の予報は行いません。

## テスト

```bash
node --test tests/
```

`tests/model.test.mjs` で、保存した実際の応答（`tests/fixtures/`）を使った両方の
速報と地震情報の解析・検証（マークアップを含む入力を含む）、警報の条件、curl の
引数を確認しています。

地震を待たずに警報を試すには、ウィジェットの項目に `"sandbox": true` を書きます。
P2P地震情報のサンドボックス（`api-v2-sandbox.p2pquake.net`）を読むようになります。
サンドボックスは2023年の実際の情報を約30秒ごとに1件ずつ流し直しています。

- サンドボックスを有効にした時点で出ている緊急地震速報で、すぐに警報が出ます。
  その後に新しく出た速報でも警報が出ます。
- 通知とポップアップには「サンドボックス」と表示します。
- `eewForecast` は無視します（Wolfx にはサンドボックスがありません）。
- サンドボックスの緊急地震速報は数時間おきにしか出ません。速報の警報をもう一度
  試すときは、`sandbox` をいったん無効にしてから有効に戻してください。

試し終わったら設定を消してください。

`tools/gen-alert-sound.py` で `sounds/alert.oga` を作り直せます。

## ライセンス

MIT。[LICENSE](LICENSE) を参照してください。
