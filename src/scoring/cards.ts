export interface Point {
  x: number
  y: number
}

/**
 * 札1枚の入力。座標は、斜め補正を済ませた真上から見た平面のもの（x は右、y は下が正）。
 * 単位は問わない。四隅は縁に沿った順なら、どの角から始めてもよい。
 */
export type CardInput =
  | { corners: readonly [Point, Point, Point, Point] }
  | {
      center: Point
      /** 短辺 */
      width: number
      /** 長辺 */
      height: number
      /** 短辺の向き。x 軸から時計回りの度数 */
      angleDeg: number
    }

export interface Card {
  center: Point
  width: number
  height: number
  /** 短辺の向き（ラジアン）。長方形なので180度の違いに意味はない */
  angle: number
}

export function toCard(input: CardInput): Card {
  if (!('corners' in input)) {
    return {
      center: input.center,
      width: input.width,
      height: input.height,
      angle: (input.angleDeg * Math.PI) / 180,
    }
  }

  const [a, b, c, d] = input.corners
  const side = (p: Point, q: Point, r: Point, s: Point): Point => ({
    // 向かい合う2辺の平均
    x: (q.x - p.x + (r.x - s.x)) / 2,
    y: (q.y - p.y + (r.y - s.y)) / 2,
  })
  const sides = [side(a, b, c, d), side(b, c, d, a)]
  const [short, long] = sides.sort((p, q) => Math.hypot(p.x, p.y) - Math.hypot(q.x, q.y)) as [Point, Point]
  // 長辺を90度回して短辺と同じ側に向け、両方を使って向きを決める
  const sign = Math.sign(short.x * long.y - short.y * long.x) || 1
  return {
    center: { x: (a.x + b.x + c.x + d.x) / 4, y: (a.y + b.y + c.y + d.y) / 4 },
    width: Math.hypot(short.x, short.y),
    height: Math.hypot(long.x, long.y),
    angle: Math.atan2(short.y - sign * long.x, short.x + sign * long.y),
  }
}
