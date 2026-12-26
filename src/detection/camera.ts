import type { CorrectionSettings } from '../config/settings'
import type { Point } from '../scoring/cards'
import { median, rectFromCorners, type Corners } from './geometry'

/** 撮影の向きとレンズ。床面の座標は、札の幅 = 1、原点は画像の中心に写る点 */
export interface Camera {
  /** 画像の中心（画素）と、中心から角までの距離 */
  center: Point
  radius: number
  /** 床に対するカメラの傾き（ラジアン） */
  rx: number
  ry: number
  /** 床までの距離（札の幅 = 1） */
  distance: number
  /** 焦点距離。radius = 1 */
  focal: number
  /** レンズのゆがみ。画像の角が中心へ寄る割合で、負なら樽形 */
  distortion: number
  /** 札の高さ / 幅 */
  aspect: number
}

export interface CameraFit {
  camera: Camera
  /** 札ごとの、四隅のずれ（札の幅 = 1）。渡した順 */
  errors: number[]
  /** 縦横比が、許す範囲の端に張り付いた */
  aspectAtLimit: boolean
}

/** 対角線43.27mmのフィルムに換算した焦点距離を、中心から角までの距離 = 1 にする */
const FULL_FRAME_RADIUS = 43.27 / 2
export const focalLength35mm = (camera: Camera) => camera.focal * FULL_FRAME_RADIUS
/** 真上からの傾き（度） */
export const tiltDeg = (camera: Camera) => (Math.acos(Math.cos(camera.rx) * Math.cos(camera.ry)) * 180) / Math.PI

/** 床面の x 軸・y 軸の向き（カメラから見た座標） */
function axes({ rx, ry }: Camera) {
  const [a, b, c, d] = [Math.cos(rx), Math.sin(rx), Math.cos(ry), Math.sin(ry)]
  return { u: [c, b * d, -a * d], v: [0, a, b] } as const
}

/** 床面の点が写る画像上の位置 */
export function project(camera: Camera, point: Point): Point {
  return projector(camera)(point.x, point.y)
}

/** 同じカメラで多くの点を求めるときに使う */
export function projector(camera: Camera): (x: number, y: number) => Point {
  const { u, v } = axes(camera)
  const [u0, u1, u2] = u
  const [v0, v1, v2] = v
  const { distance, focal, radius, distortion } = camera
  const { x: cx, y: cy } = camera.center
  return (x, y) => {
    const depth = u2 * x + v2 * y + distance
    const px = (focal * (u0 * x + v0 * y)) / depth
    const py = (focal * (u1 * x + v1 * y)) / depth
    const scale = radius * (1 + distortion * (px * px + py * py))
    return { x: cx + px * scale, y: cy + py * scale }
  }
}

/** 画像上の点の、床面での位置 */
export function unproject(camera: Camera, { x, y }: Point): Point {
  const dx = (x - camera.center.x) / camera.radius
  const dy = (y - camera.center.y) / camera.radius
  let shrink = 1
  for (let i = 0; i < 12; i++) shrink = 1 + (camera.distortion * (dx * dx + dy * dy)) / (shrink * shrink)
  const px = dx / shrink / camera.focal
  const py = dy / shrink / camera.focal
  // (px, py, 1)・depth = u・X + v・Y + (0, 0, distance) を X, Y について解く
  const { u, v } = axes(camera)
  const a = u[0] - px * u[2]
  const b = v[0] - px * v[2]
  const c = u[1] - py * u[2]
  const d = v[1] - py * v[2]
  const det = a * d - b * c
  return {
    x: ((px * d - py * b) * camera.distance) / det,
    y: ((py * a - px * c) * camera.distance) / det,
  }
}

const SIDES = [
  [-0.5, -0.5],
  [0.5, -0.5],
  [0.5, 0.5],
  [-0.5, 0.5],
] as const

type Pose = [number, number, number]

/**
 * 札の四隅から、撮影の傾きとレンズを求める。
 * 使うのは「すべての札が同じ大きさの長方形」ということだけで、札ごとの位置と向きは自由にする。
 * 段がまっすぐか、間隔がそろっているかは見ない。見ると、並びの崩れまで直して点が甘くなる。
 */
