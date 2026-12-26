import type { Settings } from '../config/settings'
import type { Point } from '../scoring/cards'
import { findCandidates, flatten, shrinkPhoto, type Cv, type FlatView, type InputImage } from './candidates'
import { fitCamera, focalLength35mm, project, tiltDeg, unproject, type Camera, type CameraFit } from './camera'
import type { ColorImage } from './edges'
import { detectFlat, snapToEdges, type FlatCard, type FlatFailure, type FlatResult, type Quad } from './flat'
import { median, rectFromCorners, type Corners } from './geometry'

export interface DetectedCard extends FlatCard {
  /** 真上から見た床面の座標（札の幅がおよそ1）。採点にはこちらを渡す */
  floor: Corners
}

export type FailureReason =
  | FlatFailure
  /** 傾きすぎている */
  | 'tooTilted'
  /** 補正しても、札が同じ大きさの長方形にならない */
  | 'shapeMismatch'

/** 写真から求めた撮り方。確認用 */
export interface Correction {
  tiltDeg: number
  distortion: number
  focalLength35mm: number
  aspect: number
  aspectAtLimit: boolean
  /** 補正したあとの、札の形のずれの中央値（札の幅 = 1） */
  shapeError: number
}

export type DetectionResult = {
  /** 自陣から除いた札（相手の札など）。確認用 */
  others: Corners[]
  /** 斜め補正を切っているか、札が足りず傾きを求められなければ null */
  correction: Correction | null
} & (
  | { ok: true; cards: DetectedCard[] }
  /** 撮り直しを求める。cards は見つかった分だけ */
  | { ok: false; reason: FailureReason; cards: DetectedCard[]; rowCounts: number[] }
)

const MAX_ROUNDS = 4

/** 時間を測る段階。shrink: 写真を縮める / tilt: 斜めの札を拾って傾きを求める / detect: 真上から見た画像に直して札を探す */
export type DetectionStage = 'shrink' | 'tilt' | 'detect'

/** 写真から、自陣の札の四隅を求める。rows は段の構成（上の段からの枚数） */
export function detectCards(
  cv: Cv,
  input: InputImage,
  rows: readonly number[],
  { detection, correction }: Pick<Settings, 'detection' | 'correction'>,
  onTime: (stage: DetectionStage, milliseconds: number) => void = () => {},
): DetectionResult {
  const timed = <T>(stage: DetectionStage, run: () => T): T => {
    const started = performance.now()
    const result = run()
    onTime(stage, performance.now() - started)
    return result
  }
  const map = (corners: Corners, f: (p: Point) => Point) => corners.map(f) as Corners
  if (!correction.enabled) {
    const flat = timed('detect', () => detectFlat(cv, input, rows, detection))
    return { ...flat, cards: flat.cards.map((card) => ({ ...card, floor: card.corners })), correction: null }
  }

  const photo = timed('shrink', () => shrinkPhoto(cv, input, detection.longSide))
  const scale = photo.width / input.width
  const fit = (cards: Corners[]) => timed('tilt', () => fitCamera(cards, photo, correction))
  const slanted = timed('tilt', () => {
    const { color, candidates } = findCandidates(cv, input, detection, correction)
    return similarNeighbors(snapToEdges(color, candidates, 'insideBright', detection))
  })

  /** 傾きを仮定して真上から見た画像に直し、見つかった札で傾きを求め直すのを、変わらなくなるまで繰り返す */
  const refine = (start: { fit: CameraFit | null; cards: Corners[] }) => {
    let { fit: current, cards: known } = start
    for (let round = 1; ; round++) {
      const { result, toPhoto } = timed('detect', () =>
        current
          ? detectThrough(cv, photo, current.camera, known, rows, { detection })
          : { result: detectFlat(cv, asInput(photo), rows, detection), toPhoto: (p: Point) => p },
      )
      const seen: FlatResult = {
        ...result,
        cards: result.cards.map((card) => ({ ...card, corners: map(card.corners, toPhoto) })),
        others: result.others.map((corners) => map(corners, toPhoto)),
      }
      // 縁が見えた札だけで求め直す。形のそろわない札は、fitCamera が重みを下げる
      const measured = [...seen.cards.filter((card) => card.inferredSides === 0).map((card) => card.corners), ...seen.others]
      const next = fit(measured)
      const settled = !next || (current && movement(current.camera, next.camera, measured) < 0.01)
      if (settled || round === MAX_ROUNDS) return { seen, fit: next ?? current }
      current = next
      known = measured
    }
  }

  const first = fit(slanted)
  let best = refine({ fit: first, cards: slanted })
  // 斜めの札からうまく始められなかったときは、傾いていないものとして始めてみる
  if (!best.seen.ok && first) {
    const upright = refine({ fit: null, cards: [] })
    if (upright.seen.ok || upright.seen.cards.length > best.seen.cards.length) best = upright
  }

  const { seen } = best
  const camera = best.fit?.camera
  const toInput = (p: Point) => ({ x: (p.x + 0.5) / scale - 0.5, y: (p.y + 0.5) / scale - 0.5 })
  const cards = seen.cards.map((card) => ({
    ...card,
    corners: map(card.corners, toInput),
    floor: camera ? map(card.corners, (p) => unproject(camera, p)) : card.corners,
  }))
  const others = seen.others.map((corners) => map(corners, toInput))
  const found: Correction | null = best.fit && {
    tiltDeg: tiltDeg(best.fit.camera),
    distortion: best.fit.camera.distortion,
    focalLength35mm: focalLength35mm(best.fit.camera),
    aspect: best.fit.camera.aspect,
    aspectAtLimit: best.fit.aspectAtLimit,
    shapeError: median(best.fit.errors),
  }
  const fail = (reason: FailureReason, rowCounts: number[]): DetectionResult => ({
    ok: false,
    reason,
    cards,
    rowCounts,
    others,
    correction: found,
  })
  if (found && found.tiltDeg > correction.maxTiltDeg) return fail('tooTilted', seen.ok ? [...rows] : seen.rowCounts)
  if (!seen.ok) return fail(seen.reason, seen.rowCounts)
  if (!found || found.shapeError > correction.maxShapeError) return fail('shapeMismatch', [...rows])
  return { ok: true, cards, others, correction: found }
}

