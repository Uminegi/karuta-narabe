"""札の画像を用意する。手元の札の画像か、著作権のないダミー札を使う。"""

from pathlib import Path

import cv2
import numpy as np
from PIL import Image

CARD_W, CARD_H = 500, 700  # 札の画像（スキャン）と同じ大きさ。縦横比1.4
CARD_COUNT = 46
# 白い縁の幅（上・右・下・左）。実写2枚から見積もった、札の幅の 0.057・0.051・0.040・0.045
BORDER = (28, 26, 20, 22)


def load_real_cards(folder: Path) -> list[tuple[str, np.ndarray]]:
    cards = []
    for path in sorted(folder.glob("*.jpg")):
        image = Image.open(path).convert("RGB").resize((CARD_W, CARD_H), Image.Resampling.LANCZOS)
        cards.append((path.name, np.asarray(image)))
    return cards


def make_dummy_cards(seed: int, white_rate: float) -> list[tuple[str, np.ndarray]]:
    """ランダムな色と模様の絵に、白い縁を付けた札。white_rate の割合は絵の背景を白っぽくする"""
    rng = np.random.default_rng(seed)
    whitish = np.arange(CARD_COUNT) < round(CARD_COUNT * white_rate)
    rng.shuffle(whitish)
    return [
        (f"dummy-{i:02d}{'-white' if white else ''}", _dummy_card(rng, bool(white)))
        for i, white in enumerate(whitish)
    ]


def _dummy_card(rng: np.random.Generator, whitish: bool) -> np.ndarray:
    top, right, bottom, left = BORDER
    w, h = CARD_W - left - right, CARD_H - top - bottom

    def color(low=20, high=236):
        return tuple(int(c) for c in rng.integers(low, high, 3))

    art = np.full((h, w, 3), color(238, 253) if whitish else color(), np.uint8)
    for _ in range(int(rng.integers(4, 9) if whitish else rng.integers(12, 25))):
        x, y = int(rng.integers(0, w)), int(rng.integers(0, h))
        size = int(rng.integers(25, 150))
        kind = rng.integers(3)
        if kind == 0:
            axes = (size, int(size * rng.uniform(0.3, 1)))
            cv2.ellipse(art, (x, y), axes, float(rng.uniform(0, 180)), 0, 360, color(), -1, cv2.LINE_AA)
        elif kind == 1:
            points = (x, y) + rng.integers(-size, size + 1, (int(rng.integers(3, 7)), 2))
            cv2.fillPoly(art, [points.astype(np.int32)], color(), cv2.LINE_AA)
        else:
            points = (x, y) + np.cumsum(rng.integers(-size, size + 1, (4, 2)), axis=0)
            cv2.polylines(art, [points.astype(np.int32)], False, color(), int(rng.integers(3, 16)), cv2.LINE_AA)

    # 文字の丸。右上か左上に、青かピンクで置く。中の文字は線で代用する
    center = np.array([w - 78 if rng.random() < 0.5 else 78, 90])
    cv2.circle(art, center.tolist(), 47, (0, 147, 221) if rng.random() < 0.5 else (236, 84, 148), -1, cv2.LINE_AA)
    for _ in range(3):
        stroke = center + rng.integers(-26, 27, (3, 2))
        cv2.polylines(art, [stroke.astype(np.int32)], False, (255, 255, 255), 5, cv2.LINE_AA)

    # 絵の具のような細かいムラ
    grain = art + rng.normal(0, 4, (h, w, 1))
    card = np.full((CARD_H, CARD_W, 3), 252, np.uint8)
    card[top:-bottom, left:-right] = np.clip(grain, 0, 255).astype(np.uint8)
    return card
