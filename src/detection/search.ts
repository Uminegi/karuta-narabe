import type { DetectionSettings } from '../config/settings'
import { cornersFromLines, findEdges, type ColorImage, type Edges } from './edges'
import { overlapArea, rectCorners, rectFromCorners, type Corners, type Line, type Rect } from './geometry'

export interface Size {
  w: number
  h: number
}

/** 1つの辺だけが目立っても高い点にならないようにする、辺ごとの上限 */
const CONTRAST_CAP = 20
/** 粗い探索から、細かく調べる場所の数 */
const MAX_STARTS = 40

/** 写真の中で、すでに見つけた札から分かったこと */
export interface CardLook {
  size: Size
  /** 白い縁の幅。絵の枠が見つからなければ null */
  border: Size | null
  /** 外側の縁の、ふつうのはっきりさ */
  contrast: number
}

/** すでに見つけた札 */
export interface Known {
  corners: Corners
  inferredSides: number
}

export interface Found {
  corners: Corners
  /** 外側の縁が見えず、絵の枠や向かい合う辺から決めた辺の数 */
  inferredSides: number
  /** 縁のはっきりさの合計 */
  score: number
}

const shrink = (rect: Rect, border: Size): Rect => ({ ...rect, w: rect.w - 2 * border.w, h: rect.h - 2 * border.h })

/**
 * 外側の縁が見えない辺を、絵の枠から縁の幅だけ外か、向かい合う辺から札の大きさだけ離れた所に置く。
 * どちらもなければ、写真から位置が決まらないので null
 */
function completeLines(outer: Edges, frame: Edges | null, { size, border }: CardLook): [Line, Line, Line, Line] | null {
  const lines = outer.map((edge, i) => {
    if (edge) return edge.line
    const inner = frame?.[i]?.line
    if (inner && border) return { ...inner, offset: inner.offset + (i % 2 ? border.w : border.h) }
    const opposite = outer[(i + 2) % 4]?.line
    if (!opposite) return null
    return { nx: -opposite.nx, ny: -opposite.ny, offset: (i % 2 ? size.w : size.h) - opposite.offset }
  })
  return lines.every((line) => line !== null) ? (lines as [Line, Line, Line, Line]) : null
}

/**
 * around の近くで、4辺がはっきりした縁に重なる、札と同じ大きさの長方形を探す。
 * around は探す範囲を決めるだけで、そこに近いかどうかは結果の良し悪しに使わない。
 */
