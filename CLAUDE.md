# 埼玉県郷土かるた 並べ判定ツール

並べ終えた自陣を撮影し、「並べる時間」と「きれいさ」を採点するWebアプリ。
要件は [REQUIREMENTS.md](REQUIREMENTS.md)。矛盾や未決定の点に気づいたら、勝手に決めずに質問する。

## 約束事

- **札の画像と、そこから作った合成画像、実写は絶対にコミットしない**（イラストに著作権がある）。
  - どちらも `private/` の中だけに置く。`.gitignore` で除外済み。生成スクリプトも `private/` の外には書き出さない。
  - コミットの前に `git diff --cached --name-only` で、`private/` や画像が入っていないことを確かめる。
- **採点の重み・係数・曲線は `src/config/settings.json` に置き、コードに直接書かない。** 値の根拠は `"$comment"` に書く。項目を足したら `src/config/settings.ts` の型と検査も直す。
- **採点ロジック（`src/scoring/`）は画像処理と切り離した純粋な関数にする。** 入力は、斜め補正を済ませた札の座標・段の構成・かかった時間。
- **検出（`src/detection/`）は画面やカメラから切り離す。** 入力は画像と段の構成、出力は自陣の札の四隅か、撮り直しの理由。採点には、写真の座標 `corners` ではなく、補正した床面の座標 `floor` を渡す。
- **CI には札の画像がない前提で動かす。** 札の画像が必要なテストは、なければスキップする。CI の合成テストはダミー札で回す。
- **実機確認は GitHub Pages で行う。** main に push すると、テストが通ったあと自動で公開される。push から公開までを短く保つ。
  - 公開先: https://uminegi.github.io/karuta-narabe/
  - 画面の右下に版の目印（コミットのハッシュとビルド日時）を出す。
- **新しい版が出たらすぐ切り替える。** 起動時と画面に戻ったときに `version.json` を見て、違えば読み込み直す（`src/version/update.ts`）。
  - PWA にするときは、新しい Service Worker をすぐ有効にし（`registerType: 'autoUpdate'`、`skipWaiting`、`clientsClaim`）、`version.json` はキャッシュさせない。
  - 計っている間から結果までは読み込み直さない（`src/app/session.ts` の `isBusy`）。時間とモードは sessionStorage に残し、読み込み直されても続きから始める。

## 採点の決めごと

- 「隙間が同じ」とは、中心の間隔が横は「幅＋隙間」、上下は「高さ＋隙間」という意味。
- 札の縦横比は、入力された札の大きさの平均から求める。1.4 を使うのは合成画像だけ。
- 向きの基準は、当てはめた格子（段）の向き。全札の平均の向きではない。
- 斜め補正に使うのは札の形（同じ大きさの長方形）だけ。札の向きを段にそろえる処理はしない。
- 型紙は、見つからなかった札の探し直しと、誤検出の除去だけに使う。位置を推測しただけの札は採点に渡さず、23枚そろわなければ撮り直しにする。
- 誤検出の除去はゆるく判定し、本物の札を捨てていないことを、大きく崩した合成画像（testset の `*-messy` と `*-outliers`）でも確かめる。
- 同じ札に候補の長方形が複数あれば、大きさと縁のはっきりさで選ぶ。型紙に近いほうを選ぶと点が甘くなる。
- 時間の点数は「時間係数×100」。基準時間ちょうどで100点、速ければ100点を超える。

## 検出の決めごと

- 縁は明暗の向きで見分ける。札の外側の縁は「内側（白い縁）が明るい」、絵の枠や影の外縁は「外側が明るい」。
- 外側の縁が見えない辺は、絵の枠を、同じ写真で測った縁の幅だけ広げて決めてよい。推測した辺の数は結果に出す。
- 自陣は画像の下側にある前提。札を段にまとめ、下から団体は2段、個人は3段を自陣とし、上の段は相手の札として段ごと除く。1枚ずつ選んで除かない。
- 自陣の各段の枚数が段の構成と合わなければ、足りなくても余っても撮り直しにする。間違った位置のまま成功と返すより、撮り直しのほうがよい。
- OpenCV.js は `@techstark/opencv-js` の 5.0.0-release.1 に固定。Node とブラウザの Web Worker の両方で動くことを確認済み。

