import type { Card, Point } from './cards'

export type EmptySide = 'left' | 'right'

export interface GridFit {
  /** 札と札の隙間。横と上下で共通 */
  gap: number
  /** 段の向き（ラジアン） */
  angle: number
  /** 短い段の、空いている側。すべての段が同じ枚数なら null */
  emptySide: EmptySide | null
  /** 各札の中心と、格子の点との距離 */
  distances: number[]
}

interface Slot {
  row: number
  col: number
}

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length

function centered(points: Point[]): Point[] {
  const x = mean(points.map((p) => p.x))
  const y = mean(points.map((p) => p.y))
  return points.map((p) => ({ x: p.x - x, y: p.y - y }))
}

function toSlots(rows: readonly number[], emptySide: EmptySide | null): Slot[] {
  const columns = Math.max(...rows)
  return rows.flatMap((count, row) =>
    Array.from({ length: count }, (_, i) => ({ row, col: emptySide === 'left' ? columns - count + i : i })),
  )
}

/** 段の向きが angle だと仮定して、札を上の段から、段の中は左から並べる */
function sortIntoRows(centers: Point[], rows: readonly number[], angle: number): Point[] {
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const turned = centers.map((p) => ({ p, u: p.x * cos + p.y * sin, v: p.y * cos - p.x * sin }))
  turned.sort((a, b) => a.v - b.v)
  let start = 0
  return rows.flatMap((count) => {
    const row = turned.slice(start, (start += count))
    return row.sort((a, b) => a.u - b.u).map(({ p }) => p)
  })
}

/**
 * 格子の点は R(angle)・((幅+隙間)×列, (高さ+隙間)×段) + 位置。
 * 距離の2乗和が最小になる angle・隙間・位置を求める。位置は重心を合わせれば決まり、
 * 残りは一方を止めればもう一方が式で解けるので、交互に解いて収束させる。
 */
function fitSlots(points: Point[], slots: Slot[], width: number, height: number) {
  const p = centered(points)
  const units = centered(slots.map(({ row, col }) => ({ x: col, y: row })))
  const unitsSquared = units.reduce((sum, b) => sum + b.x * b.x + b.y * b.y, 0)

  let gap = 0
  let angle = 0
  for (let i = 0; i < 100; i++) {
    let dot = 0
    let cross = 0
    units.forEach((b, j) => {
      const x = b.x * (width + gap)
      const y = b.y * (height + gap)
      dot += x * p[j]!.x + y * p[j]!.y
      cross += x * p[j]!.y - y * p[j]!.x
    })
    angle = Math.atan2(cross, dot)

    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    let sum = 0
    units.forEach((b, j) => {
      const u = p[j]!.x * cos + p[j]!.y * sin
      const v = p[j]!.y * cos - p[j]!.x * sin
      sum += (u - b.x * width) * b.x + (v - b.y * height) * b.y
    })
    const next = sum / unitsSquared
    const converged = Math.abs(next - gap) < width * 1e-10
    gap = next
    if (converged) break
  }

  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const distances = units.map((b, j) => {
    const x = b.x * (width + gap)
    const y = b.y * (height + gap)
    return Math.hypot(p[j]!.x - (x * cos - y * sin), p[j]!.y - (x * sin + y * cos))
  })
  return { gap, angle, distances }
}

/** 札が段に対して傾いていても並び順を正しく取れるよう、札の向きの前後で試す範囲 */
const SEARCH_RANGE_DEG = 45

/**
 * 段の構成に合う格子を札に当てはめる。どの札がどの位置か、どちらが空いているか、
 * 写真が上下逆かは分からないので、候補をすべて試して一番よく合うものを選ぶ。
 */
export function fitGrid(cards: Card[], rows: readonly number[], width: number, height: number): GridFit {
  const centers = cards.map((card) => card.center)
  // 180度違いを同じ向きとして平均するため、角度を2倍にして平均する
  const cardAngle =
    Math.atan2(
      mean(cards.map((card) => Math.sin(2 * card.angle))),
      mean(cards.map((card) => Math.cos(2 * card.angle))),
    ) / 2
  const sides: (EmptySide | null)[] = new Set(rows).size === 1 ? [null] : ['right', 'left']
  const layouts = sides.map((emptySide) => ({ emptySide, slots: toSlots(rows, emptySide) }))

  let best: GridFit | undefined
  let bestError = Infinity
  for (const half of [0, 180]) {
    for (let offset = -SEARCH_RANGE_DEG; offset <= SEARCH_RANGE_DEG; offset++) {
      const points = sortIntoRows(centers, rows, cardAngle + ((half + offset) * Math.PI) / 180)
      for (const { emptySide, slots } of layouts) {
        const fit = fitSlots(points, slots, width, height)
        const error = fit.distances.reduce((sum, d) => sum + d * d, 0)
        if (error < bestError) {
          bestError = error
          best = { ...fit, emptySide }
        }
      }
    }
  }
  return best!
}
