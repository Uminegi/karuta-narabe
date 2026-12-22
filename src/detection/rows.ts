import { median, type Rect } from './geometry'

export interface Row<T extends Rect> {
  /** 左から順 */
  cards: T[]
}

export interface Rows<T extends Rect> {
  /** 段の向き（ラジアン） */
  angle: number
  /** 上の段から順 */
  rows: Row<T>[]
}

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length

/** 隣り合う札をつないで段の向きを求め、見つけた札をすべて段にまとめる */
export function groupIntoRows<T extends Rect>(cards: T[], w: number, h: number): Rows<T> {
  const tilt = median(cards.map((card) => card.angle))
  // 右隣の札への向き。札が抜けた所や段の端は、つながらないので使わない
  const steps = cards.flatMap((card) => {
    let nearest: { u: number; angle: number } | undefined
    for (const other of cards) {
      const dx = other.x - card.x
      const dy = other.y - card.y
      const u = dx * Math.cos(tilt) + dy * Math.sin(tilt)
      const v = dy * Math.cos(tilt) - dx * Math.sin(tilt)
      if (u < 0.7 * w || u > 1.8 * w || Math.abs(v) > 0.45 * h) continue
      if (!nearest || u < nearest.u) nearest = { u, angle: Math.atan2(dy, dx) }
    }
    return nearest ? [nearest.angle] : []
  })
  let angle = steps.length > 0 ? median(steps) : tilt

  let rows: T[][] = []
  for (let i = 0; i < 3; i++) {
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    const along = (card: Rect) => card.x * cos + card.y * sin
    const across = (card: Rect) => card.y * cos - card.x * sin
    const sorted = [...cards].sort((a, b) => across(a) - across(b))
    rows = []
    let previous = -Infinity
    for (const card of sorted) {
      const v = across(card)
      if (v - previous > 0.5 * h) rows.push([])
      rows.at(-1)!.push(card)
      previous = v
    }
    for (const row of rows) row.sort((a, b) => along(a) - along(b))

    // 段ごとの傾きを合わせて、段の向きを直す
    let suu = 0
    let suv = 0
    for (const row of rows) {
      const u0 = mean(row.map(along))
      const v0 = mean(row.map(across))
      for (const card of row) {
        suu += (along(card) - u0) ** 2
        suv += (along(card) - u0) * (across(card) - v0)
      }
    }
    if (suu > 0) angle += Math.atan(suv / suu)
  }
  return { angle, rows: rows.map((row) => ({ cards: row })) }
}

/**
 * 画像の下側から、自陣の段を取り出す。それより上の段は相手の札とみなして除く。
 * 段の途中の札だけを除くことはしない（型紙に近い札だけが残り、点が甘くなるため）。
 */
export function takeOwnRows<T extends Rect>(
  { angle, rows }: Rows<T>,
  layout: readonly number[],
  h: number,
  minFraction: number,
): Row<T>[] | null {
  const across = (row: Row<T>) =>
    mean(row.cards.map((card) => card.y * Math.cos(angle) - card.x * Math.sin(angle)))
  const own: Row<T>[] = []
  for (const row of [...rows].reverse()) {
    if (own.length === layout.length) break
    const expected = layout[layout.length - 1 - own.length]!
    // 札の数が少なすぎる段は、床の模様などを拾ったもの
    if (row.cards.length < expected * minFraction) continue
    const below = own[0]
    // 段が1つ丸ごと見つかっていない
    if (below && across(below) - across(row) > 1.7 * h) return null
    own.unshift(row)
  }
  return own.length === layout.length ? own : null
}
