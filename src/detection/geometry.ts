import type { Point } from '../scoring/cards'

export type Corners = [Point, Point, Point, Point]

/** 札の候補。向きは短辺の向き（ラジアン）で、画像の右向きに近いほうにそろえる */
export interface Rect {
  x: number
  y: number
  /** 短辺 */
  w: number
  /** 長辺 */
  h: number
  angle: number
}

/** 直線。normal・p = offset で、normal は長さ1 */
export interface Line {
  nx: number
  ny: number
  offset: number
}

/** 左上・右上・右下・左下 */
export function rectCorners({ x, y, w, h, angle }: Rect): Corners {
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const corner = (u: number, v: number): Point => ({ x: x + u * cos - v * sin, y: y + u * sin + v * cos })
  return [corner(-w / 2, -h / 2), corner(w / 2, -h / 2), corner(w / 2, h / 2), corner(-w / 2, h / 2)]
}

/** 左上・右上・右下・左下の順の四隅から、同じ中心と向きの長方形を作る */
export function rectFromCorners([a, b, c, d]: Corners): Rect {
  const across = { x: (b.x - a.x + c.x - d.x) / 2, y: (b.y - a.y + c.y - d.y) / 2 }
  const down = { x: (d.x - a.x + c.x - b.x) / 2, y: (d.y - a.y + c.y - b.y) / 2 }
  return {
    x: (a.x + b.x + c.x + d.x) / 4,
    y: (a.y + b.y + c.y + d.y) / 4,
    w: Math.hypot(across.x, across.y),
    h: Math.hypot(down.x, down.y),
    // 長辺を90度戻して短辺と合わせ、両方で向きを決める
    angle: Math.atan2(across.y - down.x, across.x + down.y),
  }
}

export function intersect(a: Line, b: Line): Point {
  const det = a.nx * b.ny - a.ny * b.nx
  return { x: (a.offset * b.ny - a.ny * b.offset) / det, y: (a.nx * b.offset - a.offset * b.nx) / det }
}

export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = sorted.length >> 1
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2
}

/** 2つの凸な四角形が重なる面積 */
export function overlapArea(a: Corners, b: Corners): number {
  let polygon: Point[] = a
  for (let i = 0; i < 4 && polygon.length > 0; i++) {
    const p = b[i]!
    const q = b[(i + 1) % 4]!
    // 画像の座標は y が下向きなので、時計回りに並んだ四角形の内側で正になる
    const side = (r: Point) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)
    const clipped: Point[] = []
    polygon.forEach((current, j) => {
      const next = polygon[(j + 1) % polygon.length]!
      const s = side(current)
      const t = side(next)
      if (s >= 0) clipped.push(current)
      if (s >= 0 !== t >= 0) {
        const k = s / (s - t)
        clipped.push({ x: current.x + k * (next.x - current.x), y: current.y + k * (next.y - current.y) })
      }
    })
    polygon = clipped
  }
  const doubled = polygon.reduce((sum, p, i) => {
    const q = polygon[(i + 1) % polygon.length]!
    return sum + p.x * q.y - p.y * q.x
  }, 0)
  return Math.abs(doubled) / 2
}
