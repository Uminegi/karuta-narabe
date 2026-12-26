"""並べた陣の写真を合成し、正解データ（JSON）と一緒に書き出す。使い方は --help を参照。"""

import argparse
import io
import json
import os
import sys
import zlib
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

from cards import load_real_cards, make_dummy_cards
from effects import apply_effects
from layout import (
    CARD_ASPECT,
    ROWS,
    bend_rows,
    measure_gaps,
    overlap_area,
    place_cards,
    place_opponent,
    push_together,
    scatter_outliers,
)
from scene import BACKGROUNDS, apply, camera_homography, distort, render_floor, take_photo

ROOT = Path(__file__).resolve().parents[2]
PRIVATE = ROOT / "private"
TESTSET = Path(__file__).with_name("testset.json")


def ratio(text: str) -> float:
    value = float(text)
    if not 0 <= value <= 1:
        raise argparse.ArgumentTypeError("0〜1で指定してください")
    return value


def not_negative(text: str) -> float:
    value = float(text)
    if value < 0:
        raise argparse.ArgumentTypeError("0以上で指定してください")
    return value


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.ArgumentDefaultsHelpFormatter
    )
    out = parser.add_argument_group("出力")
    out.add_argument("--seed", type=int, default=0, help="乱数の種。同じ種と引数なら同じ画像になる")
    out.add_argument("--count", type=int, default=1, help="種を1ずつ増やしながら作る枚数")
    out.add_argument("--out", type=Path, default=PRIVATE / "synthetic", help="出力先。private/ の中に限る")
    out.add_argument("--name", help="ファイル名（拡張子なし）。省略時はモードと種から付ける")
    out.add_argument("--width", type=int, default=1600, help="画像の幅（画素）")
    out.add_argument("--height", type=int, default=1200, help="画像の高さ（画素）")
    out.add_argument("--testset", action="store_true", help="testset.json の一式を作る（Vitest 用）")
    out.add_argument("--batch", type=Path, help="testset.json と同じ形のファイルにある一式を、--out に作る")
    out.add_argument("--jobs", type=int, default=1, help="一式を作るときに同時に動かす数")

    cards = parser.add_argument_group("札")
    cards.add_argument(
        "--cards", choices=["auto", "real", "dummy"], default="auto", help="auto は、札の画像があれば real、なければ dummy"
    )
    cards.add_argument("--dummy-seed", type=int, default=0, help="ダミー札の絵柄の種")
    cards.add_argument("--dummy-white-rate", type=ratio, default=0.3, help="絵の背景が白っぽいダミー札の割合")
    cards.add_argument("--flip-rate", type=ratio, default=0, help="180度回して置く札の割合")

    layout = parser.add_argument_group("並べ方（長さは札の幅 = 1）")
    layout.add_argument("--mode", choices=list(ROWS), default="team", help="団体戦 / 個人戦")
    layout.add_argument("--empty-side", choices=["left", "right"], default="right", help="最下段の空く側")
    layout.add_argument("--gap", type=not_negative, default=0.13, help="札と札の隙間")
    layout.add_argument("--gap-jitter", type=not_negative, default=0, help="隙間のばらつき（標準偏差）")
    layout.add_argument("--pos-jitter", type=not_negative, default=0, help="札ごとの位置のばらつき（標準偏差）")
    layout.add_argument("--angle-jitter", type=not_negative, default=0, help="札ごとの傾きのばらつき（標準偏差、度）")
    layout.add_argument("--common-tilt", type=float, default=0, help="段に対する、全札共通の傾き（度）")
    layout.add_argument("--bow", type=float, default=0, help="段を弓なりに曲げる。両端を中央より手前（負なら奥）にずらす距離")
    layout.add_argument("--bow-follow", action="store_true", help="--bow のとき、札の向きも曲がりに沿わせる")
    layout.add_argument("--outliers", type=int, default=0, help="大きくずらす札の枚数")
    layout.add_argument("--outlier-shift", type=not_negative, default=0.3, help="大きくずらす札の、ずらす距離")
    layout.add_argument("--outlier-angle", type=not_negative, default=20, help="大きくずらす札の、傾ける角度（度）")

    layout.add_argument("--avoid-overlap", action="store_true", help="札が重なったら、重ならない並びになるまで引き直す")
    layout.add_argument("--touch", type=int, default=0, help="隣の札とくっつける組の数")
    layout.add_argument("--overlap", type=not_negative, default=0, help="--touch の組を重ねる深さ。0なら触れるだけ")

    opponent = parser.add_argument_group("相手の札（自陣の向こう側）")
    opponent.add_argument(
        "--opponent",
        choices=["none", "one-row", "full", "cut"],
        default="none",
        help="なし / 手前の1段だけ / 全部 / 画像の上端で切れる",
    )
    opponent.add_argument("--center-gap", type=not_negative, default=0.39, help="自陣と相手の札の間隔（約3cm）")
    opponent.add_argument(
        "--cut-row", type=int, default=0, help="cut のとき、手前から何段目（0から）の途中で切るか"
    )

    camera = parser.add_argument_group("撮り方")
    camera.add_argument("--tilt", type=float, default=0, help="真上からの傾き（度、0〜45）")
    camera.add_argument("--tilt-azimuth", type=float, default=0, help="傾ける方位（度）。0は手前から奥を見る向き")
    camera.add_argument(
        "--lens-distortion",
        type=float,
        default=0,
        help="レンズのゆがみ。画像の角が中心へ寄る割合で、負なら樽形（-0.1〜0.1）。実写2枚からの仮の見積もりは -0.035",
    )
    camera.add_argument("--roll", type=float, default=0, help="画像の中での並び全体の回転（度）")
    camera.add_argument("--fill", type=ratio, default=0.9, help="並び全体が画像に占める割合")

    floor = parser.add_argument_group("床")
    floor.add_argument("--background", choices=list(BACKGROUNDS), default="tatami", help="床の色")
    floor.add_argument(
        "--pattern", nargs="*", choices=["weave", "border", "grain"], default=[], help="模様: 畳の目 / 畳のへり / 木目"
    )

    light = parser.add_argument_group("光と影（強さ 0〜1）")
    light.add_argument("--card-shadow", type=ratio, default=0, help="札の厚みによる細い影")
    light.add_argument("--hand-shadow", type=ratio, default=0, help="手や体による大きな影")
    light.add_argument("--light-gradient", type=ratio, default=0, help="照明のムラ")
    light.add_argument("--glare", type=ratio, default=0, help="反射による白飛び")
    light.add_argument("--color-temp", type=float, default=0, help="色温度。-1（青い）〜 1（赤い）")

    quality = parser.add_argument_group("画質")
    quality.add_argument("--defocus", type=not_negative, default=0, help="ピンボケの半径（画素）")
    quality.add_argument("--motion-blur", type=not_negative, default=0, help="手ブレの長さ（画素）")
    quality.add_argument("--noise", type=not_negative, default=0, help="ノイズの標準偏差（0〜255の明るさで）")
    quality.add_argument("--jpeg-quality", type=int, help="JPEG の画質（1〜95）。省略時は PNG で劣化なし")
    return parser