## 斜め補正の決めごと

- 傾き・レンズのゆがみ・焦点距離・縦横比は「すべての札が同じ大きさの長方形」という条件だけから求める（`src/detection/camera.ts`）。段のまっすぐさや間隔は使わない。
- 流れは `src/detection/detect.ts`：四角形を拾う → カメラを求める → 真上から見た画像に直す → `flat.ts` で検出する → 見つかった札で求め直す。
- レンズの中心は画像の中心にある前提。端を切り取った写真では、傾きと縦横比を読み違える。合成画像でも、撮った画像をずらさず、カメラを動かす。
- 床のたわみは、レンズのゆがみと見分けにくい。平らでない床では、傾けて撮るほど点が下がる。
- 今ある実写3枚は、ソファの座面で撮ったもので、並びも崩れている。ゆがみの大きさ（約-0.035）は仮の値とし、点数はきれいな並びの基準に使わない。この3枚に合わせてしきい値を変えない。

## 画面の決めごと

- 画面は `src/app/`、写真を開く処理は `src/photo/`、画像処理を動かす Web Worker は `src/analysis/`。写真を開いて向きを直すところまでは画面側、縮小から採点までは Worker で行う。
- 小学生が使うので、ボタンと文字は大きく、言葉はやさしくする。4年生以上で習う漢字には読みがなを付けるか、ひらがなにする。
- 共有する写真は、必ず canvas で描き直したものにする（撮影場所などの情報を残さないため）。JSON に書いてよい写真の情報は、機種名・焦点距離・35mm換算の焦点距離・画像の大きさだけ。日時、場所、元のファイル名は書かない。
- テスト用モードは、URL の最後に `?test` を付けたときだけ出す。
- 新しい Chrome の `window.scrollTo` は Promise を返す。`useEffect(() => window.scrollTo(…))` と書くと画面が止まる。

## コマンド

| 目的 | コマンド |
|---|---|
| 開発サーバー | `npm run dev` |
| 型の検査 | `npm run typecheck` |
| すべてのテスト | `npm test` |
| 採点などのテストだけ | `npm run test:unit` |
| 合成画像のテストだけ | `npm run test:synthetic`（`private/synthetic/testset/` がなければスキップ） |
| ビルド | `npm run build` |
| 検出の精度の表を作る | `npm run evaluate`（引数は `npm run evaluate -- --help`） |
| 傾き・ゆがみ・弓なりの精度を測る | `npm run evaluate -- --group correction`（設定を変えて比べるなら `--variant full,no-lens,aspect-1.36`） |
| 実写に検出した枠を重ねる | `npm run photos`（個人戦は `-- --mode individual`、レンズの補正を切るなら `-- --no-lens`） |

- 精度の表は `private/evaluation/` に、枠を重ねた画像は `private/detected/` に出る。実写は `private/photos/` に JPEG か PNG で置く。
- 検出を直したら `npm run evaluate` で全条件を確かめる。調整に使った種だけで良くなっていないか、`--first-seed` を変えて測る。

合成画像（Python）の準備は最初の1回だけ：

```powershell
python -m venv .venv
.venv\Scripts\python -m pip install -r tools/synth/requirements.txt
```

```powershell
# Vitest が読む一式（private/synthetic/testset/）。中身は tools/synth/testset.json
.venv\Scripts\python tools/synth/generate.py --testset --cards dummy
# 1枚だけ、条件を指定して作る。引数の一覧は --help
.venv\Scripts\python tools/synth/generate.py --seed 1 --background tatami --pattern weave border --tilt 20 --pos-jitter 0.02 --angle-jitter 2
```

正解JSONの座標は2種類。`floor` は真上から見た床面（札の幅 = 1、段は水平）、`image` は画像上の画素（画素の中心が整数）。
