import type { Point } from '../scoring/cards'
import { intersect, rectCorners, type Corners, type Line, type Rect } from './geometry'

/** 3色を並べた画像 */
export interface ColorImage {
  data: Uint8Array
  width: number
  height: number
}

export interface Edge {
  line: Line
  /** 辺をはさんだ明るさや色の差（0〜255）。辺の全長で平均するので、薄い縁でもノイズに埋もれにくい */
  contrast: number
}

/**
 * 縁の明暗の向き。札の外側の縁は、内側（白い縁）のほうが明るい。
 * 内側の絵の枠や、影と床の境目は、逆に外側のほうが明るい。
 */
export type Polarity = 'insideBright' | 'outsideBright'

/** 上・右・下・左の辺。はっきりした縁がなければ null */
export type Edges = [Edge | null, Edge | null, Edge | null, Edge | null]

const SEGMENTS = 8
const SAMPLES_PER_SEGMENT = 5
const STEP = 0.5
/** 差を取る2点の間隔の半分（画素）。STEP の整数倍 */
const HALF_SPAN = 1

/**
 * from から to への辺の近くで、一番はっきりした縁を探して直線を当てはめる。
 * 外向きは from→to の左手側（時計回りの四隅なら外側）。
 */
export function findEdge(
  image: ColorImage,
  from: Point,
  to: Point,
  range: number,
  minContrast: number,
  polarity: Polarity,
): Edge | null {
  const length = Math.hypot(to.x - from.x, to.y - from.y)
  const ux = (to.x - from.x) / length
  const uy = (to.y - from.y) / length
  const nx = uy
  const ny = -ux
  const { data, width, height } = image

  // 区間ごとに、辺と平行な線の上の平均の色を、線をずらしながら測る
  const margin = HALF_SPAN / STEP
  const steps = Math.round((2 * range) / STEP) + 1
  const columns = steps + 2 * margin
  const colors = new Float64Array(SEGMENTS * columns * 3)
  const samples = SEGMENTS * SAMPLES_PER_SEGMENT
  for (let i = 0; i < samples; i++) {
    // 角の近くは隣の辺の影響を受けるので避ける
    const along = length * (0.06 + (0.88 * (i + 0.5)) / samples)
    const segment = Math.floor(i / SAMPLES_PER_SEGMENT)
    for (let j = 0; j < columns; j++) {
      const t = (j - margin) * STEP - range
      const x = from.x + ux * along + nx * t
      const y = from.y + uy * along + ny * t
      const x0 = Math.min(Math.max(Math.floor(x), 0), width - 2)
      const y0 = Math.min(Math.max(Math.floor(y), 0), height - 2)
      const fx = Math.min(Math.max(x - x0, 0), 1)
      const fy = Math.min(Math.max(y - y0, 0), 1)
      const at = (y0 * width + x0) * 3
      const out = (segment * columns + j) * 3
      for (let c = 0; c < 3; c++) {
        const p = at + c
        const q = p + width * 3
        colors[out + c]! +=
          ((data[p]! * (1 - fx) + data[p + 3]! * fx) * (1 - fy) + (data[q]! * (1 - fx) + data[q + 3]! * fx) * fy) /
          SAMPLES_PER_SEGMENT
      }
    }
  }

  // 内側と外側の色の差。辺の全長で平均し、明暗の向きが合う中で一番大きいずらし量を選ぶ
  const difference = (segment: number, j: number, c: number) =>
    colors[(segment * columns + j) * 3 + c]! - colors[(segment * columns + j + 2 * margin) * 3 + c]!
  const sign = polarity === 'insideBright' ? 1 : -1
  let best = -1
  let bestSize = 0
  let bestMean = [0, 0, 0]
  for (let j = 0; j < steps; j++) {
    const total = [0, 0, 0]
    for (let s = 0; s < SEGMENTS; s++) for (let c = 0; c < 3; c++) total[c]! += difference(s, j, c) / SEGMENTS
    const size = Math.hypot(total[0]!, total[1]!, total[2]!)
    const brightness = (0.299 * total[0]! + 0.587 * total[1]! + 0.114 * total[2]!) * sign
    if (size > bestSize && brightness > 0.3 * (size / Math.sqrt(3))) {
      bestSize = size
      best = j
      bestMean = total
    }
  }
  const contrast = bestSize / Math.sqrt(3)
  if (contrast < minContrast) return null

  // 区間ごとに、同じ向きの色の差が一番大きい位置を1画素より細かく求める
  const reach = Math.round(1.5 / STEP)
  const points: { along: number; t: number; weight: number }[] = []
  for (let s = 0; s < SEGMENTS; s++) {
    const strength = (j: number) =>
      (difference(s, j, 0) * bestMean[0]! + difference(s, j, 1) * bestMean[1]! + difference(s, j, 2) * bestMean[2]!) /
      bestSize
    const low = Math.max(best - reach, 0)
    const high = Math.min(best + reach, steps - 1)
    let peak = low
    for (let j = low; j <= high; j++) if (strength(j) > strength(peak)) peak = j
    const value = strength(peak)
    if (value < bestSize * 0.3) continue
    let shift = 0
    if (peak > 0 && peak < steps - 1) {
      const before = strength(peak - 1)
      const after = strength(peak + 1)
      const bend = before - 2 * value + after
      if (bend < 0) shift = Math.max(-0.5, Math.min(0.5, (0.5 * (before - after)) / bend))
    }
    points.push({
      along: length * (0.06 + (0.88 * (s + 0.5)) / SEGMENTS - 0.5),
      t: (peak + shift) * STEP - range,
      weight: value,
    })
  }
  if (points.length < SEGMENTS / 2) return null

  let fit = fitLine(points)
  const kept = points.filter((p) => Math.abs(p.t - (fit.base + fit.slope * p.along)) < 0.7)
  if (kept.length >= SEGMENTS / 2) fit = fitLine(kept)

  // 辺の中央を base だけ外へ動かし、slope の分だけ回した直線
  const scale = Math.hypot(1, fit.slope)
  const mx = nx - ux * fit.slope
  const my = ny - uy * fit.slope
  const cx = (from.x + to.x) / 2 + nx * fit.base
  const cy = (from.y + to.y) / 2 + ny * fit.base
  return { line: { nx: mx / scale, ny: my / scale, offset: (mx * cx + my * cy) / scale }, contrast }
}