export function searchCard(
  image: ColorImage,
  around: { x: number; y: number; angle: number },
  look: CardLook,
  others: Known[],
  settings: DetectionSettings,
): Found | null {
  // 4辺とも見えている札の上に、別の札は載っていない。その内側の線（隣の札の絵の枠など）は手がかりにしない
  const whole = others.filter((other) => other.inferredSides === 0)
  const covered = (x: number, y: number) => whole.some((other) => isInside(x, y, other.corners, 1.5))
  const visible = (edges: Edges, corners: Corners) =>
    edges.map((edge, i) => {
      if (!edge) return null
      const from = corners[i]!
      const to = corners[(i + 1) % 4]!
      const hidden = [0.1, 0.3, 0.5, 0.7, 0.9].filter((k) => {
        const x = from.x + (to.x - from.x) * k
        const y = from.y + (to.y - from.y) * k
        const off = edge.line.offset - (edge.line.nx * x + edge.line.ny * y)
        return covered(x + edge.line.nx * off, y + edge.line.ny * off)
      })
      return hidden.length > 2 ? null : edge
    }) as Edges

  const { size, border } = look
  const { w, h } = size
  const reach = settings.searchReach * w
  const gradient = gradientAround(image, around, Math.hypot(w, h) / 2 + reach * Math.SQRT2 + 4, w * 0.01, covered)

  // 粗く調べて、4辺の明暗の差の合計が大きい場所を選ぶ
  const step = Math.max(1, w * 0.02)
  const steps = Math.ceil(reach / step)
  const angleStep = (2 * Math.PI) / 180
  const angles = Math.round((settings.searchAngleDeg * Math.PI) / 180 / angleStep)
  const side = 2 * steps + 1
  const scores = new Float32Array((2 * angles + 1) * side * side)
  let highest = 0
  for (let a = 0, at = 0; a <= 2 * angles; a++) {
    const rect = { x: 0, y: 0, w, h, angle: around.angle + (a - angles) * angleStep }
    const outer = gradient.sides(rect, 1)
    const inner = border && gradient.sides(shrink(rect, border), -1)
    for (let i = -steps; i <= steps; i++) {
      for (let j = -steps; j <= steps; j++, at++) {
        const x = around.x + j * step
        const y = around.y + i * step
        const score = outer(x, y) + (inner ? inner(x, y) : 0)
        scores[at] = score
        if (score > highest) highest = score
      }
    }
  }
  const coarse: (Rect & { score: number })[] = []
  scores.forEach((score, at) => {
    if (score < 0.6 * highest) return
    const j = at % side
    const i = Math.floor(at / side) % side
    const a = Math.floor(at / (side * side))
    coarse.push({
      x: around.x + (j - steps) * step,
      y: around.y + (i - steps) * step,
      w,
      h,
      angle: around.angle + (a - angles) * angleStep,
      score,
    })
  })
  coarse.sort((p, q) => q.score - p.score)
  const starts: Rect[] = []
  for (const rect of coarse) {
    if (starts.length === MAX_STARTS) break
    const near = (other: Rect) =>
      Math.hypot(other.x - rect.x, other.y - rect.y) < 0.07 * w && Math.abs(other.angle - rect.angle) < 2.5 * angleStep
    if (!starts.some(near)) starts.push(rect)
  }

  const minContrast = Math.max(settings.minContrastRetry, settings.searchContrastRatio * look.contrast)
  let best: Found | null = null
  for (const start of starts) {
    let corners = rectCorners(start)
    let outer: Edges = [null, null, null, null]
    let frame: Edges | null = null
    let settled = true
    for (const range of [0.035 * w, 0.02 * w]) {
      outer = visible(findEdges(image, corners, Math.max(range, 1.5), minContrast, 'insideBright'), corners)
      if (border) {
        const inside = rectCorners(shrink(rectFromCorners(corners), border))
        frame = visible(
          findEdges(image, inside, Math.max(range, 1.5), settings.minContrast, 'outsideBright'),
          inside,
        )
      }
      const lines = completeLines(outer, frame, look)
      if (!lines) {
        settled = false
        break
      }
      corners = cornersFromLines(lines)
    }
    const inferredSides = outer.filter((edge) => !edge).length
    if (!settled || inferredSides > settings.maxInferredSides) continue
    if (!sameSize(rectFromCorners(corners), size, settings.sizeTolerance) || !isRectangular(corners)) continue
    if (others.some((other) => overlapArea(corners, other.corners) > settings.maxOverlap * w * h)) continue
    // 縁が見えないのは、隣の札が触れているか、上に載っているときだけ。何もない所で縁が見えなければ、札ではない
    if (outer.some((edge, i) => !edge && !hiddenBy(others, corners, i, 0.03 * w))) continue
    // 絵の枠は、隣の札や絵柄と取り違えやすいので、補助の手がかりとして半分に数える
    const clarity = (edges: Edges) => edges.reduce((sum, edge) => sum + Math.min(edge?.contrast ?? 0, CONTRAST_CAP), 0)
    const score = clarity(outer) + (frame ? clarity(frame) / 2 : 0)
    if (!best || score > best.score) best = { corners, inferredSides, score }
  }
  return best
}

export const sameSize = (a: Size, b: Size, tolerance: number) =>
  Math.abs(a.w / b.w - 1) <= tolerance && Math.abs(a.h / b.h - 1) <= tolerance

/** 辺のすぐ外側に、別の札があるか */
function hiddenBy(others: Known[], corners: Corners, side: number, distance: number): boolean {
  const from = corners[side]!
  const to = corners[(side + 1) % 4]!
  const length = Math.hypot(to.x - from.x, to.y - from.y)
  const nx = ((to.y - from.y) / length) * distance
  const ny = (-(to.x - from.x) / length) * distance
  return [0.05, 0.2, 0.35, 0.5, 0.65, 0.8, 0.95].some((k) => {
    const x = from.x + (to.x - from.x) * k + nx
    const y = from.y + (to.y - from.y) * k + ny
    return others.some((other) => isInside(x, y, other.corners, 0))
  })
}