def validate(parser: argparse.ArgumentParser, args) -> None:
    if not args.out.resolve().is_relative_to(PRIVATE):
        parser.error(f"--out は {PRIVATE} の中にしてください（合成画像をコミットしないため）")
    if not 0 <= args.tilt <= 45:
        parser.error("--tilt は0〜45にしてください")
    if not -0.1 <= args.lens_distortion <= 0.1:
        parser.error("--lens-distortion は-0.1〜0.1にしてください")
    if not -1 <= args.color_temp <= 1:
        parser.error("--color-temp は-1〜1にしてください")
    if not 0 <= args.outliers <= sum(ROWS[args.mode]):
        parser.error("--outliers は0から札の枚数までにしてください")
    if args.fill == 0 or args.width < 1 or args.height < 1 or args.count < 1:
        parser.error("--fill, --width, --height, --count は0より大きくしてください")
    if args.jpeg_quality is not None and not 1 <= args.jpeg_quality <= 95:
        parser.error("--jpeg-quality は1〜95にしてください")
    if args.name and args.count > 1:
        parser.error("--name と --count は一緒に使えません")


class CardPool:
    """札の画像を1度だけ用意して使い回す"""

    def __init__(self):
        self._cache = {}

    def get(self, args) -> tuple[str, list]:
        source = args.cards
        if source == "auto":
            source = "real" if any((PRIVATE / "cards").glob("*.jpg")) else "dummy"
        key = source if source == "real" else (source, args.dummy_seed, args.dummy_white_rate)
        if key not in self._cache:
            self._cache[key] = (
                load_real_cards(PRIVATE / "cards")
                if source == "real"
                else make_dummy_cards(args.dummy_seed, args.dummy_white_rate)
            )
        return source, self._cache[key]


