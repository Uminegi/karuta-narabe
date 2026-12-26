"""床と札を真上から見た絵を作り、カメラから見た画像に変換する。"""

import cv2
import numpy as np

from cards import CARD_H, CARD_W
from layout import CARD_ASPECT, Placement, rotation

BACKGROUNDS = {
    "tatami": (198, 188, 142),
    "white": (236, 234, 229),
    "bright-white": (246, 245, 242),  # 札の縁（252）とほとんど差がない床
    "dark": (46, 48, 54),
    "wood": (184, 142, 98),
}
HFOV_DEG = 65  # スマホの標準カメラの、長辺方向のおおよその画角
MAX_CANVAS = 5000


def translate(x: float, y: float) -> np.ndarray:
    return np.array([[1, 0, x], [0, 1, y], [0, 0, 1]], float)


def apply(matrix: np.ndarray, points: np.ndarray) -> np.ndarray:
    return cv2.perspectiveTransform(np.asarray(points, float).reshape(-1, 1, 2), matrix).reshape(-1, 2)


def distort(points: np.ndarray, args) -> np.ndarray:
    """レンズのゆがみ。画像の中心からの距離 r を r(1 + k(r/R)^2) にする。R は中心から角までの距離"""
    center = np.array([(args.width - 1) / 2, (args.height - 1) / 2])
    v = np.asarray(points, float) - center
    r2 = (v**2).sum(axis=-1, keepdims=True) / (args.width**2 + args.height**2) * 4
    return center + v * (1 + args.lens_distortion * r2)


def undistort(points: np.ndarray, args) -> np.ndarray:
    center = np.array([(args.width - 1) / 2, (args.height - 1) / 2])
    target = np.asarray(points, float) - center
    v = target
    for _ in range(12):
        r2 = (v**2).sum(axis=-1, keepdims=True) / (args.width**2 + args.height**2) * 4
        v = target / (1 + args.lens_distortion * r2)
    return center + v