export function fitCamera(
  cards: readonly Corners[],
  image: { width: number; height: number },
  settings: CorrectionSettings,
): CameraFit | null {
  if (cards.length < settings.minCards) return null
  const center = { x: (image.width - 1) / 2, y: (image.height - 1) / 2 }
  const radius = Math.hypot(image.width, image.height) / 2
  const cardWidth = median(cards.map((corners) => rectFromCorners(corners).w))
  const usual = Math.log(settings.focalLength35mm / FULL_FRAME_RADIUS)
  const sigma = settings.cornerError * cardWidth

  // 全体の値 g: rx, ry, log(距離), log(焦点距離), ゆがみ, 縦横比
  const toCamera = (g: readonly number[]): Camera => ({
    center,
    radius,
    rx: g[0]!,
    ry: g[1]!,
    distance: Math.exp(g[2]!),
    focal: Math.exp(g[3]!),
    distortion: g[4]!,
    aspect: g[5]!,
  })
  const residuals = (camera: Camera, [x, y, angle]: Pose, corners: Corners): number[] => {
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    return SIDES.flatMap(([a, b], i) => {
      const h = b * camera.aspect
      const p = project(camera, { x: x + a * cos - h * sin, y: y + a * sin + h * cos })
      return [(p.x - corners[i]!.x) / sigma, (p.y - corners[i]!.y) / sigma]
    })
  }
  const size = (r: readonly number[]) => Math.sqrt(r.reduce((sum, value) => sum + value * value, 0) / 4)

  // 目安からの外れ方。焦点距離とゆがみは、札の形から決まりにくいときだけ目安に寄る
  const priors = (g: readonly number[]) =>
    [
      [3, (g[3]! - usual) / settings.focalTolerance, 1 / settings.focalTolerance],
      [4, g[4]! / settings.distortionTolerance, 1 / settings.distortionTolerance],
    ] as const

  const solve = (start: readonly number[], fixedAspect: number | null) => {
    const free = [0, 1, 2, 3, ...(settings.lensDistortion ? [4] : []), ...(fixedAspect === null ? [5] : [])]
    let g = [...start]
    if (fixedAspect !== null) g[5] = fixedAspect
    const first = toCamera(g)
    let poses = cards.map((corners): Pose => {
      const { x, y, angle } = rectFromCorners(corners.map((p) => unproject(first, p)) as Corners)
      return [x, y, angle]
    })
    // 札ではない四角形や、縁を取り違えた札に引っ張られないよう、大きく外れた札の重みを下げる
    let limit = Number.POSITIVE_INFINITY
    const loss = (e: number) => limit * limit * Math.log1p((e * e) / (limit * limit))
    const cost = (all: readonly number[][], h: readonly number[]) =>
      all.reduce((sum, r) => sum + (Number.isFinite(limit) ? loss(size(r)) : size(r) ** 2) * 4, 0) +
      priors(h).reduce((sum, [, value]) => sum + value * value, 0)

    let damping = 1e-3
    for (let round = 0; round < 60; round++) {
      const camera = toCamera(g)
      const now = poses.map((pose, i) => residuals(camera, pose, cards[i]!))
      const errors = now.map(size)
      limit = Math.max(2, 2 * median(errors))
      const before = cost(now, g)

      // 札ごとの位置と向きを先に消してから、全体の値だけの連立方程式を解く
      const n = free.length
      const blocks = cards.map((corners, i) => {
        const weight = 1 / (1 + (errors[i]! / limit) ** 2)
        const base = now[i]!
        const slope = (r: number[], step: number) => r.map((value, k) => (value - base[k]!) / step)
        const jg = free.map((index) => {
          const moved = [...g]
          moved[index]! += 1e-6
          return slope(residuals(toCamera(moved), poses[i]!, corners), 1e-6)
        })
        const jp = [0, 1, 2].map((index) => {
          const moved = [...poses[i]!] as Pose
          moved[index]! += 1e-6
          return slope(residuals(camera, moved, corners), 1e-6)
        })
        const dot = (a: number[], b: number[]) => weight * a.reduce((sum, value, k) => sum + value * b[k]!, 0)
        return {
          gg: jg.map((a) => jg.map((b) => dot(a, b))),
          gp: jg.map((a) => jp.map((b) => dot(a, b))),
          pp: jp.map((a) => jp.map((b) => dot(a, b))),
          g: jg.map((a) => dot(a, base)),
          p: jp.map((a) => dot(a, base)),
        }
      })

      let improved = false
      let gain = 0
      while (damping < 1e9) {
        const matrix = Array.from({ length: n }, () => new Array<number>(n).fill(0))
        const right = new Array<number>(n).fill(0)
        for (const [index, value, slope] of priors(g)) {
          const at = free.indexOf(index)
          if (at < 0) continue
          matrix[at]![at]! += slope * slope
          right[at]! -= slope * value
        }
        const solved = blocks.map((block) => {
          const pp = block.pp.map((row, a) => row.map((value, b) => (a === b ? value * (1 + damping) + 1e-9 : value)))
          // pp の逆行列を、gp の転置と p にかける
          const columns = block.gp.map((row) => solveLinear(pp, row))
          const own = solveLinear(pp, block.p)
          for (let a = 0; a < n; a++) {
            right[a]! -= block.g[a]! - block.gp[a]!.reduce((sum, value, k) => sum + value * own[k]!, 0)
            for (let b = 0; b < n; b++) {
              matrix[a]![b]! += block.gg[a]![b]! - block.gp[a]!.reduce((sum, value, k) => sum + value * columns[b]![k]!, 0)
            }
          }
          return { columns, own }
        })
        for (let a = 0; a < n; a++) matrix[a]![a]! += damping * Math.abs(matrix[a]![a]!) + 1e-9
        const step = solveLinear(matrix, right)
        const next = [...g]
        free.forEach((index, a) => (next[index]! += step[a]!))
        const nextPoses = poses.map((pose, i) => {
          const { columns, own } = solved[i]!
          return pose.map(
            (value, k) => value - own[k]! - step.reduce((sum, s, a) => sum + s * columns[a]![k]!, 0),
          ) as Pose
        })
        const sane = Math.abs(next[0]!) < 1.2 && Math.abs(next[1]!) < 1.2 && Math.abs(next[4]!) < 0.3 && next[5]! > 0.5
        const nextCamera = toCamera(next)
        const after = sane
          ? cost(nextPoses.map((pose, i) => residuals(nextCamera, pose, cards[i]!)), next)
          : Number.POSITIVE_INFINITY
        if (after < before) {
          g = next
          poses = nextPoses
          damping = Math.max(damping / 10, 1e-9)
          improved = true
          gain = before - after
          break
        }
        damping *= 10
      }
      if (!improved || gain < 1e-6 * before) break
    }
    const camera = toCamera(g)
    const errors = poses.map((pose, i) => size(residuals(camera, pose, cards[i]!)))
    limit = 3
    return { g, camera, errors, cost: cost(poses.map((pose, i) => residuals(camera, pose, cards[i]!)), g) }
  }

  // 傾きの向きを取り違えたまま止まらないよう、いくつかの傾きから始めて一番よく合うものを選ぶ
  const [low, high] = settings.aspect
  const middle = (low + high) / 2
  const from = (rx: number, ry: number) => {
    const focal = Math.exp(usual)
    return [rx, ry, Math.log((focal * radius) / cardWidth), usual, 0, middle]
  }
  const best = (fixed: number | null) =>
    [from(0, 0), from(-0.3, 0), from(0.3, 0), from(0, -0.3), from(0, 0.3)]
      .map((start) => solve(start, fixed))
      .reduce((a, b) => (b.cost < a.cost ? b : a))
  let result = best(null)
  const { aspect } = result.camera
  const aspectAtLimit = aspect < low || aspect > high
  if (aspectAtLimit) result = best(aspect < low ? low : high)
  if (!result.errors.every(Number.isFinite)) return null
  return { camera: result.camera, errors: result.errors.map((e) => e * settings.cornerError), aspectAtLimit }
}

/** 連立方程式を、行を入れ替えながら掃き出して解く */
function solveLinear(matrix: readonly (readonly number[])[], right: readonly number[]): number[] {
  const n = right.length
  const rows = matrix.map((row, i) => [...row, right[i]!])
  for (let i = 0; i < n; i++) {
    let pivot = i
    for (let j = i + 1; j < n; j++) if (Math.abs(rows[j]![i]!) > Math.abs(rows[pivot]![i]!)) pivot = j
    ;[rows[i], rows[pivot]] = [rows[pivot]!, rows[i]!]
    for (let j = i + 1; j < n; j++) {
      const factor = rows[j]![i]! / rows[i]![i]!
      for (let k = i; k <= n; k++) rows[j]![k]! -= factor * rows[i]![k]!
    }
  }
  const x = new Array<number>(n).fill(0)
  for (let i = n - 1; i >= 0; i--) {
    let value = rows[i]![n]!
    for (let k = i + 1; k < n; k++) value -= rows[i]![k]! * x[k]!
    x[i] = value / rows[i]![i]!
  }
  return x
}
