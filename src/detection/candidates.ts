import type { CorrectionSettings, DetectionSettings } from '../config/settings'
import { projector, type Camera } from './camera'
import type { ColorImage } from './edges'
import { rectFromCorners, type Corners, type Rect } from './geometry'

export type Cv = typeof import('@techstark/opencv-js')
type Mat = InstanceType<Cv['Mat']>

export interface InputImage {
  data: Uint8ClampedArray | Uint8Array
  width: number
  height: number
}

export interface Prepared {
  color: ColorImage
  candidates: Candidate[]
}

/** 長方形の候補。斜めに写った札では、四隅も持つ */
export type Candidate = Rect & { corners?: Corners }

/**
 * 縮小した画像と、札らしい四角形の候補を作る。
 * slanted を渡すと、斜めに写って長方形でなくなった札も、四隅のまま候補にする
 */
export function findCandidates(
  cv: Cv,
  input: InputImage,
  settings: DetectionSettings,
  slanted?: CorrectionSettings,
): Prepared {
  const mats: { delete(): void }[] = []
  const keep = <T extends { delete(): void }>(mat: T): T => {
    mats.push(mat)
    return mat
  }
  try {
    const source = keep(new cv.Mat(input.height, input.width, cv.CV_8UC4))
    source.data.set(input.data)
    const scale = Math.min(1, settings.longSide / Math.max(input.width, input.height))
    const width = Math.round(input.width * scale)
    const height = Math.round(input.height * scale)
    const small = keep(new cv.Mat())
    if (scale < 1) cv.resize(source, small, new cv.Size(width, height), 0, 0, cv.INTER_AREA)
    else source.copyTo(small)
    const rgb = keep(new cv.Mat())
    cv.cvtColor(small, rgb, cv.COLOR_RGBA2RGB)
    const smooth = keep(new cv.Mat())
    cv.GaussianBlur(rgb, smooth, new cv.Size(3, 3), 0)
    const gray = keep(new cv.Mat())
    cv.cvtColor(smooth, gray, cv.COLOR_RGB2GRAY)
    const even = keep(new cv.Mat())
    const clahe = keep(new cv.CLAHE(2, new cv.Size(8, 8)))
    clahe.apply(gray, even)

    const candidates: Candidate[] = []
    const binary = keep(new cv.Mat())
    const kernel = keep(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3)))
    const collect = (mat: Mat) => candidates.push(...rectanglesIn(cv, mat, settings, slanted))

    // 周りより明るい所。白い縁が、床や絵から浮き上がる
    const block = Math.round((settings.longSide * settings.blockSize) / 2) * 2 + 1
    for (const offset of settings.thresholdOffsets) {
      cv.adaptiveThreshold(even, binary, 255, cv.ADAPTIVE_THRESH_MEAN_C, cv.THRESH_BINARY, block, -offset)
      collect(binary)
    }
    // 明るさの境目。縁と絵の境目も拾えるので、札どうしがくっついていても1枚ずつ見つかる
    for (const threshold of settings.edgeThresholds) {
      cv.Canny(gray, binary, threshold / 2, threshold)
      cv.dilate(binary, binary, kernel)
      collect(binary)
    }
    // 床と色の違う所。色合いだけを見るので、影や照明のムラの影響を受けにくい
    if (settings.floorDistances.length > 0) {
      const lab = keep(new cv.Mat())
      cv.cvtColor(smooth, lab, cv.COLOR_RGB2Lab)
      const distance = keep(new cv.Mat(height, width, cv.CV_8UC1))
      distanceFromFloor(lab.data, distance.data)
      for (const limit of settings.floorDistances) {
        cv.threshold(distance, binary, limit, 255, cv.THRESH_BINARY)
        collect(binary)
      }
    }
    return { color: { data: new Uint8Array(smooth.data), width, height }, candidates }
  } finally {
    for (const mat of mats) mat.delete()
  }
}

/** 画像で一番多い色合いを床とみなし、画素ごとに色合いの差を求める。差を見やすくするため3倍にする */
function distanceFromFloor(lab: Uint8Array, out: Uint8Array) {
  const BIN = 4
  const counts = new Uint32Array(64 * 64)
  for (let i = 0; i < lab.length; i += 12) counts[(lab[i + 1]! >> 2) * 64 + (lab[i + 2]! >> 2)]!++
  const peak = counts.indexOf(counts.reduce((a, b) => Math.max(a, b)))
  const a = Math.floor(peak / 64) * BIN + BIN / 2
  const b = (peak % 64) * BIN + BIN / 2
  for (let i = 0; i < out.length; i++) out[i] = Math.min(255, 3 * Math.hypot(lab[i * 3 + 1]! - a, lab[i * 3 + 2]! - b))
}