function asInput(photo: ColorImage): InputImage {
  const data = new Uint8Array(photo.width * photo.height * 4)
  for (let i = 0, j = 0; j < data.length; i += 3, j += 4) {
    data[j] = photo.data[i]!
    data[j + 1] = photo.data[i + 1]!
    data[j + 2] = photo.data[i + 2]!
    data[j + 3] = 255
  }
  return { data, width: photo.width, height: photo.height }
}

/** 真上から見た画像に直して検出する。結果の座標は toPhoto で写真に戻す */
function detectThrough(
  cv: Cv,
  photo: ColorImage,
  camera: Camera,
  known: Corners[],
  rows: readonly number[],
  { detection }: Pick<Settings, 'detection'>,
) {
  // 見つけた札の周りに、まだ見つかっていない札の分の余白をとる。写真に写っていない範囲は除く
  const bounds = (points: Point[]) => ({
    left: Math.min(...points.map((p) => p.x)),
    top: Math.min(...points.map((p) => p.y)),
    right: Math.max(...points.map((p) => p.x)),
    bottom: Math.max(...points.map((p) => p.y)),
  })
  const cards = bounds(known.flat().map((p) => unproject(camera, p)))
  const w = photo.width - 1
  const h = photo.height - 1
  const edge = [0, 0.25, 0.5, 0.75, 1].flatMap((t) => [
    { x: t * w, y: 0 },
    { x: t * w, y: h },
    { x: 0, y: t * h },
    { x: w, y: t * h },
  ])
  const view = bounds(edge.map((p) => unproject(camera, p)))
  const margin = 4
  const area = {
    left: Math.max(cards.left - margin, view.left),
    top: Math.max(cards.top - margin, view.top),
    right: Math.min(cards.right + margin, view.right),
    bottom: Math.min(cards.bottom + margin, view.bottom),
  }
  const pixels = median(known.map((corners) => rectFromCorners(corners).w))
  const scale = Math.min(pixels, detection.longSide / Math.max(area.right - area.left, area.bottom - area.top))
  const flat: FlatView = flatten(cv, photo, camera, area, scale)
  const toPhoto = (p: Point) => project(camera, { x: flat.origin.x + p.x / scale, y: flat.origin.y + p.y / scale })
  return { result: detectFlat(cv, flat.image, rows, detection), toPhoto }
}

/** 2つの補正の結果の違い。札の中心が、周りの札に対して最大でどれだけ動くか（札の幅 = 1） */
function movement(a: Camera, b: Camera, cards: Corners[]): number {
  return Math.max(
    ...cards.flat().map((p) => {
      const q = project(a, unproject(b, p))
      return Math.hypot(q.x - p.x, q.y - p.y)
    }),
  ) / median(cards.map((corners) => rectFromCorners(corners).w))
}

/**
 * 近くの札と大きさのそろう四角形の、一番大きなまとまりを選ぶ。
 * 斜めの写真では遠い札ほど小さく写るので、大きさは画像全体ではなく隣どうしで比べる。
 */
function similarNeighbors(quads: Quad[]): Corners[] {
  const alike = (a: Quad, b: Quad) =>
    Math.hypot(a.x - b.x, a.y - b.y) < 2.5 * Math.max(a.w, b.w) &&
    Math.abs(Math.log(a.w / b.w)) < 0.1 &&
    Math.abs(Math.log(a.h / b.h)) < 0.15
  const samePlace = (a: Quad, b: Quad) => Math.hypot(a.x - b.x, a.y - b.y) < 0.3 * a.w
  // 同じ場所に四角形がいくつもあれば、縁のはっきりしたものを使う
  const distinct = (group: Quad[]) =>
    [...group]
      .sort((a, b) => b.contrast - a.contrast)
      .reduce<Quad[]>((kept, quad) => (kept.some((other) => samePlace(other, quad)) ? kept : [...kept, quad]), [])

  let best: Quad[] = []
  const left = new Set(quads)
  while (left.size > 0) {
    const group: Quad[] = []
    const queue = [left.values().next().value!]
    left.delete(queue[0]!)
    while (queue.length > 0) {
      const quad = queue.pop()!
      group.push(quad)
      for (const other of left) {
        if (alike(quad, other)) {
          left.delete(other)
          queue.push(other)
        }
      }
    }
    const places = distinct(group)
    if (places.length > best.length) best = places
  }
  return best.map((quad) => quad.corners)
}