/** 四角形の、縁から margin 画素より内側にあるか */
function isInside(x: number, y: number, corners: Corners, margin: number): boolean {
  for (let i = 0; i < 4; i++) {
    const p = corners[i]!
    const q = corners[(i + 1) % 4]!
    const dx = q.x - p.x
    const dy = q.y - p.y
    if (dx * (y - p.y) - dy * (x - p.x) < margin * Math.hypot(dx, dy)) return false
  }
  return true
}

/** 4つの角がおおよそ直角か */
export function isRectangular(corners: Corners, toleranceDeg = 4): boolean {
  return corners.every((p, i) => {
    const before = corners[(i + 3) % 4]!
    const after = corners[(i + 1) % 4]!
    const ax = before.x - p.x
    const ay = before.y - p.y
    const bx = after.x - p.x
    const by = after.y - p.y
    const cos = (ax * bx + ay * by) / (Math.hypot(ax, ay) * Math.hypot(bx, by))
    return Math.abs(cos) < Math.sin((toleranceDeg * Math.PI) / 180)
  })
}

/** 探す範囲だけの、ぼかした明るさの傾き。粗く調べるときに少しずれていても拾えるようにする */
function gradientAround(
  image: ColorImage,
  center: { x: number; y: number },
  radius: number,
  blur: number,
  covered: (x: number, y: number) => boolean,
) {
  const x0 = Math.floor(center.x - radius)
  const y0 = Math.floor(center.y - radius)
  const n = Math.ceil(2 * radius) + 1
  let light = new Float32Array(n * n)
  for (let y = 0; y < n; y++) {
    const sy = Math.min(Math.max(y0 + y, 0), image.height - 1)
    for (let x = 0; x < n; x++) {
      const sx = Math.min(Math.max(x0 + x, 0), image.width - 1)
      const at = (sy * image.width + sx) * 3
      light[y * n + x] = 0.299 * image.data[at]! + 0.587 * image.data[at + 1]! + 0.114 * image.data[at + 2]!
    }
  }
  // 小さな平均を縦横に2回ずつかけて、ガウスぼかしの代わりにする
  const r = Math.max(1, Math.round(blur))
  for (const stride of [1, n, 1, n]) {
    const next = new Float32Array(n * n)
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const at = stride === 1 ? i * n + j : j * n + i
        let sum = 0
        for (let k = -r; k <= r; k++) sum += light[at + (Math.min(Math.max(j + k, 0), n - 1) - j) * stride]!
        next[at] = sum / (2 * r + 1)
      }
    }
    light = next
  }
  const gx = new Float32Array(n * n)
  const gy = new Float32Array(n * n)
  for (let y = 1; y < n - 1; y++) {
    for (let x = 1; x < n - 1; x++) {
      if (covered(x0 + x, y0 + y)) continue
      const at = y * n + x
      gx[at] = light[at + 1]! - light[at - 1]!
      gy[at] = light[at + n]! - light[at - n]!
    }
  }

  const SAMPLES = 14
  return {
    /** 大きさと向きを決めておき、中心を渡すと4辺の明暗の差の合計を返す。sign が1なら内側が明るい縁を数える */
    sides(rect: Rect, sign: 1 | -1) {
      const corners = rectCorners(rect)
      const offsets: number[] = []
      corners.forEach((from, i) => {
        const to = corners[(i + 1) % 4]!
        for (let s = 0; s < SAMPLES; s++) {
          const k = 0.06 + (0.88 * (s + 0.5)) / SAMPLES
          offsets.push(from.x + (to.x - from.x) * k - x0 + 0.5, from.y + (to.y - from.y) * k - y0 + 0.5)
        }
      })
      const cos = Math.cos(rect.angle)
      const sin = Math.sin(rect.angle)
      const normals = [
        [sin, -cos],
        [cos, sin],
        [-sin, cos],
        [-cos, -sin],
      ] as const
      return (cx: number, cy: number) => {
        let total = 0
        for (let side = 0; side < 4; side++) {
          const [nx, ny] = normals[side]!
          let sum = 0
          for (let s = 0; s < SAMPLES; s++) {
            const i = (side * SAMPLES + s) * 2
            const at = ((offsets[i + 1]! + cy) | 0) * n + ((offsets[i]! + cx) | 0)
            sum += gx[at]! * nx + gy[at]! * ny
          }
          total += Math.min(Math.max(-sign * sum, 0) / SAMPLES, CONTRAST_CAP / 2)
        }
        return total
      }
    },
  }
}