function rectanglesIn(cv: Cv, binary: Mat, settings: DetectionSettings, slanted?: CorrectionSettings): Candidate[] {
  const contours = new cv.MatVector()
  const hierarchy = new cv.Mat()
  const hull = new cv.Mat()
  const result: Candidate[] = []
  const [minWidth, maxWidth] = settings.cardWidth.map((ratio) => ratio * Math.max(binary.cols, binary.rows)) as [
    number,
    number,
  ]
  const [minAspect, maxAspect] = slanted ? slanted.slantedAspect : settings.aspect
  try {
    cv.findContours(binary, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE)
    for (let i = 0; i < contours.size(); i++) {
      const contour = contours.get(i)
      const box = cv.boundingRect(contour)
      if (Math.min(box.width, box.height) >= minWidth && Math.max(box.width, box.height) <= 2 * maxAspect * maxWidth) {
        cv.convexHull(contour, hull)
        if (slanted) {
          const corners = quadrilateral(cv, hull)
          const rect = corners && rectFromCorners(corners)
          if (
            rect &&
            rect.w >= minWidth &&
            rect.w <= maxWidth &&
            rect.h / rect.w >= minAspect &&
            rect.h / rect.w <= maxAspect
          ) {
            result.push({ ...rect, corners })
          }
          contour.delete()
          continue
        }
        const { center, size, angle } = cv.minAreaRect(hull)
        const w = Math.min(size.width, size.height)
        const h = Math.max(size.width, size.height)
        const filled = cv.contourArea(hull) / (w * h)
        if (
          w >= minWidth &&
          w <= maxWidth &&
          h / w >= minAspect &&
          h / w <= maxAspect &&
          filled >= settings.minRectangularity
        ) {
          const degrees = size.width < size.height ? angle : angle + 90
          // 短辺の向きを -90〜90度にそろえる
          const upright = degrees - 180 * Math.round(degrees / 180)
          result.push({ x: center.x, y: center.y, w, h, angle: (upright * Math.PI) / 180 })
        }
      }
      contour.delete()
    }
  } finally {
    contours.delete()
    hierarchy.delete()
    hull.delete()
  }
  return result
}

/** 凸包を四角形に置き換える。四角形らしくなければ null。四隅は左上・右上・右下・左下 */
function quadrilateral(cv: Cv, hull: Mat): Corners | null {
  const outline = new cv.Mat()
  try {
    const length = cv.arcLength(hull, true)
    for (let tolerance = 0.01; tolerance <= 0.08; tolerance += 0.005) {
      cv.approxPolyDP(hull, outline, tolerance * length, true)
      if (outline.rows <= 4) break
    }
    if (outline.rows !== 4) return null
    const ratio = cv.contourArea(hull) / cv.contourArea(outline)
    if (ratio < 0.9 || ratio > 1.1) return null
    const points = Array.from({ length: 4 }, (_, i) => ({ x: outline.data32S[2 * i]!, y: outline.data32S[2 * i + 1]! }))
    const x = points.reduce((sum, p) => sum + p.x, 0) / 4
    const y = points.reduce((sum, p) => sum + p.y, 0) / 4
    points.sort((a, b) => Math.atan2(a.y - y, a.x - x) - Math.atan2(b.y - y, b.x - x))
    // 左上は、中心から見て左上（-180〜-90度）に一番近い角
    const first = points.reduce((best, p, i) => (p.x + p.y < points[best]!.x + points[best]!.y ? i : best), 0)
    return [0, 1, 2, 3].map((i) => points[(first + i) % 4]!) as Corners
  } finally {
    outline.delete()
  }
}

/** 真上から見た画像 */
export interface FlatView {
  image: InputImage
  /** 画像の画素の、床面での位置 = origin + 画素 / scale */
  origin: { x: number; y: number }
  scale: number
}

/** 写真を、真上から見た画像に描き直す。写真の外は、端の色で埋める */
export function flatten(
  cv: Cv,
  photo: ColorImage,
  camera: Camera,
  area: { left: number; top: number; right: number; bottom: number },
  scale: number,
): FlatView {
  const width = Math.max(2, Math.round((area.right - area.left) * scale))
  const height = Math.max(2, Math.round((area.bottom - area.top) * scale))
  const source = new cv.Mat(photo.height, photo.width, cv.CV_8UC3)
  const map = new cv.Mat(height, width, cv.CV_32FC2)
  const none = new cv.Mat()
  const flat = new cv.Mat()
  try {
    source.data.set(photo.data)
    const target = map.data32F
    const seen = projector(camera)
    for (let i = 0, at = 0; i < height; i++) {
      for (let j = 0; j < width; j++) {
        const p = seen(area.left + j / scale, area.top + i / scale)
        target[at++] = p.x
        target[at++] = p.y
      }
    }
    cv.remap(source, flat, map, none, cv.INTER_CUBIC, cv.BORDER_REPLICATE)
    cv.cvtColor(flat, flat, cv.COLOR_RGB2RGBA)
    return {
      image: { data: new Uint8Array(flat.data), width, height },
      origin: { x: area.left, y: area.top },
      scale,
    }
  } finally {
    for (const mat of [source, map, none, flat]) mat.delete()
  }
}

/** 写真を検出用の大きさに縮める。ぼかしはかけない */
export function shrinkPhoto(cv: Cv, input: InputImage, longSide: number): ColorImage {
  const source = new cv.Mat(input.height, input.width, cv.CV_8UC4)
  const small = new cv.Mat()
  try {
    source.data.set(input.data)
    const scale = Math.min(1, longSide / Math.max(input.width, input.height))
    const width = Math.round(input.width * scale)
    const height = Math.round(input.height * scale)
    cv.resize(source, small, new cv.Size(width, height), 0, 0, cv.INTER_AREA)
    cv.cvtColor(small, small, cv.COLOR_RGBA2RGB)
    return { data: new Uint8Array(small.data), width, height }
  } finally {
    source.delete()
    small.delete()
  }
}
