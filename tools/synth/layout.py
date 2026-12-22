"""札の配置を決める。床面の座標で、札の幅を1とする（x は右、y は下が正）。"""

from dataclasses import dataclass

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


def scatter_outliers(placements: list[Placement], args, rng: np.random.Generator) -> None:
    """選んだ札だけを、決まった量だけ大きくずらして傾ける。方向は札ごとに変える"""
    for i in rng.choice(len(placements), args.outliers, replace=False):
        p = placements[i]
        direction = rng.uniform(0, 2 * np.pi)
        shift = args.outlier_shift * np.array([np.cos(direction), np.sin(direction)])
        p.center = p.center + shift
        p.offset = p.offset + shift
        p.angle_deg += args.outlier_angle * (1 if rng.random() < 0.5 else -1)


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