function fitLine(points: { along: number; t: number; weight: number }[]) {
  let sw = 0
  let sx = 0
  let sy = 0
  for (const { along, t, weight } of points) {
    sw += weight
    sx += weight * along
    sy += weight * t
  }
  const mx = sx / sw
  const my = sy / sw
  let sxx = 0
  let sxy = 0
  for (const { along, t, weight } of points) {
    sxx += weight * (along - mx) ** 2
    sxy += weight * (along - mx) * (t - my)
  }
  const slope = sxx > 0 ? sxy / sxx : 0
  return { slope, base: my - slope * mx }
}

export function findEdges(
  image: ColorImage,
  corners: Corners,
  range: number,
  minContrast: number,
  polarity: Polarity,
): Edges {
  return corners.map((from, i) => findEdge(image, from, corners[(i + 1) % 4]!, range, minContrast, polarity)) as Edges
}

export function cornersFromLines([top, right, bottom, left]: [Line, Line, Line, Line]): Corners {
  return [intersect(left, top), intersect(top, right), intersect(right, bottom), intersect(bottom, left)]
}

/** 長方形の4辺を、外側を向いた直線にする */
export function rectLines(rect: Rect): [Line, Line, Line, Line] {
  const corners = rectCorners(rect)
  return corners.map((from, i) => {
    const to = corners[(i + 1) % 4]!
    const length = Math.hypot(to.x - from.x, to.y - from.y)
    const nx = (to.y - from.y) / length
    const ny = -(to.x - from.x) / length
    return { nx, ny, offset: nx * from.x + ny * from.y }
  }) as [Line, Line, Line, Line]
}