def generate(args, pool: CardPool, name: str) -> Path:
    def rng_for(part: str) -> np.random.Generator:
        # 部分ごとに別の乱数を使い、効果を足しても札の並びが変わらないようにする
        return np.random.default_rng([args.seed, zlib.crc32(part.encode())])

    source, deck = pool.get(args)
    for attempt in range(5000):
        suffix = f"-{attempt}" if attempt else ""
        placements = place_cards(args, rng_for("layout" + suffix))
        bend_rows(placements, args)
        scatter_outliers(placements, args, rng_for("outliers" + suffix))
        if not args.avoid_overlap or count_overlaps(placements) == 0:
            break
    else:
        sys.exit(f"{name}: 重ならない並びが見つかりません。ばらつきを小さくするか、--gap を広げてください")
    contacts = push_together(placements, args, rng_for("touch"))
    opponent = []
    if args.opponent != "none":
        opponent = place_opponent(placements, args, rng_for("opponent-layout"), rng_for("opponent"))
        for p in opponent:
            p.opponent = True
    everyone = placements + opponent
    if len(deck) < len(everyone):
        sys.exit(f"札の画像が足りません: {len(everyone)}枚必要ですが、{len(deck)}枚しかありません")
    dealt = [deck[i] for i in rng_for("deal").permutation(len(deck))[: len(everyone)]]

    corners = [p.corners() for p in placements]
    if args.touch == 0:
        warn_overlaps(name, placements)
    framed, top = corners, None
    if args.opponent == "full":
        framed = corners + [p.corners() for p in opponent]
    elif args.opponent != "none":
        # 手前の段の向こうの隙間か、指定した段の途中が、画像の上端に来るようにする
        front = np.concatenate(corners)[:, 1].min() - args.center_gap
        if args.opponent == "one-row":
            top = front - CARD_ASPECT - args.gap / 2
        else:
            depth = rng_for("cut").uniform(0.25, 0.75)
            top = front - args.cut_row * (CARD_ASPECT + args.gap) - depth * CARD_ASPECT
    to_image = camera_homography(np.concatenate(framed), args, top)
    canvas, mask, to_canvas = render_floor(everyone, [image for _, image in dealt], to_image, args, rng_for)

    def seen(points) -> np.ndarray:
        return distort(apply(to_image, points), args)

    photo = take_photo(canvas, to_image, to_canvas, args)
    card_mask = take_photo(mask, to_image, to_canvas, args)
    centers = seen([p.center for p in placements])
    photo = apply_effects(photo.astype(np.float32) / 255, card_mask, centers, args, rng_for)
    pixels = np.rint(photo * 255).astype(np.uint8)

    args.out.mkdir(parents=True, exist_ok=True)
    image_path = args.out / f"{name}.{'jpg' if args.jpeg_quality else 'png'}"
    options = {"quality": args.jpeg_quality} if args.jpeg_quality else {"compress_level": 1}
    buffer = io.BytesIO()
    Image.fromarray(pixels).save(buffer, "JPEG" if args.jpeg_quality else "PNG", **options)
    image_path.write_bytes(buffer.getvalue())

    truth = {
        "image": {"file": image_path.name, "width": args.width, "height": args.height},
        "mode": args.mode,
        "rows": ROWS[args.mode],
        "emptySide": args.empty_side,
        # floor は、斜め補正が完全にできたときの座標。札の幅 = 1、段は水平
        "card": {"width": 1, "height": CARD_ASPECT, "source": source},
        "gap": args.gap,
        "gaps": measure_gaps(placements),
        "contacts": contacts,
        # 画像の座標 = レンズのゆがみ(floorToImage · 床面の座標)
        "floorToImage": to_image.tolist(),
        "lensDistortion": args.lens_distortion,
        "cards": [
            {
                "row": p.row,
                "col": p.col,
                "name": card_name,
                "flipped": p.flipped,
                "offset": point(p.offset),
                "floor": {"center": point(p.center), "angleDeg": p.angle_deg, "corners": points(c)},
                "image": {"center": point(center), "corners": points(seen(c))},
            }
            for p, (card_name, _), c, center in zip(placements, dealt, corners, centers)
        ],
        # 自陣だけを取り出せたかを確かめるための、相手の札の場所（画像の外にはみ出すこともある）
        "opponentCards": [{"image": {"corners": points(seen(p.corners()))}} for p in opponent],
        "options": {
            k: v for k, v in vars(args).items() if k not in ("out", "name", "count", "testset", "batch", "jobs")
        },
    }
    (args.out / f"{name}.json").write_text(
        json.dumps(truth, ensure_ascii=False, indent=1), encoding="utf-8", newline="\n"
    )
    return image_path