def take_photo(canvas: np.ndarray, to_image: np.ndarray, to_canvas: np.ndarray, args) -> np.ndarray:
    size = (args.width, args.height)
    warp = to_image @ np.linalg.inv(to_canvas)
    if args.lens_distortion == 0:
        return cv2.warpPerspective(canvas, warp, size, flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    pixels = np.stack(np.meshgrid(np.arange(args.width), np.arange(args.height)), axis=-1)
    source = apply(np.linalg.inv(warp), undistort(pixels, args)).reshape(args.height, args.width, 2).astype(np.float32)
    return cv2.remap(canvas, source, None, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)


def camera_homography(corners: np.ndarray, args, top: float | None = None) -> np.ndarray:
    """床面の座標から画像の座標（画素の中心が整数）への変換。並び全体が fill の割合に収まる距離から撮る。
    top を渡すと、並びの中央でその高さ（床面の y）が画像の上端に来るように、カメラを手前へ動かす。
    撮った画像をずらすと、端を切り取った写真と同じになり、レンズの中心が画像の中心から外れてしまう"""
    w, h = args.width, args.height
    focal = max(w, h) / 2 / np.tan(np.deg2rad(HFOV_DEG / 2))
    intrinsics = np.array([[focal, 0, (w - 1) / 2], [0, focal, (h - 1) / 2], [0, 0, 1]])

    tilt = np.deg2rad(args.tilt)
    # 方位0は手前（画面の下）から奥を見る向き。奥の札ほど小さく写る
    tilt_x = np.array([[1, 0, 0], [0, np.cos(tilt), np.sin(tilt)], [0, -np.sin(tilt), np.cos(tilt)]])
    turn = np.eye(3)
    turn[:2, :2] = rotation(args.tilt_azimuth)
    roll = np.eye(3)
    roll[:2, :2] = rotation(args.roll)
    pose = turn @ tilt_x @ turn.T @ roll

    middle = (corners.min(axis=0) + corners.max(axis=0)) / 2
    limit = np.array([w, h]) * args.fill / 2

    def homography(distance: float, down: float = 0) -> np.ndarray:
        extrinsics = np.column_stack([pose[:, 0], pose[:, 1], [0, down, distance]])
        return intrinsics @ extrinsics @ translate(*-middle)

    near = float(np.abs(corners - middle).max()) * np.sqrt(2)  # これより近いと、札がカメラの後ろに回りうる
    far = near * 100
    for _ in range(60):
        distance = (near + far) / 2
        offset = np.abs(apply(homography(distance), corners) - intrinsics[:2, 2])
        near, far = (near, distance) if (offset <= limit).all() else (distance, far)
    matrix = homography(far)
    if top is not None:
        edge = pose[:, 1] * (top - middle[1])
        while True:
            down = -(h - 1) / 2 * (edge[2] + far) / focal - edge[1]
            matrix = homography(far, down)
            if apply(matrix, corners)[:, 1].max() < h - 1:
                break
            far *= 1.02  # 手前の札が画像の下にはみ出すので、離れて撮る
    return matrix / matrix[2, 2]


def render_floor(placements: list[Placement], images: list[np.ndarray], to_image: np.ndarray, args, rng_for):
    """真上から見た床と札の絵、札のある場所のマスク、床面の座標からこの絵への変換を返す"""
    w, h = args.width, args.height
    view = apply(np.linalg.inv(to_image), undistort([[-1, -1], [w, -1], [w, h], [-1, h]], args))
    low = view.min(axis=0) - 0.2
    size = view.max(axis=0) + 0.2 - low

    centers = np.array([p.center for p in placements])
    step = np.array([0.01, 0])
    image_scale = np.linalg.norm(apply(to_image, centers + step) - apply(to_image, centers), axis=1).max() / 0.01
    ppu = min(image_scale * 1.3, MAX_CANVAS / size.max())  # 札の幅あたりの画素数
    to_canvas = np.diag([ppu, ppu, 1.0]) @ translate(*-low)
    shape = tuple(int(np.ceil(s * ppu)) for s in size[::-1])

    own = [p for p in placements if not p.opponent]
    canvas = render_background(shape, ppu, low, own, args, rng_for)
    # 触れた札や重なった札では、上の札の影が下の札にも落ちるので、1枚ずつ影と札を描く
    one_by_one = args.touch > 0
    if args.card_shadow > 0 and not one_by_one:
        draw_card_shadows(canvas, placements, to_canvas, ppu, args.card_shadow, rng_for("card-shadow"))

    mask = np.zeros(shape, np.uint8)
    card_w = max(1, round(ppu))
    card_h = max(1, round(ppu * CARD_ASPECT))
    interpolation = cv2.INTER_AREA if card_w < CARD_W else cv2.INTER_LINEAR
    for p, image in zip(placements, images):
        if args.card_shadow > 0 and one_by_one:
            draw_card_shadows(canvas, [p], to_canvas, ppu, args.card_shadow, rng_for("card-shadow"))
        small = cv2.resize(image, (card_w, card_h), interpolation=interpolation)
        if p.flipped:
            small = small[::-1, ::-1]
        # 縁をなめらかにするため、同じ色で1画素広げ、透明度だけ札の形にする
        color = cv2.copyMakeBorder(small, 1, 1, 1, 1, cv2.BORDER_REPLICATE)
        alpha = cv2.copyMakeBorder(np.full((card_h, card_w), 255, np.uint8), 1, 1, 1, 1, cv2.BORDER_CONSTANT)
        pose = np.eye(3)
        pose[:2, :2] = rotation(p.angle_deg)
        pose[:2, 2] = p.center
        local = np.diag([1 / card_w, CARD_ASPECT / card_h, 1]) @ translate(-0.5 - card_w / 2, -0.5 - card_h / 2)
        matrix = to_canvas @ pose @ local

        corners = apply(to_canvas, p.corners())
        x0, y0 = np.maximum(np.floor(corners.min(axis=0)).astype(int) - 2, 0)
        x1, y1 = np.ceil(corners.max(axis=0)).astype(int) + 3
        if x1 <= x0 or y1 <= y0 or x0 >= shape[1] or y0 >= shape[0]:
            continue  # 写る範囲の外にある相手の札
        roi = canvas[y0:y1, x0:x1]
        matrix = translate(-x0, -y0) @ matrix
        dsize = (roi.shape[1], roi.shape[0])
        warped = cv2.warpPerspective(color, matrix, dsize, flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
        a = cv2.warpPerspective(alpha, matrix, dsize, flags=cv2.INTER_LINEAR)
        blend = a[..., None].astype(np.float32) / 255
        roi[:] = np.rint(roi * (1 - blend) + warped * blend).astype(np.uint8)
        mask[y0:y1, x0:x1] = np.maximum(mask[y0:y1, x0:x1], a)
    return canvas, mask, to_canvas


def render_background(shape, ppu, low, placements, args, rng_for) -> np.ndarray:
    h, w = shape
    base = np.array(BACKGROUNDS[args.background], np.float32) + rng_for("background").uniform(-6, 6, 3)
    x = low[0] + np.arange(w, dtype=np.float32) / ppu
    y = low[1] + np.arange(h, dtype=np.float32) / ppu
    tone = np.ones((h, w), np.float32)
    border = None

    if "weave" in args.pattern:  # 畳の目。細いい草の筋と、一定の間隔のへこみ
        rng = rng_for("weave")
        strands = rng.normal(0, 1, (int(h / ppu / 0.04) + 1, int(w / ppu / 0.19) + 1)).astype(np.float32)
        tone += 0.05 * cv2.resize(strands, (w, h), interpolation=cv2.INTER_LINEAR)
        tone -= 0.13 * (0.5 + 0.5 * np.cos(2 * np.pi * x / 0.19)) ** 8
    if "grain" in args.pattern:  # 木目。横長の筋と、板の継ぎ目
        rng = rng_for("grain")
        for thickness, amount in ((0.03, 0.035), (0.15, 0.05)):
            streaks = rng.normal(0, 1, (int(h / ppu / thickness) + 1, int(w / ppu / 4) + 2)).astype(np.float32)
            tone += amount * cv2.resize(streaks, (w, h), interpolation=cv2.INTER_CUBIC)
        board = 1.3
        index = np.floor((y - rng.uniform(0, board)) / board).astype(int)
        shades = rng.normal(0, 0.05, index.max() - index.min() + 1)
        tone += shades[index - index.min()][:, None].astype(np.float32)
        seam = np.concatenate([[False], np.diff(index) != 0])
        seam = np.convolve(seam, np.ones(max(1, round(0.02 * ppu))), "same") > 0
        tone[seam] *= 0.55
    if "border" in args.pattern:  # 畳のへり。並びのすぐ上か下に、横向きに通す
        rng = rng_for("border")
        corners = np.concatenate([p.corners() for p in placements])
        distance = rng.uniform(0.15, 0.6)
        width = 0.45
        top = corners[:, 1].min() - distance - width if rng.random() < 0.5 else corners[:, 1].max() + distance
        border = (y >= top) & (y < top + width)

    canvas = tone[..., None] * base
    if border is not None:
        canvas[border] = np.array([52, 74, 58], np.float32) * (0.9 + 0.1 * tone[border][..., None])
    return np.clip(canvas, 0, 255).astype(np.uint8)


def draw_card_shadows(canvas, placements, to_canvas, ppu, strength, rng) -> None:
    """札の厚みによる細い影。光の向きと反対側に少しだけはみ出す"""
    direction = rng.uniform(0, 2 * np.pi)
    offset = 0.025 * np.array([np.cos(direction), np.sin(direction)])
    shadow = np.zeros(canvas.shape[:2], np.uint8)
    for p in placements:
        points = apply(to_canvas, p.corners() + offset)
        cv2.fillConvexPoly(shadow, np.rint(points * 16).astype(np.int32), 255, cv2.LINE_AA, shift=4)
    shadow = cv2.GaussianBlur(shadow, (0, 0), max(0.5, 0.008 * ppu))
    canvas[:] = (canvas * (1 - strength * shadow[..., None].astype(np.float32) / 255)).astype(np.uint8)
