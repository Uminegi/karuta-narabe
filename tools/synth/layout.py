"""札の配置を決める。床面の座標で、札の幅を1とする（x は右、y は下が正）。"""

from dataclasses import dataclass, replace

import cv2
import numpy as np

CARD_ASPECT = 1.4  # 高さ / 幅。実物は未計測なので、スキャン画像の比を使う
ROWS = {"team": [12, 11], "individual": [8, 8, 7]}


@dataclass
class Placement:
    row: int
    col: int  # 格子の列。空きが左なら、最下段は1から始まる
    center: np.ndarray
    offset: np.ndarray  # きれいな格子の点からのずれ
    angle_deg: float  # 段に対する傾き。時計回りが正
    flipped: bool  # 180度回して置いたか（位置と傾きの正解には影響しない）
    opponent: bool = False  # 相手の陣の札か

    def corners(self) -> np.ndarray:
        """左上・右上・右下・左下（傾ける前の位置で数える）"""
        half = np.array([0.5, CARD_ASPECT / 2])
        local = np.array([[-1, -1], [1, -1], [1, 1], [-1, 1]]) * half
        return local @ rotation(self.angle_deg).T + self.center


def rotation(angle_deg: float) -> np.ndarray:
    a = np.deg2rad(angle_deg)
    return np.array([[np.cos(a), -np.sin(a)], [np.sin(a), np.cos(a)]])


def _normal(rng: np.random.Generator, sigma: float, size=None) -> np.ndarray:
    """極端な外れ値で札が重ならないよう、2.5σで止めた正規分布"""
    return np.clip(rng.normal(0, 1, size), -2.5, 2.5) * sigma


def place_cards(args, rng: np.random.Generator) -> list[Placement]:
    rows = ROWS[args.mode]
    columns = max(rows)
    row_gaps = args.gap + _normal(rng, args.gap_jitter, len(rows))
    placements = []
    y = 0.0
    for row, count in enumerate(rows):
        if row > 0:
            y += CARD_ASPECT + row_gaps[row]
        # 列は隙間のばらつきが横へ積み重なる。空きのマスも1枚分として数える
        gaps = args.gap + _normal(rng, args.gap_jitter, columns)
        xs = np.concatenate([[0], np.cumsum(1 + gaps[1:])])
        jitter = _normal(rng, args.pos_jitter, (columns, 2))
        angles = args.common_tilt + _normal(rng, args.angle_jitter, columns)
        flips = rng.random(columns) < args.flip_rate
        first = columns - count if args.empty_side == "left" else 0
        for col in range(first, first + count):
            ideal = np.array([col * (1 + args.gap), row * (CARD_ASPECT + args.gap)])
            center = np.array([xs[col], y]) + jitter[col]
            placements.append(Placement(row, col, center, center - ideal, float(angles[col]), bool(flips[col])))
    return placements


def bend_rows(placements: list[Placement], args) -> None:
    """段を弓なりに曲げる。並びの中央はそのままで、両端が bow だけ手前（負なら奥）にずれる"""
    xs = np.array([p.center[0] for p in placements])
    middle, half = (xs.min() + xs.max()) / 2, (xs.max() - xs.min()) / 2
    for p, x in zip(placements, xs):
        t = (x - middle) / half
        shift = np.array([0, args.bow * t**2])
        p.center = p.center + shift
        p.offset = p.offset + shift
        if args.bow_follow:
            p.angle_deg += float(np.rad2deg(np.arctan(2 * args.bow * t / half)))


def scatter_outliers(placements: list[Placement], args, rng: np.random.Generator) -> None:
    """選んだ札だけを、決まった量だけ大きくずらして傾ける。方向は札ごとに変える"""
    for i in rng.choice(len(placements), args.outliers, replace=False):
        p = placements[i]
        direction = rng.uniform(0, 2 * np.pi)
        shift = args.outlier_shift * np.array([np.cos(direction), np.sin(direction)])
        p.center = p.center + shift
        p.offset = p.offset + shift
        p.angle_deg += args.outlier_angle * (1 if rng.random() < 0.5 else -1)


def overlap_area(a: Placement, b: Placement) -> float:
    return cv2.intersectConvexConvex(a.corners().astype(np.float32), b.corners().astype(np.float32))[0]


def push_together(placements: list[Placement], args, rng: np.random.Generator) -> list[dict]:
    """隣り合う札の組を選び、片方を相手に向けて動かして、触れるか overlap の深さだけ重なるようにする"""
    at = {(p.row, p.col): p for p in placements}
    pairs = [(p, at[key]) for (r, c), p in at.items() for key in ((r, c + 1), (r + 1, c)) if key in at]
    used, contacts = set(), []
    for i in rng.permutation(len(pairs)):
        if len(contacts) == args.touch:
            break
        fixed, moved = pairs[i]
        if {id(fixed), id(moved)} & used:
            continue
        # 段の中なら横、上下の段なら縦に動かす
        toward = np.array([-1.0, 0]) if fixed.row == moved.row else np.array([0, -1.0])
        start = moved.center
        near, far = -1.0, 1.0  # 札の幅1つ分の範囲で、ちょうど触れる距離を探す
        for _ in range(40):
            middle = (near + far) / 2
            moved.center = start + toward * middle
            near, far = (near, middle) if overlap_area(fixed, moved) > 1e-6 else (middle, far)
        shift = toward * (near + args.overlap)
        moved.center = start + shift
        moved.offset = moved.offset + shift
        used |= {id(fixed), id(moved)}
        contacts.append({"cards": [[fixed.row, fixed.col], [moved.row, moved.col]], "overlap": args.overlap})
    return contacts


def place_opponent(own: list[Placement], args, layout_rng, rng: np.random.Generator) -> list[Placement]:
    """相手の陣。自陣と同じ並びを180度回し、中央の隙間をあけて向こう側に置く"""
    placements = place_cards(args, layout_rng)
    if args.opponent == "one-row":
        placements = [p for p in placements if p.row == 0]
    turned = [
        replace(p, center=-p.center, offset=-p.offset, flipped=not p.flipped) for p in placements
    ]
    own_corners = np.concatenate([p.corners() for p in own])
    corners = np.concatenate([p.corners() for p in turned])
    middle = (own_corners.min(axis=0) + own_corners.max(axis=0)) / 2
    shift = np.array(
        [
            middle[0] - (corners[:, 0].min() + corners[:, 0].max()) / 2 + rng.uniform(-0.5, 0.5),
            own_corners[:, 1].min() - args.center_gap - corners[:, 1].max(),
        ]
    )
    return [replace(p, center=p.center + shift) for p in turned]


def measure_gaps(placements: list[Placement]) -> dict[str, list[dict]]:
    """隣り合う札の隙間。傾きの影響を受けないよう、中心どうしの距離から札の大きさを引く"""
    at = {(p.row, p.col): p for p in placements}
    gaps = {"horizontal": [], "vertical": []}
    for (row, col), p in at.items():
        if right := at.get((row, col + 1)):
            gaps["horizontal"].append({"row": row, "col": col, "gap": float(right.center[0] - p.center[0] - 1)})
        if below := at.get((row + 1, col)):
            gaps["vertical"].append(
                {"row": row, "col": col, "gap": float(below.center[1] - p.center[1] - CARD_ASPECT)}
            )
    return gaps