def point(p) -> dict:
    return {"x": float(p[0]), "y": float(p[1])}


def points(ps) -> list[dict]:
    return [point(p) for p in ps]


def count_overlaps(placements: list) -> int:
    return sum(overlap_area(a, b) > 1e-4 for i, a in enumerate(placements) for b in placements[i + 1 :])


def warn_overlaps(name: str, placements: list) -> None:
    pairs = count_overlaps(placements)
    if pairs:
        print(f"注意: {name} は札が{pairs}か所で重なっています。ばらつきを小さくするか、--gap を広げてください", file=sys.stderr)


_pool = CardPool()


def generate_case(args) -> Path:
    return generate(args, _pool, args.name)


def generate_batch(parser: argparse.ArgumentParser, args, source: Path, out: Path) -> None:
    cases = []
    for case in json.loads(source.read_text(encoding="utf-8")):
        common = ["--cards", args.cards, "--out", str(out), "--name", case["name"]]
        case_args = parser.parse_args([*common, *case["args"]])
        validate(parser, case_args)
        cases.append(case_args)
    if args.jobs == 1:
        for case_args in cases:
            print(generate_case(case_args))
        return
    with ProcessPoolExecutor(min(args.jobs, os.cpu_count() or 1)) as executor:
        for path in executor.map(generate_case, cases, chunksize=4):
            print(path)


def main() -> None:
    parser = build_parser()
    args = parser.parse_args()
    validate(parser, args)

    if args.testset:
        generate_batch(parser, args, TESTSET, args.out / "testset")
        return
    if args.batch:
        generate_batch(parser, args, args.batch, args.out)
        return

    first = args.seed
    for args.seed in range(first, first + args.count):
        print(generate(args, _pool, args.name or f"{args.mode}-{args.seed:04d}"))


if __name__ == "__main__":
    main()
